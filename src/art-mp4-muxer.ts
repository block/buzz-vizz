// Minimal, zero-dependency fast-start ISO-BMFF (MP4) muxer + WebCodecs offline H.264/AAC
// encoder for deterministic, frame-exact 30fps CFR Flipbook Reel exports.
//
// Produces standard `ftyp` -> `moov` -> `mdat` MP4 files (avc1 + mp4a.40.2) compatible with
// macOS QuickTime, Safari/WKWebView, Chromium, iOS, Buzz Desktop, and Twitter/X.

export type Mp4EncodedSample = {
  readonly data: Uint8Array;
  readonly isKey: boolean;
  /** Sample duration in track timescale ticks. */
  readonly durationTicks: number;
};

export type Mp4MuxInput = {
  readonly width: number;
  readonly height: number;
  readonly videoTimescale: number;
  readonly videoDescription: Uint8Array;
  readonly videoSamples: readonly Mp4EncodedSample[];
  readonly audioSampleRate?: number;
  readonly audioChannels?: number;
  readonly audioBitrate?: number;
  readonly audioDescription?: Uint8Array;
  readonly audioSamples?: readonly Mp4EncodedSample[];
  /** Optional priming samples to skip at audio track start via an ISO-BMFF edit list (`elst`). */
  readonly audioPrimingSamples?: number;
};

const VIDEO_TIMESCALE = 90_000;
const MOVIE_TIMESCALE = 1_000;
const AAC_FRAME_SAMPLES = 1024;

const AAC_SAMPLE_RATES = [
  96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350,
] as const;

function u16(v: number): Uint8Array {
  return new Uint8Array([(v >>> 8) & 0xff, v & 0xff]);
}

function u32(v: number): Uint8Array {
  return new Uint8Array([(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]);
}

function i32(v: number): Uint8Array {
  return u32(v | 0);
}

function fourcc(s: string): Uint8Array {
  return new Uint8Array([s.charCodeAt(0), s.charCodeAt(1), s.charCodeAt(2), s.charCodeAt(3)]);
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.byteLength;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.byteLength;
  }
  return out;
}

function box(type: string, ...payloads: Uint8Array[]): Uint8Array {
  const body = concatBytes(payloads);
  return concatBytes([u32(8 + body.byteLength), fourcc(type), body]);
}

function fullBox(type: string, version: number, flags: number, ...payloads: Uint8Array[]): Uint8Array {
  const hdr = new Uint8Array([version & 0xff, (flags >>> 16) & 0xff, (flags >>> 8) & 0xff, flags & 0xff]);
  return box(type, hdr, ...payloads);
}

function identityMatrix(): Uint8Array {
  return concatBytes([
    u32(0x00010000), u32(0), u32(0),
    u32(0), u32(0x00010000), u32(0),
    u32(0), u32(0), u32(0x40000000),
  ]);
}

/** Build a 2-byte AAC-LC AudioSpecificConfig when a runtime omits or wraps it. */
export function buildAacAudioSpecificConfig(sampleRate: number, channels: number): Uint8Array {
  const idx = AAC_SAMPLE_RATES.indexOf(sampleRate as (typeof AAC_SAMPLE_RATES)[number]);
  const freqIdx = idx >= 0 ? idx : 3; // default 48000 Hz
  const ch = Math.max(1, Math.min(7, channels));
  const objectType = 2; // AAC-LC
  const b0 = ((objectType & 0x1f) << 3) | ((freqIdx >>> 1) & 0x07);
  const b1 = ((freqIdx & 0x01) << 7) | ((ch & 0x0f) << 3);
  return new Uint8Array([b0, b1]);
}

/**
 * Extract the raw AudioSpecificConfig bytes from a WebCodecs `AudioEncoder` decoderConfig
 * description. Chromium provides the raw 2-byte AudioSpecificConfig directly, whereas Safari /
 * WKWebView provides a full ISO 14496-1 ES_Descriptor (`0x03 ... 0x05 <len> <asc>`).
 */
export function extractAudioSpecificConfig(
  description: Uint8Array | undefined,
  sampleRate: number,
  channels: number,
): Uint8Array {
  if (!description || description.byteLength === 0) {
    return buildAacAudioSpecificConfig(sampleRate, channels);
  }
  // Chrome/standard WebCodecs: raw AudioSpecificConfig (typically 2..5 bytes, does not start with 0x03)
  if (description[0] !== 0x03 || description.byteLength < 12) {
    return description;
  }
  // Safari/WKWebView: parse ES_Descriptor (tag 0x03) -> DecoderConfigDescriptor (0x04) -> DecoderSpecificInfo (0x05)
  const readSize = (buf: Uint8Array, pos: number): { size: number; next: number } => {
    let size = 0;
    let p = pos;
    for (let k = 0; k < 4 && p < buf.byteLength; k++) {
      const b = buf[p++];
      size = (size << 7) | (b & 0x7f);
      if ((b & 0x80) === 0) break;
    }
    return { size, next: p };
  };
  let pos = 1;
  const es = readSize(description, pos);
  pos = es.next;
  if (pos + 3 > description.byteLength) return buildAacAudioSpecificConfig(sampleRate, channels);
  const esFlags = description[pos + 2];
  pos += 3;
  if (esFlags & 0x80) pos += 2; // dependsOn_ES_ID
  if (esFlags & 0x40) pos += 1 + (description[pos] ?? 0); // URL
  if (esFlags & 0x20) pos += 2; // OCR_ES_Id

  while (pos + 2 <= description.byteLength) {
    const tag = description[pos++];
    const sz = readSize(description, pos);
    pos = sz.next;
    if (tag === 0x04 && pos + 13 <= description.byteLength) {
      // Enter DecoderConfigDescriptor (skip 13 fixed header bytes)
      let inner = pos + 13;
      const end = Math.min(description.byteLength, pos + sz.size);
      while (inner + 2 <= end) {
        const subTag = description[inner++];
        const subSz = readSize(description, inner);
        inner = subSz.next;
        if (subTag === 0x05 && subSz.size > 0 && inner + subSz.size <= end) {
          return description.slice(inner, inner + subSz.size);
        }
        inner += subSz.size;
      }
      break;
    }
    pos += sz.size;
  }
  return buildAacAudioSpecificConfig(sampleRate, channels);
}

function mp4Descriptor(tag: number, payload: Uint8Array): Uint8Array {
  const len = payload.byteLength;
  const sizeBytes =
    len < 128
      ? new Uint8Array([len])
      : new Uint8Array([0x80 | ((len >>> 7) & 0x7f), len & 0x7f]);
  return concatBytes([new Uint8Array([tag]), sizeBytes, payload]);
}

function buildEsdsBox(asc: Uint8Array, bitrate: number): Uint8Array {
  const decSpecificInfo = mp4Descriptor(0x05, asc);
  const decConfigPayload = concatBytes([
    new Uint8Array([
      0x40, // objectTypeIndication: Audio ISO/IEC 14496-3 (AAC)
      0x15, // streamType = 5 (audio) << 2 | upstream = 0 | reserved = 1
      0x00, 0x18, 0x00, // bufferSizeDB = 6144
    ]),
    u32(Math.max(bitrate, 128_000)), // maxBitrate
    u32(Math.max(bitrate, 64_000)), // avgBitrate
    decSpecificInfo,
  ]);
  const decConfig = mp4Descriptor(0x04, decConfigPayload);
  const slConfig = mp4Descriptor(0x06, new Uint8Array([0x02])); // predefined = MP4
  const esPayload = concatBytes([
    u16(2), // ES_ID
    new Uint8Array([0x00]), // flags
    decConfig,
    slConfig,
  ]);
  const esDesc = mp4Descriptor(0x03, esPayload);
  return fullBox("esds", 0, 0, esDesc);
}

function buildSttsBox(samples: readonly Mp4EncodedSample[]): Uint8Array {
  const runs: Array<{ count: number; delta: number }> = [];
  for (const s of samples) {
    const delta = Math.max(1, Math.round(s.durationTicks));
    const last = runs[runs.length - 1];
    if (last && last.delta === delta) {
      last.count += 1;
    } else {
      runs.push({ count: 1, delta });
    }
  }
  const parts: Uint8Array[] = [u32(runs.length)];
  for (const r of runs) {
    parts.push(u32(r.count), u32(r.delta));
  }
  return fullBox("stts", 0, 0, ...parts);
}

function buildStssBox(samples: readonly Mp4EncodedSample[]): Uint8Array | null {
  const keys: number[] = [];
  for (let i = 0; i < samples.length; i++) {
    if (samples[i].isKey) keys.push(i + 1);
  }
  if (keys.length === 0 || keys.length === samples.length) return null;
  const parts: Uint8Array[] = [u32(keys.length)];
  for (const k of keys) parts.push(u32(k));
  return fullBox("stss", 0, 0, ...parts);
}

function buildStscBox(): Uint8Array {
  // 1 sample per chunk -> exact 1:1 mapping with stco offsets
  return fullBox("stsc", 0, 0, u32(1), u32(1), u32(1), u32(1));
}

function buildStszBox(samples: readonly Mp4EncodedSample[]): Uint8Array {
  const parts: Uint8Array[] = [u32(0), u32(samples.length)];
  for (const s of samples) parts.push(u32(s.data.byteLength));
  return fullBox("stsz", 0, 0, ...parts);
}

function buildStcoBox(offsets: readonly number[]): Uint8Array {
  const parts: Uint8Array[] = [u32(offsets.length)];
  for (const off of offsets) parts.push(u32(off));
  return fullBox("stco", 0, 0, ...parts);
}

function buildDinfBox(): Uint8Array {
  const urlBox = fullBox("url ", 0, 1);
  const dref = fullBox("dref", 0, 0, u32(1), urlBox);
  return box("dinf", dref);
}

function buildHdlrBox(handlerType: "vide" | "soun", name: string): Uint8Array {
  const nameBytes = new Uint8Array(name.length + 1);
  for (let i = 0; i < name.length; i++) nameBytes[i] = name.charCodeAt(i);
  return fullBox(
    "hdlr",
    0,
    0,
    u32(0), // pre_defined
    fourcc(handlerType),
    u32(0), u32(0), u32(0), // reserved
    nameBytes,
  );
}

function buildEdtsBox(segmentDurationMovieTicks: number, mediaTimeTrackTicks: number): Uint8Array {
  const elst = fullBox(
    "elst",
    0,
    0,
    u32(1), // entry_count
    u32(Math.max(1, Math.round(segmentDurationMovieTicks))),
    i32(Math.max(0, Math.round(mediaTimeTrackTicks))),
    u16(1), // media_rate_integer = 1
    u16(0), // media_rate_fraction = 0
  );
  return box("edts", elst);
}

function buildVideoTrackBox(opts: {
  width: number;
  height: number;
  timescale: number;
  mediaDurationTicks: number;
  movieDurationMs: number;
  description: Uint8Array;
  samples: readonly Mp4EncodedSample[];
  offsets: readonly number[];
}): Uint8Array {
  const tkhd = fullBox(
    "tkhd",
    0,
    0x000003,
    u32(0), // creation_time
    u32(0), // modification_time
    u32(1), // track_ID
    u32(0), // reserved
    u32(Math.max(1, Math.round(opts.movieDurationMs))),
    u32(0), u32(0), // reserved
    u16(0), // layer
    u16(0), // alternate_group
    u16(0), // volume
    u16(0), // reserved
    identityMatrix(),
    u32((opts.width & 0xffff) << 16),
    u32((opts.height & 0xffff) << 16),
  );

  const mdhd = fullBox(
    "mdhd",
    0,
    0,
    u32(0),
    u32(0),
    u32(opts.timescale),
    u32(Math.max(1, Math.round(opts.mediaDurationTicks))),
    u16(0x55c4), // "und"
    u16(0),
  );

  const avcC = box("avcC", opts.description);
  // Explicit BT.709 colorimetry so Safari/QuickTime renders exact sRGB canvas tones without gamma shift
  const colr = box("colr", fourcc("nclx"), u16(1), u16(1), u16(1), new Uint8Array([0x00]));
  const avc1 = box(
    "avc1",
    new Uint8Array(6), // reserved
    u16(1), // data_reference_index
    u16(0), u16(0), u32(0), u32(0), u32(0), // pre_defined + reserved
    u16(opts.width),
    u16(opts.height),
    u32(0x00480000), // horizresolution 72 dpi
    u32(0x00480000), // vertresolution 72 dpi
    u32(0), // reserved
    u16(1), // frame_count
    new Uint8Array(32), // compressorname
    u16(0x0018), // depth 24
    u16(0xffff), // pre_defined -1
    avcC,
    colr,
  );
  const stsd = fullBox("stsd", 0, 0, u32(1), avc1);

  const stblChildren: Uint8Array[] = [stsd, buildSttsBox(opts.samples)];
  const stss = buildStssBox(opts.samples);
  if (stss) stblChildren.push(stss);
  stblChildren.push(buildStscBox(), buildStszBox(opts.samples), buildStcoBox(opts.offsets));

  const vmhd = fullBox("vmhd", 0, 1, u16(0), u16(0), u16(0), u16(0));
  const minf = box("minf", vmhd, buildDinfBox(), box("stbl", ...stblChildren));
  const mdia = box("mdia", mdhd, buildHdlrBox("vide", "VideoHandler"), minf);
  return box("trak", tkhd, mdia);
}

function buildAudioTrackBox(opts: {
  sampleRate: number;
  channels: number;
  bitrate: number;
  mediaDurationTicks: number;
  movieDurationMs: number;
  primingSamples: number;
  asc: Uint8Array;
  samples: readonly Mp4EncodedSample[];
  offsets: readonly number[];
}): Uint8Array {
  const tkhd = fullBox(
    "tkhd",
    0,
    0x000003,
    u32(0),
    u32(0),
    u32(2), // track_ID
    u32(0),
    u32(Math.max(1, Math.round(opts.movieDurationMs))),
    u32(0), u32(0),
    u16(0),
    u16(1), // alternate_group
    u16(0x0100), // volume 1.0
    u16(0),
    identityMatrix(),
    u32(0),
    u32(0),
  );

  const mdhd = fullBox(
    "mdhd",
    0,
    0,
    u32(0),
    u32(0),
    u32(opts.sampleRate),
    u32(Math.max(1, Math.round(opts.mediaDurationTicks))),
    u16(0x55c4),
    u16(0),
  );

  const mp4a = box(
    "mp4a",
    new Uint8Array(6), // reserved
    u16(1), // data_reference_index
    u32(0), u32(0), // reserved
    u16(opts.channels),
    u16(16), // sampleSize
    u16(0), u16(0), // pre_defined + reserved
    u32((opts.sampleRate & 0xffff) << 16),
    buildEsdsBox(opts.asc, opts.bitrate),
  );
  const stsd = fullBox("stsd", 0, 0, u32(1), mp4a);
  const stbl = box(
    "stbl",
    stsd,
    buildSttsBox(opts.samples),
    buildStscBox(),
    buildStszBox(opts.samples),
    buildStcoBox(opts.offsets),
  );

  const smhd = fullBox("smhd", 0, 0, u16(0), u16(0));
  const minf = box("minf", smhd, buildDinfBox(), stbl);
  const mdia = box("mdia", mdhd, buildHdlrBox("soun", "SoundHandler"), minf);
  const trakChildren: Uint8Array[] = [tkhd];
  if (opts.primingSamples > 0) {
    trakChildren.push(buildEdtsBox(opts.movieDurationMs, opts.primingSamples));
  }
  trakChildren.push(mdia);
  return box("trak", ...trakChildren);
}

/**
 * Mux pre-encoded H.264 (AVCC) video samples and optional AAC-LC audio samples into a
 * fast-start (`ftyp` + `moov` + `mdat`) ISO-BMFF MP4 byte buffer.
 */
export function muxMp4(input: Mp4MuxInput): Uint8Array {
  if (input.videoSamples.length === 0) {
    throw new Error("Cannot mux MP4 without video samples");
  }

  const ftyp = box(
    "ftyp",
    fourcc("isom"),
    u32(0x00000200),
    fourcc("isom"),
    fourcc("iso2"),
    fourcc("avc1"),
    fourcc("mp41"),
  );

  const videoDurationTicks = input.videoSamples.reduce((sum, s) => sum + Math.max(1, Math.round(s.durationTicks)), 0);
  const videoDurationMs = Math.round((videoDurationTicks / input.videoTimescale) * MOVIE_TIMESCALE);

  const hasAudio = Boolean(input.audioSamples && input.audioSamples.length > 0 && input.audioSampleRate);
  const audioSamples = hasAudio ? input.audioSamples! : [];
  const audioSampleRate = input.audioSampleRate ?? 48_000;
  const audioChannels = input.audioChannels ?? 2;
  const audioBitrate = input.audioBitrate ?? 128_000;
  const audioPriming = Math.max(0, Math.round(input.audioPrimingSamples ?? 0));
  const audioDurationTicks = audioSamples.reduce((sum, s) => sum + Math.max(1, Math.round(s.durationTicks)), 0);
  const effectiveAudioTicks = Math.max(0, audioDurationTicks - audioPriming);
  const audioDurationMs = hasAudio
    ? Math.min(videoDurationMs, Math.round((effectiveAudioTicks / audioSampleRate) * MOVIE_TIMESCALE))
    : 0;
  const movieDurationMs = Math.max(1, videoDurationMs, audioDurationMs);
  const asc = hasAudio ? extractAudioSpecificConfig(input.audioDescription, audioSampleRate, audioChannels) : new Uint8Array(0);

  // Lay out mdat payload cleanly: all video samples followed by all audio samples.
  const mdatParts: Uint8Array[] = [];
  const relVideoOffsets: number[] = [];
  const relAudioOffsets: number[] = [];
  let relPos = 0;
  for (const s of input.videoSamples) {
    relVideoOffsets.push(relPos);
    mdatParts.push(s.data);
    relPos += s.data.byteLength;
  }
  for (const s of audioSamples) {
    relAudioOffsets.push(relPos);
    mdatParts.push(s.data);
    relPos += s.data.byteLength;
  }
  const mdatBody = concatBytes(mdatParts);

  const buildMoov = (mdatDataStart: number): Uint8Array => {
    const mvhd = fullBox(
      "mvhd",
      0,
      0,
      u32(0),
      u32(0),
      u32(MOVIE_TIMESCALE),
      u32(movieDurationMs),
      u32(0x00010000), // rate 1.0
      u16(0x0100), // volume 1.0
      u16(0),
      u32(0), u32(0),
      identityMatrix(),
      new Uint8Array(24), // pre_defined
      u32(hasAudio ? 3 : 2), // next_track_ID
    );

    const videoTrak = buildVideoTrackBox({
      width: input.width,
      height: input.height,
      timescale: input.videoTimescale,
      mediaDurationTicks: videoDurationTicks,
      movieDurationMs: videoDurationMs,
      description: input.videoDescription,
      samples: input.videoSamples,
      offsets: relVideoOffsets.map((r) => mdatDataStart + r),
    });

    const moovChildren: Uint8Array[] = [mvhd, videoTrak];
    if (hasAudio) {
      moovChildren.push(
        buildAudioTrackBox({
          sampleRate: audioSampleRate,
          channels: audioChannels,
          bitrate: audioBitrate,
          mediaDurationTicks: audioDurationTicks,
          movieDurationMs: audioDurationMs || videoDurationMs,
          primingSamples: audioPriming,
          asc,
          samples: audioSamples,
          offsets: relAudioOffsets.map((r) => mdatDataStart + r),
        }),
      );
    }
    return box("moov", ...moovChildren);
  };

  // First pass determines exact byte size of moov so stco offsets point straight into mdat.
  const moovSize = buildMoov(0).byteLength;
  const mdatDataStart = ftyp.byteLength + moovSize + 8;
  const moov = buildMoov(mdatDataStart);
  const mdat = box("mdat", mdatBody);

  return concatBytes([ftyp, moov, mdat]);
}

export type OfflineMp4EncodePlan = {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly videoBitrate: number;
  readonly audioBitrate: number;
  readonly canvas: HTMLCanvasElement;
  /** Number of scenes to encode in strict sequential order. */
  readonly sceneCount: number;
  /** Exact 30fps frame count to emit for scene `sceneIndex`. */
  readonly getSceneFrames: (sceneIndex: number) => number;
  /** Paint scene `sceneIndex` onto `canvas` once before emitting its frames. */
  readonly paintScene: (sceneIndex: number) => void;
  /** Optional pre-rendered stereo soundtrack AudioBuffer to encode as AAC-LC. */
  readonly soundtrack?: AudioBuffer | null;
  readonly signal?: AbortSignal;
  readonly onProgress?: (fraction: number) => void;
};

const H264_CODEC_CANDIDATES = [
  "avc1.640028", // High Profile Level 4.0 (preferred for 960x960 @ 30fps)
  "avc1.4d0028", // Main Profile Level 4.0
  "avc1.42001f", // Baseline Profile Level 3.1
  "avc1.42E01E", // Constrained Baseline Level 3.0
] as const;

/** Check whether WebCodecs H.264 (+ AAC when audio is needed) offline encoding is available. */
export async function probeOfflineMp4Support(opts: {
  width: number;
  height: number;
  fps: number;
  videoBitrate: number;
  audioSampleRate?: number;
  audioChannels?: number;
  audioBitrate?: number;
}): Promise<{ videoCodec: string; supportsAudio: boolean } | null> {
  if (
    typeof VideoEncoder !== "function" ||
    typeof VideoFrame !== "function" ||
    typeof VideoEncoder.isConfigSupported !== "function"
  ) {
    return null;
  }

  let videoCodec: string | null = null;
  for (const codec of H264_CODEC_CANDIDATES) {
    try {
      const support = await VideoEncoder.isConfigSupported({
        codec,
        width: opts.width,
        height: opts.height,
        bitrate: opts.videoBitrate,
        framerate: opts.fps,
        latencyMode: "realtime",
        avc: { format: "avc" },
      });
      if (support.supported) {
        videoCodec = codec;
        break;
      }
    } catch {
      // try next H.264 profile
    }
  }
  if (!videoCodec) return null;

  let supportsAudio = false;
  if (
    typeof AudioEncoder === "function" &&
    typeof AudioData === "function" &&
    typeof AudioEncoder.isConfigSupported === "function"
  ) {
    try {
      const aSupport = await AudioEncoder.isConfigSupported({
        codec: "mp4a.40.2",
        sampleRate: opts.audioSampleRate ?? 48_000,
        numberOfChannels: opts.audioChannels ?? 2,
        bitrate: opts.audioBitrate ?? 128_000,
      });
      supportsAudio = Boolean(aSupport.supported);
    } catch {
      supportsAudio = false;
    }
  }

  return { videoCodec, supportsAudio };
}

function toUint8Array(buf: AllowSharedBufferSource): Uint8Array {
  if (buf instanceof Uint8Array) return buf.slice();
  if (ArrayBuffer.isView(buf)) {
    return new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  }
  return new Uint8Array(buf.slice(0));
}

/**
 * Deterministically encode an entire Flipbook Reel offline via WebCodecs (`VideoEncoder` H.264 +
 * `AudioEncoder` AAC-LC) and mux into a fast-start MP4 Blob. Every frame gets an exact constant
 * frame duration (`90000 / fps` ticks) — completely immune to rAF jitter, GC pauses, or live
 * MediaRecorder drops.
 */
export async function encodeFlipbookMp4Offline(
  plan: OfflineMp4EncodePlan,
): Promise<{ blob: Blob; hasAudio: boolean } | null> {
  const sampleRate = plan.soundtrack?.sampleRate ?? 48_000;
  const channels = Math.min(2, Math.max(1, plan.soundtrack?.numberOfChannels ?? 2));
  const probe = await probeOfflineMp4Support({
    width: plan.width,
    height: plan.height,
    fps: plan.fps,
    videoBitrate: plan.videoBitrate,
    audioSampleRate: sampleRate,
    audioChannels: channels,
    audioBitrate: plan.audioBitrate,
  });
  if (!probe) return null;
  // When a soundtrack was requested, require offline AAC support so we don't silently export silent video.
  if (plan.soundtrack && !probe.supportsAudio) return null;

  let totalFrames = 0;
  for (let s = 0; s < plan.sceneCount; s++) {
    totalFrames += Math.max(1, plan.getSceneFrames(s));
  }
  if (totalFrames <= 0) return null;

  const frameDurationTicks = Math.round(VIDEO_TIMESCALE / plan.fps);
  const frameDurationUs = Math.round(1_000_000 / plan.fps);
  const keyIntervalFrames = Math.max(1, Math.round(plan.fps * 2));

  const videoSamples: Mp4EncodedSample[] = [];
  let videoDescription: Uint8Array | null = null;
  let encodeError: Error | null = null;

  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => {
      if (!videoDescription && meta?.decoderConfig?.description) {
        videoDescription = toUint8Array(meta.decoderConfig.description);
      }
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      videoSamples.push({
        data,
        isKey: chunk.type === "key",
        durationTicks: frameDurationTicks,
      });
    },
    error: (err) => {
      encodeError = err instanceof Error ? err : new Error(String(err));
    },
  });

  try {
    videoEncoder.configure({
      codec: probe.videoCodec,
      width: plan.width,
      height: plan.height,
      bitrate: plan.videoBitrate,
      framerate: plan.fps,
      latencyMode: "realtime",
      avc: { format: "avc" },
    });

    let frameIdx = 0;
    let lastReportedStep = -1;

    for (let s = 0; s < plan.sceneCount; s++) {
      if (plan.signal?.aborted) {
        throw new Error("Reel recording canceled");
      }
      if (encodeError) throw encodeError;

      // Paint the scene ONCE onto the canvas, then feed its exact frame count to H.264.
      plan.paintScene(s);
      const count = Math.max(1, plan.getSceneFrames(s));

      for (let f = 0; f < count; f++) {
        if (plan.signal?.aborted) {
          throw new Error("Reel recording canceled");
        }
        if (encodeError) throw encodeError;

        // Backpressure guard so hardware encoder queues never spike memory
        while (videoEncoder.encodeQueueSize > 8) {
          await new Promise<void>((resolve) => setTimeout(resolve, 4));
          if (plan.signal?.aborted) throw new Error("Reel recording canceled");
          if (encodeError) throw encodeError;
        }

        const timestampUs = Math.round((frameIdx * 1_000_000) / plan.fps);
        const frame = new VideoFrame(plan.canvas, {
          timestamp: timestampUs,
          duration: frameDurationUs,
        });
        try {
          videoEncoder.encode(frame, {
            keyFrame: frameIdx === 0 || frameIdx % keyIntervalFrames === 0,
          });
        } finally {
          frame.close();
        }
        frameIdx += 1;

        // Yield periodically so UI cancel clicks and progress updates stay responsive
        if (frameIdx % 12 === 0) {
          const step = Math.floor((frameIdx / totalFrames) * 40);
          if (step > lastReportedStep) {
            lastReportedStep = step;
            plan.onProgress?.(Math.min(0.85, (frameIdx / totalFrames) * 0.85));
          }
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
      }
    }

    await videoEncoder.flush();
    if (encodeError) throw encodeError;
  } finally {
    try {
      videoEncoder.close();
    } catch {
      // ignore close errors
    }
  }

  if (!videoDescription || videoSamples.length === 0) {
    return null;
  }

  // Encode pre-rendered stereo soundtrack offline via AudioEncoder (mp4a.40.2)
  const audioSamples: Mp4EncodedSample[] = [];
  let audioDescription: Uint8Array | undefined;
  let audioPrimingSamples = 0;

  if (plan.soundtrack && probe.supportsAudio) {
    let audioErr: Error | null = null;
    const audioEncoder = new AudioEncoder({
      output: (chunk, meta) => {
        if (!audioDescription && meta?.decoderConfig?.description) {
          audioDescription = toUint8Array(meta.decoderConfig.description);
        }
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        audioSamples.push({
          data,
          isKey: true,
          durationTicks: AAC_FRAME_SAMPLES,
        });
      },
      error: (err) => {
        audioErr = err instanceof Error ? err : new Error(String(err));
      },
    });

    const targetAudioSamples = Math.min(
      plan.soundtrack.length,
      Math.ceil((totalFrames / plan.fps) * sampleRate),
    );
    try {
      audioEncoder.configure({
        codec: "mp4a.40.2",
        sampleRate,
        numberOfChannels: channels,
        bitrate: plan.audioBitrate,
      });

      const chData: Float32Array[] = [];
      for (let c = 0; c < channels; c++) {
        chData.push(plan.soundtrack.getChannelData(Math.min(c, plan.soundtrack.numberOfChannels - 1)));
      }

      const chunkFrames = 4096;
      for (let offset = 0; offset < targetAudioSamples; offset += chunkFrames) {
        if (plan.signal?.aborted) throw new Error("Reel recording canceled");
        if (audioErr) throw audioErr;

        const n = Math.min(chunkFrames, targetAudioSamples - offset);
        const planar = new Float32Array(n * channels);
        for (let c = 0; c < channels; c++) {
          planar.set(chData[c].subarray(offset, offset + n), c * n);
        }

        const audioData = new AudioData({
          format: "f32-planar",
          sampleRate,
          numberOfFrames: n,
          numberOfChannels: channels,
          timestamp: Math.round((offset / sampleRate) * 1_000_000),
          data: planar,
        });
        try {
          audioEncoder.encode(audioData);
        } finally {
          audioData.close();
        }
      }

      await audioEncoder.flush();
      if (audioErr) throw audioErr;
    } finally {
      try {
        audioEncoder.close();
      } catch {
        // ignore
      }
    }

    // CoreAudio/AAC-LC encoders emit 1–2 priming frames (~2112 samples) before sample 0;
    // trim excess leading silence cleanly via MP4 edit list when encoder emits extra frames.
    const expectedAacFrames = Math.ceil(targetAudioSamples / AAC_FRAME_SAMPLES);
    if (audioSamples.length >= expectedAacFrames + 2) {
      audioPrimingSamples = 2112;
    } else if (audioSamples.length === expectedAacFrames + 1) {
      audioPrimingSamples = 1024;
    }
  }

  plan.onProgress?.(0.95);

  const mp4Bytes = muxMp4({
    width: plan.width,
    height: plan.height,
    videoTimescale: VIDEO_TIMESCALE,
    videoDescription,
    videoSamples,
    audioSampleRate: audioSamples.length > 0 ? sampleRate : undefined,
    audioChannels: audioSamples.length > 0 ? channels : undefined,
    audioBitrate: plan.audioBitrate,
    audioDescription,
    audioSamples: audioSamples.length > 0 ? audioSamples : undefined,
    audioPrimingSamples,
  });

  plan.onProgress?.(1);
  return {
    blob: new Blob([mp4Bytes.buffer as ArrayBuffer], { type: "video/mp4" }),
    hasAudio: audioSamples.length > 0,
  };
}
