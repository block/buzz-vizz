// Spatial, texture-based foley soundscape engine for Resonator.
// Pure Web Audio API synthesis — zero external samples, zero network, zero
// musical melodies. Combines:
//   1. A living, breathing sub-harmonic room hum & stereo silk-air bed that
//      subtly opens and settles with live relay tempo.
//   2. True 2D spatialization mapped from each event's community neighborhood
//      coordinates (x -> stereo pan, radial depth -> air absorption + dark
//      chamber reverb send).
//   3. Tactile, non-melodic foley materials distinct to each activity lane
//      (parchment/felt tap, muffled interior knock, close-mic silk brush,
//      micro-electrostatic filament crackle, weighted glass-air settling,
//      tiny water-bead micro-tick).
//   4. Stereo-panning filament air sweeps synced to causal SignalBridges so
//      replies, mentions, citations, and agent handoffs glide across the room.

import { isAudioMutedPref, RateGate, setAudioMutedPref, type AudioControlEngine } from "./art-audio";
import type { BridgeKind, ClassifiedSignal, SignalBridge, SignalLane } from "./art-metal-events";

export interface SpatialCoords {
  pan: number;
  depth: number; // 0 = foreground center, 1 = outer rim
  dryGain: number;
  wetSend: number;
  airCutoffMul: number;
}

/** Map normalized Resonator field coordinates [0, 1]^2 into stereo pan + acoustic depth cues. */
export function mapFieldToSpace(x: number, y: number): SpatialCoords {
  const cx = Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 0.5;
  const cy = Number.isFinite(y) ? Math.max(0, Math.min(1, y)) : 0.5;
  const pan = Math.max(-0.88, Math.min(0.88, (cx - 0.5) * 1.65));
  const radial = Math.hypot(cx - 0.5, cy - 0.5) * 2.0;
  const depth = Math.max(0, Math.min(1, radial));
  return {
    pan,
    depth,
    dryGain: 1.0 - depth * 0.28,
    wetSend: 0.26 + depth * 0.48,
    airCutoffMul: 1.0 - depth * 0.42,
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Convert a generated noise array of length `len + xfade` into a click-free,
 * DC-removed, equal-power crossfaded loop of length `len` normalized to [-0.85, 0.85].
 */
function finalizeSeamlessLoop(raw: Float32Array, len: number, xfade: number, out: Float32Array): void {
  const halfPi = Math.PI * 0.5;
  for (let i = 0; i < xfade; i++) {
    const w = (i + 0.5) / xfade;
    out[i] = raw[i] * Math.sin(w * halfPi) + raw[len + i] * Math.cos(w * halfPi);
  }
  for (let i = xfade; i < len; i++) {
    out[i] = raw[i];
  }
  let sum = 0;
  for (let i = 0; i < len; i++) sum += out[i];
  const mean = sum / len;
  let peak = 0.001;
  for (let i = 0; i < len; i++) {
    const v = out[i] - mean;
    out[i] = v;
    const a = Math.abs(v);
    if (a > peak) peak = a;
  }
  const norm = 0.85 / peak;
  for (let i = 0; i < len; i++) out[i] *= norm;
}

/** Generate a seamless, DC-free 7-pole Paul Kellet pink noise loop normalized to [-0.85, 0.85]. */
function createPinkNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
  const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const xfade = Math.min(Math.floor(ctx.sampleRate * 0.12), Math.floor(len / 4));
  const total = len + xfade;
  const raw = new Float32Array(total);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const out = buf.getChannelData(0);
  let b0 = 0,
    b1 = 0,
    b2 = 0,
    b3 = 0,
    b4 = 0,
    b5 = 0,
    b6 = 0;
  // Warm up filter state so the start of the loop is already in steady state
  for (let i = 0; i < 1024; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.96900 * b2 + w * 0.1538520;
    b3 = 0.86650 * b3 + w * 0.3104856;
    b4 = 0.55000 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.0168980;
    b6 = w * 0.115926;
  }
  for (let i = 0; i < total; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.96900 * b2 + w * 0.1538520;
    b3 = 0.86650 * b3 + w * 0.3104856;
    b4 = 0.55000 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.0168980;
    raw[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
    b6 = w * 0.115926;
  }
  finalizeSeamlessLoop(raw, len, xfade, out);
  return buf;
}

/** Generate a seamless, DC-free leaky-integrated brown noise loop normalized to [-0.85, 0.85]. */
function createBrownNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
  const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const xfade = Math.min(Math.floor(ctx.sampleRate * 0.12), Math.floor(len / 4));
  const total = len + xfade;
  const raw = new Float32Array(total);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const out = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < 1024; i++) {
    last = (last + 0.024 * (Math.random() * 2 - 1)) * 0.992;
  }
  for (let i = 0; i < total; i++) {
    const w = Math.random() * 2 - 1;
    last = (last + 0.024 * w) * 0.992;
    raw[i] = last;
  }
  finalizeSeamlessLoop(raw, len, xfade, out);
  return buf;
}

/** Generate a white noise buffer for sharp microscopic transients. */
function createWhiteNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
  const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const out = buf.getChannelData(0);
  for (let i = 0; i < len; i++) out[i] = Math.random() * 2 - 1;
  return buf;
}

/**
 * Synthesize a dark, velvety 2.5-second acoustic chamber impulse response:
 * - 24 ms pre-delay so dry foley taps stay tactile and crisp
 * - Asymmetric early reflections for subtle spatial room boundaries
 * - Warm one-pole damped stereo diffuse tail (zero metallic harshness)
 */
function createDarkChamberIR(ctx: AudioContext, seconds = 2.5): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.max(1, Math.floor(sr * seconds));
  const ir = ctx.createBuffer(2, len, sr);
  const preDelay = Math.floor(sr * 0.024);

  const earlyTapsL = [0.027, 0.039, 0.053, 0.071, 0.089];
  const earlyTapsR = [0.031, 0.044, 0.061, 0.078, 0.097];

  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    const taps = ch === 0 ? earlyTapsL : earlyTapsR;
    for (let tIdx = 0; tIdx < taps.length; tIdx++) {
      const idx = Math.floor(taps[tIdx] * sr);
      if (idx < len) {
        const amp = 0.24 * Math.pow(0.74, tIdx) * (tIdx % 2 === 0 ? 1 : -1);
        d[idx] += amp;
      }
    }

    // Damped velvet diffuse tail
    let lp = 0;
    const lpAlpha = 0.16; // warm ~1.1-1.3 kHz dark-room rolloff
    const tailLen = Math.max(1, len - preDelay);
    for (let i = preDelay; i < len; i++) {
      const progress = (i - preDelay) / tailLen;
      const env = Math.pow(1 - progress, 3.1) * Math.min(1, (i - preDelay) / (sr * 0.035));
      const raw = (Math.random() * 2 - 1) * env;
      lp += lpAlpha * (raw - lp);
      d[i] += lp * 0.72;
    }

    // Remove residual DC offset from the impulse response
    let sum = 0;
    for (let i = preDelay; i < len; i++) sum += d[i];
    const mean = sum / tailLen;
    for (let i = preDelay; i < len; i++) d[i] -= mean;
  }
  return ir;
}

interface BedNodes {
  stop: () => void;
  bedLp: BiquadFilterNode;
  bedGain: GainNode;
  airGain: GainNode;
  airLpL: BiquadFilterNode;
  airLpR: BiquadFilterNode;
}

export class ResonatorAudioEngine implements AudioControlEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private teardownGain: GainNode | null = null;
  private mediaDest: MediaStreamAudioDestinationNode | null = null;
  private dryBus: GainNode | null = null;
  private wetBus: GainNode | null = null;
  private bedBus: GainNode | null = null;
  private bed: BedNodes | null = null;

  private whiteBuf: AudioBuffer | null = null;
  private pinkBuf: AudioBuffer | null = null;
  private brownBuf: AudioBuffer | null = null;

  private eventGate = new RateGate(5.5, 2, 1.2, 6);
  private bridgeGate = new RateGate(1.5, 1, 0, 3);

  private _enabled = false;
  private _paused = false;
  private _surfaceHidden = false;
  private _disposed = false;
  private hasFadedIn = false;
  private hasOutput = false;
  private bedOpened = false;
  private fadeTimer: ReturnType<typeof setTimeout> | null = null;
  private suspendTimer: ReturnType<typeof setTimeout> | null = null;
  private unlockCleanup: (() => void) | null = null;
  private subs = new Set<() => void>();

  // Smoothly tracked activity level for HUD meter & room-tone modulation
  private activityEnergy = 0;
  private lastAppliedActivity = -1;

  constructor() {
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.onVisibility);
    }
  }

  get supported(): boolean {
    return typeof window !== "undefined" && typeof window.AudioContext === "function";
  }

  get enabled(): boolean {
    return this._enabled;
  }

  private get effectiveHidden(): boolean {
    return (typeof document !== "undefined" && document.hidden) || this._surfaceHidden;
  }

  /** True when the user explicitly muted sound in a prior visit (shared across audio views). */
  get savedMuted(): boolean {
    return isAudioMutedPref();
  }

  /** True when audio is both enabled and actively running (not paused by autoplay policy). */
  get audible(): boolean {
    return !this._disposed && this._enabled && !!this.ctx && this.ctx.state === "running";
  }

  /**
   * Returns a live MediaStream tap of Resonator's master audio bus when sound is active,
   * allowing the video exporter to mux the spatial soundscape into recorded MP4 clips.
   */
  getMediaStream(): MediaStream | null {
    if (!this.audible || !this.ctx || !this.masterGain) return null;
    if (typeof this.ctx.createMediaStreamDestination !== "function") return null;
    if (!this.mediaDest) {
      try {
        this.mediaDest = this.ctx.createMediaStreamDestination();
        this.masterGain.connect(this.mediaDest);
      } catch {
        this.mediaDest = null;
        return null;
      }
    }
    return this.mediaDest.stream;
  }

  get ready(): boolean {
    return (
      !this._disposed &&
      this._enabled &&
      !!this.ctx &&
      this.ctx.state === "running" &&
      !this.effectiveHidden
    );
  }

  subscribe(cb: () => void): () => void {
    this.subs.add(cb);
    return () => {
      this.subs.delete(cb);
    };
  }

  private emit(): void {
    this.subs.forEach((cb) => cb());
  }

  private buildGraph(): void {
    if (!this.supported) return;
    // Use "playback" latency hint so CoreAudio allocates a generous hardware
    // buffer and never underruns/pops while WebGPU compiles shaders on mount.
    const ctx = new AudioContext({ latencyHint: "playback" });
    this.ctx = ctx;
    this.hasFadedIn = false;
    this.hasOutput = false;
    this.bedOpened = false;
    ctx.onstatechange = () => this.emit();

    this.whiteBuf = createWhiteNoiseBuffer(ctx, 2.0);
    this.pinkBuf = createPinkNoiseBuffer(ctx, 4.0);
    this.brownBuf = createBrownNoiseBuffer(ctx, 4.0);

    const dryBus = ctx.createGain();
    dryBus.gain.value = 0.88;

    const wetBus = ctx.createGain();
    wetBus.gain.value = 1.0;

    // Start the continuous bed gated at exact 0.0 so DynamicsCompressor and
    // Convolver never receive an initial step transient at AudioContext creation.
    const bedBus = ctx.createGain();
    bedBus.gain.value = 0;
    bedBus.gain.setValueAtTime(0, 0);

    const convolver = ctx.createConvolver();
    convolver.buffer = createDarkChamberIR(ctx, 1.4);

    const wetReturn = ctx.createGain();
    wetReturn.gain.value = 0.46;

    const bedToWet = ctx.createGain();
    bedToWet.gain.value = 0.14;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 18;
    comp.ratio.value = 3.5;
    comp.attack.value = 0.008;
    comp.release.value = 0.22;

    // Gentle high-shelf warmth so long ambient listening never fatigues
    const warmth = ctx.createBiquadFilter();
    warmth.type = "highshelf";
    warmth.frequency.value = 6200;
    warmth.gain.value = -3.0;

    // Sub-sonic 22 Hz highpass DC blocker prevents any sub-audible DC step from
    // reaching the output DAC and clicking on start/stop.
    const dcBlocker = ctx.createBiquadFilter();
    dcBlocker.type = "highpass";
    dcBlocker.frequency.setValueAtTime(22, 0);
    dcBlocker.Q.setValueAtTime(0.707, 0);

    const masterGain = ctx.createGain();
    masterGain.gain.value = 0;
    masterGain.gain.setValueAtTime(0, 0);

    // Dedicated unity-gain teardown stage untouched by normal mute/pause/fade-in
    // automation, so dispose() can always fade cleanly from exact 1.0 -> 0.0
    // even mid-ramp without ever fighting pending masterGain events.
    const teardownGain = ctx.createGain();
    teardownGain.gain.value = 1;

    dryBus.connect(comp);
    wetBus.connect(convolver);
    convolver.connect(wetReturn);
    wetReturn.connect(comp);
    bedBus.connect(comp);
    bedBus.connect(bedToWet);
    bedToWet.connect(convolver);

    comp.connect(warmth);
    warmth.connect(dcBlocker);
    dcBlocker.connect(masterGain);
    masterGain.connect(teardownGain);
    teardownGain.connect(ctx.destination);

    this.dryBus = dryBus;
    this.wetBus = wetBus;
    this.bedBus = bedBus;
    this.masterGain = masterGain;
    this.teardownGain = teardownGain;

    this.bed = this.startBed(ctx, bedBus);
  }

  private startBed(ctx: AudioContext, dest: GainNode): BedNodes {
    const now = ctx.currentTime;
    const stoppables: AudioScheduledSourceNode[] = [];

    // 1. Sub-harmonic beating chamber hum (55 Hz foundation + 110 Hz warm laptop-audible
    //    body + faint 82.4 Hz resonant fifth, beating slowly so it never sounds looped)
    const bedLp = ctx.createBiquadFilter();
    bedLp.type = "lowpass";
    bedLp.frequency.setValueAtTime(165, now);
    bedLp.Q.setValueAtTime(0.65, now);

    const bedGain = ctx.createGain();
    bedGain.gain.setValueAtTime(0.56, now);

    const subA = ctx.createOscillator();
    subA.type = "sine";
    subA.frequency.setValueAtTime(55.0, now);
    const subAGain = ctx.createGain();
    subAGain.gain.setValueAtTime(0.072, now);

    const subB = ctx.createOscillator();
    subB.type = "sine";
    subB.frequency.setValueAtTime(55.37, now);
    const subBGain = ctx.createGain();
    subBGain.gain.setValueAtTime(0.054, now);

    const bodyA = ctx.createOscillator();
    bodyA.type = "sine";
    bodyA.frequency.setValueAtTime(110.0, now);
    const bodyAGain = ctx.createGain();
    bodyAGain.gain.setValueAtTime(0.036, now);

    const bodyB = ctx.createOscillator();
    bodyB.type = "sine";
    bodyB.frequency.setValueAtTime(110.23, now);
    const bodyBGain = ctx.createGain();
    bodyBGain.gain.setValueAtTime(0.028, now);

    const subFifth = ctx.createOscillator();
    subFifth.type = "triangle";
    subFifth.frequency.setValueAtTime(82.41, now);
    const subFifthGain = ctx.createGain();
    subFifthGain.gain.setValueAtTime(0.022, now);

    // Organic room-floor rumble from filtered brown noise (gives physical analog weight)
    const rumbleSrc = ctx.createBufferSource();
    rumbleSrc.buffer = this.brownBuf;
    rumbleSrc.loop = true;
    const rumbleLp = ctx.createBiquadFilter();
    rumbleLp.type = "lowpass";
    rumbleLp.frequency.setValueAtTime(125, now);
    rumbleLp.Q.setValueAtTime(0.7, now);
    const rumbleGain = ctx.createGain();
    rumbleGain.gain.setValueAtTime(0.085, now);

    // Slow breath LFO on sub-hum amplitude (period ~27 seconds)
    const breathLfo = ctx.createOscillator();
    breathLfo.type = "sine";
    breathLfo.frequency.setValueAtTime(0.037, now);
    const breathDepth = ctx.createGain();
    breathDepth.gain.setValueAtTime(0.075, now);
    breathLfo.connect(breathDepth);
    breathDepth.connect(bedGain.gain);

    subA.connect(subAGain);
    subB.connect(subBGain);
    bodyA.connect(bodyAGain);
    bodyB.connect(bodyBGain);
    subFifth.connect(subFifthGain);
    subAGain.connect(bedLp);
    subBGain.connect(bedLp);
    bodyAGain.connect(bedLp);
    bodyBGain.connect(bedLp);
    subFifthGain.connect(bedLp);
    rumbleSrc.connect(rumbleLp);
    rumbleLp.connect(rumbleGain);
    rumbleGain.connect(bedLp);

    bedLp.connect(bedGain);
    bedGain.connect(dest);

    // 2. Wide stereo silk-air bed (uncorrelated pink noise loops drifting slowly in space)
    const airGain = ctx.createGain();
    airGain.gain.setValueAtTime(0.028, now);
    airGain.connect(dest);

    const airSrcL = ctx.createBufferSource();
    airSrcL.buffer = this.pinkBuf;
    airSrcL.loop = true;
    const airLpL = ctx.createBiquadFilter();
    airLpL.type = "bandpass";
    airLpL.frequency.setValueAtTime(340, now);
    airLpL.Q.setValueAtTime(2.1, now);
    const airPanL = this.createPanner(ctx, -0.74);

    const airSrcR = ctx.createBufferSource();
    airSrcR.buffer = this.pinkBuf;
    airSrcR.loop = true;
    const airLpR = ctx.createBiquadFilter();
    airLpR.type = "bandpass";
    airLpR.frequency.setValueAtTime(490, now);
    airLpR.Q.setValueAtTime(2.1, now);
    const airPanR = this.createPanner(ctx, 0.74);

    // Mutually prime LFOs gently drifting left/right room air resonances
    const driftL = ctx.createOscillator();
    driftL.type = "sine";
    driftL.frequency.setValueAtTime(0.047, now);
    const driftLDepth = ctx.createGain();
    driftLDepth.gain.setValueAtTime(65, now);
    driftL.connect(driftLDepth);
    driftLDepth.connect(airLpL.frequency);

    const driftR = ctx.createOscillator();
    driftR.type = "sine";
    driftR.frequency.setValueAtTime(0.069, now);
    const driftRDepth = ctx.createGain();
    driftRDepth.gain.setValueAtTime(85, now);
    driftR.connect(driftRDepth);
    driftRDepth.connect(airLpR.frequency);

    airSrcL.connect(airLpL);
    airLpL.connect(airPanL);
    airPanL.connect(airGain);

    airSrcR.connect(airLpR);
    airLpR.connect(airPanR);
    airPanR.connect(airGain);

    subA.start(now);
    subB.start(now);
    bodyA.start(now);
    bodyB.start(now);
    subFifth.start(now);
    rumbleSrc.start(now, 0.25);
    breathLfo.start(now);
    airSrcL.start(now, 0.0);
    airSrcR.start(now, 1.85);
    driftL.start(now);
    driftR.start(now);

    stoppables.push(
      subA,
      subB,
      bodyA,
      bodyB,
      subFifth,
      rumbleSrc,
      breathLfo,
      airSrcL,
      airSrcR,
      driftL,
      driftR,
    );

    return {
      bedLp,
      bedGain,
      airGain,
      airLpL,
      airLpR,
      stop: () => {
        for (const s of stoppables) {
          try {
            s.stop();
          } catch {
            // already stopped
          }
        }
      },
    };
  }

  private createPanner(ctx: AudioContext, pan: number): AudioNode {
    if (typeof ctx.createStereoPanner === "function") {
      const p = ctx.createStereoPanner();
      p.pan.setValueAtTime(clamp(pan, -1, 1), ctx.currentTime);
      return p;
    }
    return ctx.createGain();
  }

  private clearTimers(): void {
    if (this.fadeTimer) {
      clearTimeout(this.fadeTimer);
      this.fadeTimer = null;
    }
    if (this.suspendTimer) {
      clearTimeout(this.suspendTimer);
      this.suspendTimer = null;
    }
  }

  private pinSilent(ctx: AudioContext): void {
    if (!this.masterGain) return;
    const now = Math.max(0, ctx.currentTime);
    this.masterGain.gain.cancelScheduledValues(0);
    this.masterGain.gain.setValueAtTime(0, 0);
    if (now > 0) {
      this.masterGain.gain.setValueAtTime(0, now);
    }
    this.masterGain.gain.value = 0;
  }

  /**
   * Fade output in from exact digital zero after `settleMs` so CoreAudio hardware
   * wake-up, Convolver FFT init, and WebGPU shader compilation never starve or
   * step-jump the first audible block.
   */
  private scheduleFadeIn(ctx: AudioContext, tau: number, settleMs: number): void {
    if (this.fadeTimer) {
      clearTimeout(this.fadeTimer);
      this.fadeTimer = null;
    }
    const startRamp = () => {
      this.fadeTimer = null;
      if (this._disposed || !this._enabled || this.ctx !== ctx || !this.masterGain) return;
      if (ctx.state !== "running") {
        this.armAutoplayUnlock();
        return;
      }
      const target = this._paused ? 0.15 : 0.86;
      const now = Math.max(0, ctx.currentTime);
      // Schedule slightly ahead of the live audio clock so the render thread
      // always begins from exact 0.0 on a clean frame boundary.
      const startAt = now + 0.035;
      const linearSpan = 0.16;

      if (this.bedBus && !this.bedOpened) {
        this.bedOpened = true;
        this.bedBus.gain.cancelScheduledValues(0);
        this.bedBus.gain.setValueAtTime(0, now);
        this.bedBus.gain.setValueAtTime(0, startAt);
        this.bedBus.gain.linearRampToValueAtTime(1, startAt + 0.24);
      }

      this.masterGain.gain.cancelScheduledValues(0);
      this.masterGain.gain.setValueAtTime(0, now);
      this.masterGain.gain.setValueAtTime(0, startAt);
      this.masterGain.gain.linearRampToValueAtTime(target * 0.14, startAt + linearSpan);
      this.masterGain.gain.setTargetAtTime(target, startAt + linearSpan, tau);
      this.hasFadedIn = true;
      this.hasOutput = true;
    };

    if (settleMs <= 0) {
      startRamp();
    } else {
      this.fadeTimer = setTimeout(startRamp, settleMs);
    }
  }

  private clearUnlockHook(): void {
    if (this.unlockCleanup) {
      this.unlockCleanup();
      this.unlockCleanup = null;
    }
  }

  private armAutoplayUnlock(): void {
    if (this.unlockCleanup || typeof window === "undefined") return;
    const onGesture = () => {
      this.clearUnlockHook();
      if (this._disposed || !this._enabled) return;
      const ctx = this.ctx;
      if (ctx && ctx.state === "suspended") {
        this.pinSilent(ctx);
        void ctx
          .resume()
          .then(() => {
            if (this._disposed || !this._enabled || this.ctx !== ctx) return;
            this.emit();
            this.scheduleFadeIn(ctx, 0.24, 40);
          })
          .catch(() => {});
      }
    };
    window.addEventListener("pointerdown", onGesture, { capture: true, passive: true });
    window.addEventListener("keydown", onGesture, { capture: true });
    this.unlockCleanup = () => {
      window.removeEventListener("pointerdown", onGesture, { capture: true });
      window.removeEventListener("keydown", onGesture, { capture: true });
    };
  }

  /**
   * Attempt to start the spatial soundscape on mount with a pop-free silent
   * hardware warmup + gentle fade-in, unless the user previously muted it.
   * If the browser/WebView blocks autoplay until a gesture, stays honestly
   * muted in UI and unlocks cleanly on the next gesture.
   */
  autoStart(): void {
    if (this._disposed || !this.supported || this.savedMuted) return;
    this.enable({ fadeTau: 0.32, persist: false, settleMs: 220 });
  }

  enable(opts?: { fadeTau?: number; persist?: boolean; settleMs?: number }): void {
    if (this._disposed || !this.supported) return;
    const createdFresh = !this.ctx || this.ctx.state === "closed";
    if (createdFresh) {
      this.buildGraph();
    }
    const ctx = this.ctx;
    if (!ctx || !this.masterGain) return;
    this.clearTimers();

    this._enabled = true;
    if (opts?.persist !== false) {
      setAudioMutedPref(false);
    }

    const tau = opts?.fadeTau ?? 0.16;
    const settleMs = opts?.settleMs ?? (createdFresh ? 90 : 35);

    // If audio is already running and audible (e.g. unmuting mid-fade-out before
    // suspend fired), smoothly reverse the fade from its current gain.
    // Using setTargetAtTime directly avoids cancelScheduledValues snapping to intrinsic 0 in WebKit.
    if (!createdFresh && (this.hasFadedIn || this.hasOutput) && ctx.state === "running") {
      const now = ctx.currentTime;
      this.masterGain.gain.setTargetAtTime(this._paused ? 0.15 : 0.86, now, tau);
      this.hasFadedIn = true;
      this.hasOutput = true;
      this.emit();
      return;
    }

    // Cold start or waking from suspend: stay at exact digital zero until
    // ctx.resume() resolves and the hardware settle cushion clears.
    this.pinSilent(ctx);
    const resumed = ctx.resume();
    this.emit();
    void resumed
      .then(() => {
        if (this._disposed || !this._enabled || this.ctx !== ctx) return;
        if (ctx.state === "suspended") {
          this.armAutoplayUnlock();
          this.emit();
          return;
        }
        this.clearUnlockHook();
        this.emit();
        this.scheduleFadeIn(ctx, tau, settleMs);
      })
      .catch(() => {
        if (!this._disposed && this._enabled && this.ctx === ctx) {
          this.armAutoplayUnlock();
          this.emit();
        }
      });
  }

  disable(): void {
    this._enabled = false;
    this.clearUnlockHook();
    this.clearTimers();
    setAudioMutedPref(true);
    const ctx = this.ctx;
    if (ctx && this.masterGain) {
      if (this.hasOutput && ctx.state === "running") {
        // Exponential decay via setTargetAtTime starts seamlessly from WebKit's live
        // computed gain without cancelScheduledValues snapping back to intrinsic 0,
        // and leaves no future setValueAtTime(0) that could ambush a rapid unmute.
        const now = ctx.currentTime;
        this.masterGain.gain.setTargetAtTime(0, now, 0.022);
        this.suspendTimer = setTimeout(() => {
          this.suspendTimer = null;
          if (!this._enabled && !this._disposed && ctx.state === "running") {
            this.hasFadedIn = false;
            this.hasOutput = false;
            this.pinSilent(ctx);
            void ctx.suspend();
          }
        }, 280);
      } else {
        this.hasFadedIn = false;
        this.hasOutput = false;
        this.pinSilent(ctx);
        if (ctx.state === "running") {
          void ctx.suspend();
        }
      }
    }
    this.emit();
  }

  toggle(): void {
    if (this.audible) this.disable();
    else this.enable();
  }

  /**
   * Gently hush the chamber soundscape and halt new foley triggers while the
   * user pauses Resonator in Field Interpreter mode.
   */
  setPaused(paused: boolean): void {
    if (this._paused === paused) return;
    this._paused = paused;
    const ctx = this.ctx;
    if (ctx && this.masterGain && this._enabled && this.hasFadedIn && ctx.state === "running") {
      const now = ctx.currentTime;
      this.masterGain.gain.setTargetAtTime(paused ? 0.15 : 0.86, now, paused ? 0.14 : 0.18);
    }
  }

  /**
   * Smoothly modulate the continuous room hum and stereo air bed based on
   * live relay event rate (called ~8 Hz from the HUD flush loop).
   */
  setActivity(ratePerSec: number): void {
    // Logarithmic response so the room hum breathes smoothly across 0..150+ ev/s
    const norm = clamp(Math.log1p(Math.max(0, ratePerSec)) / Math.log1p(90), 0, 1);
    this.activityEnergy = this.activityEnergy * 0.78 + norm * 0.22;
    if (!this.ready || !this.ctx || !this.bed) return;
    if (Math.abs(this.activityEnergy - this.lastAppliedActivity) < 0.004) return;
    this.lastAppliedActivity = this.activityEnergy;
    const now = this.ctx.currentTime;
    const e = this.activityEnergy;
    // Quiet room: 165 Hz warm dark hum; busy stream: opens softly up to ~310 Hz
    this.bed.bedLp.frequency.setTargetAtTime(165 + e * 145, now, 0.45);
    this.bed.bedGain.gain.setTargetAtTime(0.56 + e * 0.28, now, 0.45);
    // Air shimmer inhales subtly when community activity rises
    this.bed.airGain.gain.setTargetAtTime(0.028 + e * 0.034, now, 0.55);
    this.bed.airLpL.frequency.setTargetAtTime(340 + e * 180, now, 0.6);
    this.bed.airLpR.frequency.setTargetAtTime(490 + e * 240, now, 0.6);
  }

  /**
   * Trigger a tactile, spatially placed foley texture for a live Resonator event,
   * plus stereo-panning filament air sweeps for any causal bridges it carries.
   */
  triggerSignal(sig: ClassifiedSignal): void {
    if (this._paused || !this.ready || !this.ctx || !this.dryBus || !this.wetBus) return;
    const ctx = this.ctx;
    const now = ctx.currentTime + 0.004;

    // Presence heartbeats ("pulse") breathe through the continuous room hum rather
    // than firing discrete foley clicks.
    if (sig.lane !== "pulse") {
      const priority = sig.priority === "hero" ? "high" : "low";
      const dur = this.laneDuration(sig.lane, sig.kind);
      if (this.eventGate.allow(now, priority, dur)) {
        const rate = this.eventGate.rate(now);
        const densityScale = 1 / Math.sqrt(1 + rate * 0.34);
        const space = mapFieldToSpace(sig.seedX, sig.seedY);
        const intensity = clamp(0.45 + sig.energy * 0.85, 0.35, 1.3) * densityScale;

        this.playLaneFoley(ctx, now, sig.lane, sig.kind, space, intensity);
      }
    }

    if (sig.bridges && sig.bridges.length > 0) {
      // Trigger at most one spatial panning bridge sweep per event so stereo motion stays legible
      this.triggerBridge(sig.bridges[0]);
    }
  }

  private laneDuration(lane: SignalLane, kind: number): number {
    switch (lane) {
      case "artifact":
        return 0.48;
      case "status":
        return 0.32;
      case "private":
        return kind === 1059 ? 0.24 : 0.18;
      case "agent":
        return 0.16;
      case "reaction":
        return 0.07;
      case "typing":
        return 0.04;
      case "message":
      default:
        return 0.16;
    }
  }

  private routeSpatial(
    ctx: AudioContext,
    sourceOut: AudioNode,
    space: SpatialCoords,
    wetBoost = 1.0,
  ): () => void {
    if (!this.dryBus || !this.wetBus) return () => {};
    const panner = this.createPanner(ctx, space.pan);
    const dry = ctx.createGain();
    dry.gain.setValueAtTime(space.dryGain, ctx.currentTime);
    const wet = ctx.createGain();
    wet.gain.setValueAtTime(clamp(space.wetSend * wetBoost, 0.08, 0.95), ctx.currentTime);

    sourceOut.connect(panner);
    panner.connect(dry);
    panner.connect(wet);
    dry.connect(this.dryBus);
    wet.connect(this.wetBus);

    return () => {
      try {
        sourceOut.disconnect();
      } catch {
        // ignore
      }
      try {
        panner.disconnect();
      } catch {
        // ignore
      }
      try {
        dry.disconnect();
      } catch {
        // ignore
      }
      try {
        wet.disconnect();
      } catch {
        // ignore
      }
    };
  }

  private detachWhenFinished(
    sources: AudioScheduledSourceNode[],
    extraNodes: AudioNode[],
    cleanup?: () => void,
  ): void {
    let remaining = sources.length;
    if (remaining === 0) {
      cleanup?.();
      return;
    }
    for (const src of sources) {
      src.onended = () => {
        src.onended = null;
        try {
          src.disconnect();
        } catch {
          // ignore
        }
        remaining -= 1;
        if (remaining <= 0) {
          for (const node of extraNodes) {
            try {
              node.disconnect();
            } catch {
              // ignore
            }
          }
          cleanup?.();
        }
      };
    }
  }

  private randomNoiseOffset(buf: AudioBuffer | null, padSec: number): number {
    if (!buf) return 0;
    const maxStart = Math.max(0, buf.duration - padSec - 0.05);
    return Math.random() * maxStart;
  }

  private playLaneFoley(
    ctx: AudioContext,
    t: number,
    lane: SignalLane,
    kind: number,
    space: SpatialCoords,
    intensity: number,
  ): void {
    const jitter = () => 0.88 + Math.random() * 0.24;

    switch (lane) {
      case "message": {
        // Soft parchment/felt fingertip tap + damped hollow wood-glass body resonance
        const out = ctx.createGain();
        out.gain.setValueAtTime(1, t);
        const cleanup = this.routeSpatial(ctx, out, space, 1.0);
        const sources: AudioScheduledSourceNode[] = [];
        const nodes: AudioNode[] = [];

        // 1) Felt/parchment transient brush
        if (this.brownBuf) {
          const src = ctx.createBufferSource();
          src.buffer = this.brownBuf;
          const bp = ctx.createBiquadFilter();
          bp.type = "bandpass";
          bp.frequency.setValueAtTime(860 * jitter() * space.airCutoffMul, t);
          bp.Q.setValueAtTime(1.8, t);
          const env = ctx.createGain();
          const peak = 0.22 * intensity;
          env.gain.setValueAtTime(0.0001, t);
          env.gain.linearRampToValueAtTime(peak, t + 0.004);
          env.gain.exponentialRampToValueAtTime(0.0001, t + 0.048);
          src.connect(bp);
          bp.connect(env);
          env.connect(out);
          src.start(t, this.randomNoiseOffset(this.brownBuf, 0.08), 0.065);
          sources.push(src);
          nodes.push(bp, env);
        }

        // 2) Heavily damped low hollow thump (non-melodic pitch drop)
        const osc = ctx.createOscillator();
        osc.type = "sine";
        const baseF = 165 * jitter();
        osc.frequency.setValueAtTime(baseF, t);
        osc.frequency.exponentialRampToValueAtTime(baseF * 0.62, t + 0.085);
        const bodyEnv = ctx.createGain();
        const bodyPeak = 0.14 * intensity;
        bodyEnv.gain.setValueAtTime(0.0001, t);
        bodyEnv.gain.linearRampToValueAtTime(bodyPeak, t + 0.003);
        bodyEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.115);
        osc.connect(bodyEnv);
        bodyEnv.connect(out);
        osc.start(t);
        osc.stop(t + 0.13);
        sources.push(osc);
        nodes.push(bodyEnv);
        this.detachWhenFinished(sources, nodes, cleanup);
        break;
      }

      case "private": {
        if (kind === 1059) {
          // Encrypted DM: intimate close-mic silk friction / soft breath whisper
          if (!this.pinkBuf) break;
          const out = ctx.createGain();
          out.gain.setValueAtTime(1, t);
          const intimateSpace: SpatialCoords = {
            ...space,
            pan: space.pan * 0.72,
            dryGain: Math.min(1, space.dryGain * 1.08),
            wetSend: space.wetSend * 0.82,
          };
          const cleanup = this.routeSpatial(ctx, out, intimateSpace, 1.0);

          const src = ctx.createBufferSource();
          src.buffer = this.pinkBuf;
          const bp = ctx.createBiquadFilter();
          bp.type = "bandpass";
          const f0 = 1850 * jitter() * space.airCutoffMul;
          bp.frequency.setValueAtTime(f0 * 0.84, t);
          bp.frequency.exponentialRampToValueAtTime(f0 * 1.16, t + 0.085);
          bp.frequency.exponentialRampToValueAtTime(f0 * 0.78, t + 0.22);
          bp.Q.setValueAtTime(3.2, t);

          const env = ctx.createGain();
          env.gain.setValueAtTime(0.0001, t);
          env.gain.linearRampToValueAtTime(0.11 * intensity, t + 0.042);
          env.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);

          src.connect(bp);
          bp.connect(env);
          env.connect(out);
          src.start(t, this.randomNoiseOffset(this.pinkBuf, 0.25), 0.24);
          this.detachWhenFinished([src], [bp, env], cleanup);
          break;
        }

        // Private channel: distant muffled sub-surface knock (interior, behind frosted glass)
        const out = ctx.createGain();
        out.gain.setValueAtTime(1, t);
        const cleanup = this.routeSpatial(ctx, out, space, 1.38);
        const sources: AudioScheduledSourceNode[] = [];
        const nodes: AudioNode[] = [];

        const lp = ctx.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.setValueAtTime(240 * jitter(), t);
        lp.Q.setValueAtTime(0.9, t);
        lp.connect(out);
        nodes.push(lp);

        const osc = ctx.createOscillator();
        osc.type = "sine";
        const f0 = 112 * jitter();
        osc.frequency.setValueAtTime(f0, t);
        osc.frequency.exponentialRampToValueAtTime(62, t + 0.075);
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, t);
        env.gain.linearRampToValueAtTime(0.18 * intensity, t + 0.009);
        env.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
        osc.connect(env);
        env.connect(lp);
        osc.start(t);
        osc.stop(t + 0.17);
        sources.push(osc);
        nodes.push(env);

        if (this.brownBuf) {
          const n = ctx.createBufferSource();
          n.buffer = this.brownBuf;
          const nEnv = ctx.createGain();
          nEnv.gain.setValueAtTime(0.0001, t);
          nEnv.gain.linearRampToValueAtTime(0.09 * intensity, t + 0.012);
          nEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.095);
          n.connect(nEnv);
          nEnv.connect(lp);
          n.start(t, this.randomNoiseOffset(this.brownBuf, 0.12), 0.11);
          sources.push(n);
          nodes.push(nEnv);
        }
        this.detachWhenFinished(sources, nodes, cleanup);
        break;
      }

      case "status": {
        // Soft resonant air exhalation (presence / mood shift)
        if (!this.pinkBuf) break;
        const out = ctx.createGain();
        out.gain.setValueAtTime(1, t);
        const cleanup = this.routeSpatial(ctx, out, space, 1.28);

        const src = ctx.createBufferSource();
        src.buffer = this.pinkBuf;
        const bp = ctx.createBiquadFilter();
        bp.type = "bandpass";
        const f0 = 620 * jitter() * space.airCutoffMul;
        bp.frequency.setValueAtTime(f0 * 0.78, t);
        bp.frequency.exponentialRampToValueAtTime(f0 * 1.24, t + 0.14);
        bp.frequency.exponentialRampToValueAtTime(f0 * 0.72, t + 0.32);
        bp.Q.setValueAtTime(3.8, t);

        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, t);
        env.gain.linearRampToValueAtTime(0.075 * intensity, t + 0.08);
        env.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);

        src.connect(bp);
        bp.connect(env);
        env.connect(out);
        src.start(t, this.randomNoiseOffset(this.pinkBuf, 0.36), 0.34);
        this.detachWhenFinished([src], [bp, env], cleanup);
        break;
      }

      case "typing": {
        // Whisper-quiet distant graphite-on-paper micro-grain
        if (!this.pinkBuf) break;
        const out = ctx.createGain();
        out.gain.setValueAtTime(1, t);
        const cleanup = this.routeSpatial(ctx, out, space, 0.75);

        const src = ctx.createBufferSource();
        src.buffer = this.pinkBuf;
        const bp = ctx.createBiquadFilter();
        bp.type = "bandpass";
        bp.frequency.setValueAtTime((1400 + Math.random() * 900) * space.airCutoffMul, t);
        bp.Q.setValueAtTime(2.6, t);

        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, t);
        env.gain.linearRampToValueAtTime(0.032 * intensity, t + 0.004);
        env.gain.exponentialRampToValueAtTime(0.0001, t + 0.032);

        src.connect(bp);
        bp.connect(env);
        env.connect(out);
        src.start(t, this.randomNoiseOffset(this.pinkBuf, 0.05), 0.04);
        this.detachWhenFinished([src], [bp, env], cleanup);
        break;
      }

      case "agent": {
        // Micro-electrostatic filament crackle / analog relay ticks (2-3 tiny grains)
        if (!this.whiteBuf) break;
        const out = ctx.createGain();
        out.gain.setValueAtTime(1, t);
        const cleanup = this.routeSpatial(ctx, out, space, 0.92);
        const sources: AudioScheduledSourceNode[] = [];
        const nodes: AudioNode[] = [];

        const grains = Math.random() < 0.55 ? 2 : 3;
        let offset = 0;
        for (let i = 0; i < grains; i++) {
          const gt = t + offset;
          const src = ctx.createBufferSource();
          src.buffer = this.whiteBuf;
          const bp = ctx.createBiquadFilter();
          bp.type = "bandpass";
          bp.frequency.setValueAtTime((2400 + Math.random() * 2100) * space.airCutoffMul, gt);
          bp.Q.setValueAtTime(4.8, gt);

          const env = ctx.createGain();
          const grainPeak = (0.095 - i * 0.016) * intensity;
          const decay = 0.006 + Math.random() * 0.007;
          env.gain.setValueAtTime(0.0001, gt);
          env.gain.linearRampToValueAtTime(Math.max(0.01, grainPeak), gt + 0.0012);
          env.gain.exponentialRampToValueAtTime(0.0001, gt + decay);

          src.connect(bp);
          bp.connect(env);
          env.connect(out);
          src.start(gt, this.randomNoiseOffset(this.whiteBuf, 0.03), decay + 0.01);
          sources.push(src);
          nodes.push(bp, env);
          offset += 0.019 + Math.random() * 0.028;
        }

        // Ultra-short damped wire/glass spark resonance (non-pitched micro-ping)
        const wire = ctx.createOscillator();
        wire.type = "triangle";
        const wf = (1280 + Math.random() * 820) * space.airCutoffMul;
        wire.frequency.setValueAtTime(wf, t);
        wire.frequency.exponentialRampToValueAtTime(wf * 0.85, t + 0.024);
        const wEnv = ctx.createGain();
        wEnv.gain.setValueAtTime(0.0001, t);
        wEnv.gain.linearRampToValueAtTime(0.022 * intensity, t + 0.0015);
        wEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.028);
        wire.connect(wEnv);
        wEnv.connect(out);
        wire.start(t);
        wire.stop(t + 0.035);
        sources.push(wire);
        nodes.push(wEnv);
        this.detachWhenFinished(sources, nodes, cleanup);
        break;
      }

      case "artifact": {
        // Weighted glass/stone settling + slow blooming resonant air wash
        const out = ctx.createGain();
        out.gain.setValueAtTime(1, t);
        const cleanup = this.routeSpatial(ctx, out, space, 1.3);
        const sources: AudioScheduledSourceNode[] = [];
        const nodes: AudioNode[] = [];

        // Low physical settling thump
        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.setValueAtTime(104 * jitter(), t);
        osc.frequency.exponentialRampToValueAtTime(66, t + 0.19);
        const bEnv = ctx.createGain();
        bEnv.gain.setValueAtTime(0.0001, t);
        bEnv.gain.linearRampToValueAtTime(0.16 * intensity, t + 0.014);
        bEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
        osc.connect(bEnv);
        bEnv.connect(out);
        osc.start(t);
        osc.stop(t + 0.26);
        sources.push(osc);
        nodes.push(bEnv);

        // Blooming filtered air wash
        if (this.pinkBuf) {
          const src = ctx.createBufferSource();
          src.buffer = this.pinkBuf;
          const bp = ctx.createBiquadFilter();
          bp.type = "bandpass";
          const fStart = 480 * jitter() * space.airCutoffMul;
          bp.frequency.setValueAtTime(fStart, t);
          bp.frequency.exponentialRampToValueAtTime(fStart * 2.1, t + 0.16);
          bp.frequency.exponentialRampToValueAtTime(fStart * 1.25, t + 0.45);
          bp.Q.setValueAtTime(2.8, t);

          const env = ctx.createGain();
          env.gain.setValueAtTime(0.0001, t);
          env.gain.linearRampToValueAtTime(0.11 * intensity, t + 0.085);
          env.gain.exponentialRampToValueAtTime(0.0001, t + 0.46);

          src.connect(bp);
          bp.connect(env);
          env.connect(out);
          src.start(t, this.randomNoiseOffset(this.pinkBuf, 0.5), 0.48);
          sources.push(src);
          nodes.push(bp, env);
        }
        this.detachWhenFinished(sources, nodes, cleanup);
        break;
      }

      case "reaction": {
        // Tiny water-bead / ice-crystal micro-tick
        if (!this.whiteBuf) break;
        const out = ctx.createGain();
        out.gain.setValueAtTime(1, t);
        const cleanup = this.routeSpatial(ctx, out, space, 1.15);

        const src = ctx.createBufferSource();
        src.buffer = this.whiteBuf;
        const bp = ctx.createBiquadFilter();
        bp.type = "bandpass";
        bp.frequency.setValueAtTime((3100 + Math.random() * 2100) * space.airCutoffMul, t);
        bp.Q.setValueAtTime(3.6, t);

        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, t);
        env.gain.linearRampToValueAtTime(0.075 * intensity, t + 0.0015);
        env.gain.exponentialRampToValueAtTime(0.0001, t + 0.018);

        src.connect(bp);
        bp.connect(env);
        env.connect(out);
        src.start(t, this.randomNoiseOffset(this.whiteBuf, 0.04), 0.025);
        this.detachWhenFinished([src], [bp, env], cleanup);
        break;
      }
    }
  }

  /**
   * Synthesize a spatial panning filament air-sweep synced to a causal bridge
   * traveling between two community neighborhoods.
   */
  triggerBridge(br: SignalBridge): void {
    if (this._paused || !this.ready || !this.ctx || !this.dryBus || !this.wetBus || !this.pinkBuf) return;
    const ctx = this.ctx;
    const now = ctx.currentTime + 0.01;

    const dist = Math.hypot(br.toX - br.fromX, br.toY - br.fromY);
    if (dist < 0.06) return;

    const dur = clamp(0.42 + dist * 0.48, 0.45, 0.88);
    if (!this.bridgeGate.allow(now, "high", dur)) return;

    const pan0 = mapFieldToSpace(br.fromX, br.fromY).pan;
    const pan1 = mapFieldToSpace(br.toX, br.toY).pan;

    const src = ctx.createBufferSource();
    src.buffer = this.pinkBuf;

    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    const [f0, fPeak, fEnd, q] = this.bridgeFilterProfile(br.kind);
    bp.frequency.setValueAtTime(f0, now);
    bp.frequency.exponentialRampToValueAtTime(fPeak, now + dur * 0.45);
    bp.frequency.exponentialRampToValueAtTime(fEnd, now + dur);
    bp.Q.setValueAtTime(q, now);

    const env = ctx.createGain();
    const peak = 0.084 * clamp(br.strength, 0.5, 1.2);
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(peak, now + Math.min(0.11, dur * 0.25));
    env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    const panNode = this.createPanner(ctx, pan0);
    if ("pan" in panNode) {
      const sp = panNode as StereoPannerNode;
      sp.pan.setValueAtTime(pan0, now);
      sp.pan.linearRampToValueAtTime(pan1, now + dur);
    }

    const dry = ctx.createGain();
    dry.gain.setValueAtTime(0.45, now);
    const wet = ctx.createGain();
    wet.gain.setValueAtTime(0.72, now);

    src.connect(bp);
    bp.connect(env);
    env.connect(panNode);
    panNode.connect(dry);
    panNode.connect(wet);
    dry.connect(this.dryBus);
    wet.connect(this.wetBus);

    src.start(now, this.randomNoiseOffset(this.pinkBuf, dur + 0.05), dur + 0.04);
    this.detachWhenFinished([src], [bp, env, panNode, dry, wet]);
  }

  private bridgeFilterProfile(kind: BridgeKind): [number, number, number, number] {
    switch (kind) {
      case "citation":
        return [520, 1180, 620, 6.2];
      case "agent-owner":
        return [680, 1620, 880, 6.8];
      case "actor":
        return [240, 480, 290, 4.8];
      case "mention":
        return [420, 920, 520, 5.6];
      case "reply":
      default:
        return [360, 780, 460, 5.4];
    }
  }

  setSurfaceHidden(hidden: boolean): void {
    if (this._surfaceHidden === hidden) return;
    this._surfaceHidden = hidden;
    this.syncVisibility();
  }

  private syncVisibility(): void {
    const ctx = this.ctx;
    if (!ctx || this._disposed) return;
    if (this.effectiveHidden) {
      this.clearTimers();
      if (this.hasOutput && this.masterGain && ctx.state === "running") {
        const now = ctx.currentTime;
        this.masterGain.gain.setTargetAtTime(0, now, 0.022);
        this.suspendTimer = setTimeout(() => {
          this.suspendTimer = null;
          if (!this._disposed && this.effectiveHidden && ctx.state === "running") {
            this.hasFadedIn = false;
            this.hasOutput = false;
            this.pinSilent(ctx);
            void ctx.suspend();
          }
        }, 280);
      } else {
        this.hasFadedIn = false;
        this.hasOutput = false;
        void ctx.suspend();
      }
    } else if (this._enabled) {
      this.clearTimers();
      this.pinSilent(ctx);
      void ctx
        .resume()
        .then(() => {
          if (this._disposed || !this._enabled || this.ctx !== ctx || this.effectiveHidden) return;
          this.scheduleFadeIn(ctx, 0.22, 60);
        })
        .catch(() => {});
    }
  }

  private onVisibility = (): void => {
    this.syncVisibility();
  };

  dispose(): void {
    this._disposed = true;
    const hadOutput = this.hasOutput && !!this.ctx && this.ctx.state === "running";
    this._enabled = false;
    this.hasFadedIn = false;
    this.hasOutput = false;
    this.bedOpened = false;
    this.clearUnlockHook();
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.onVisibility);
    }
    this.clearTimers();

    const ctx = this.ctx;
    const bed = this.bed;
    const teardownGain = this.teardownGain;
    this.ctx = null;
    this.bed = null;
    this.masterGain = null;
    this.teardownGain = null;
    this.mediaDest = null;
    this.dryBus = null;
    this.wetBus = null;
    this.bedBus = null;
    this.whiteBuf = null;
    this.pinkBuf = null;
    this.brownBuf = null;
    this.subs.clear();

    const finishClose = () => {
      if (bed) bed.stop();
      if (ctx && ctx.state !== "closed") {
        void ctx.close();
      }
    };

    if (hadOutput && ctx && teardownGain) {
      // Fade the untouched unity-gain teardown stage exponentially to -95 dBFS by 240ms
      // (zero cancelScheduledValues snap and immune to pending masterGain ramps),
      // then wait past CoreAudio's playback hardware buffer (~45ms) before stopping
      // bed sources and closing the AudioContext so teardown is completely click-free.
      const now = ctx.currentTime;
      teardownGain.gain.setTargetAtTime(0, now, 0.022);
      teardownGain.gain.setValueAtTime(0, now + 0.24);
      setTimeout(() => {
        if (bed) bed.stop();
        setTimeout(() => {
          if (ctx.state !== "closed") {
            void ctx.close();
          }
        }, 60);
      }, 280);
    } else {
      finishClose();
    }
  }
}
