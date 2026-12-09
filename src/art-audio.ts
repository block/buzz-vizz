// Audio and preferences for Buzz Vizz: localStorage helpers, unified mute
// preference across audio visualizations, a shared Web Audio output (ArtAudio)
// with video-player autoplay & click-free fades, plus the keyboard synth
// (TypingSynth) for the Typing visualization. Everything is synthesized with
// Web Audio: no sample files, no network.

// ---------------------------------------------------------------- preferences

const PREF_PREFIX = "buzz-vizz:pref:";

export const artPref = {
  get(key: string, fallback: string): string {
    try {
      const v = window.localStorage?.getItem(PREF_PREFIX + key);
      return v === null || v === undefined ? fallback : v;
    } catch {
      return fallback;
    }
  },
  set(key: string, value: string): void {
    try {
      window.localStorage?.setItem(PREF_PREFIX + key, value);
    } catch {
      // ignore storage errors
    }
  },
};

export const AUDIO_MUTE_PREF = "audio-muted";
const LEGACY_RESONATOR_MUTE_PREF = "resonator-muted";

/**
 * Shared mute preference across all audio-enabled visualizations.
 * Sound defaults to ON (video-player behavior) unless the user explicitly muted.
 * Falls back to legacy "resonator-muted" when the unified key has not been set yet.
 */
export function isAudioMutedPref(): boolean {
  const unified = artPref.get(AUDIO_MUTE_PREF, "");
  if (unified === "1") return true;
  if (unified === "0") return false;
  return artPref.get(LEGACY_RESONATOR_MUTE_PREF, "0") === "1";
}

export function setAudioMutedPref(muted: boolean): void {
  const value = muted ? "1" : "0";
  artPref.set(AUDIO_MUTE_PREF, value);
  artPref.set(LEGACY_RESONATOR_MUTE_PREF, value);
}

/** Minimal shared contract consumed by StageMuteControl across all audio visualizations. */
export interface AudioControlEngine {
  readonly supported: boolean;
  readonly audible: boolean;
  subscribe(cb: () => void): () => void;
  toggle(): void;
}

// ---------------------------------------------------------------- pure helpers

/** Stable 32-bit FNV-1a hash, for pan, pitch, and deterministic jitter. */
export function hashStr(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Spread `n` events across one delivery window. Each event gets its own slice of
 * the window and a random place inside it, so a batch reads as a run of
 * keystrokes instead of one burst at the start. Returned ascending, in ms.
 */
export function planOffsets(n: number, windowMs: number, rand: () => number = Math.random): number[] {
  const out: number[] = [];
  const slice = windowMs / Math.max(1, n);
  for (let i = 0; i < n; i++) out.push(Math.min(windowMs - 1, (i + rand()) * slice));
  return out;
}

export type Priority = "high" | "low";

/**
 * Caps sounds per second (token bucket) and polyphony (live voices). Low
 * priority sounds (agent ticks) must leave `reserve` tokens for high priority
 * ones (humans), so a flood of agent pulses can't mask someone typing.
 * Times are in seconds and may be a little in the future.
 */
export class RateGate {
  private tokens: number;
  private last = 0;
  private ends: number[] = [];
  private recent: number[] = [];
  constructor(
    private perSec = 26,
    private burst = 8,
    private reserve = 3,
    private maxVoices = 16,
  ) {
    this.tokens = burst;
  }
  allow(t: number, priority: Priority, duration: number): boolean {
    t = Math.max(t, this.last);
    this.tokens = Math.min(this.burst, this.tokens + (t - this.last) * this.perSec);
    this.last = t;
    this.ends = this.ends.filter((e) => e > t);
    const need = priority === "high" ? 1 : 1 + this.reserve;
    if (this.tokens < need) return false;
    if (this.ends.length >= (priority === "high" ? this.maxVoices + 4 : this.maxVoices)) return false;
    this.tokens -= 1;
    this.ends.push(t + duration);
    this.recent.push(t);
    return true;
  }
  /** Accepted sounds per second over the last second, for loudness scaling. */
  rate(t: number): number {
    const from = t - 1;
    this.recent = this.recent.filter((r) => r > from);
    return this.recent.length;
  }
}

// ---------------------------------------------------------------- shared output

/**
 * Shared AudioContext output for Buzz Vizz vignettes (such as Typing).
 * Matches the unified video-player audio model: auto-starts when unmuted,
 * stays honestly muted until the next gesture if autoplay is blocked, persists
 * the shared mute preference across visualizations, fades smoothly without clicks,
 * and exposes a live MediaStream tap for video recording.
 */
export class ArtAudio implements AudioControlEngine {
  muted = true;
  volume = ((v) => (Number.isFinite(v) && v >= 0.05 ? Math.min(1, v) : 0.6))(Number(artPref.get("volume", "0.6")));
  played = 0;
  wantsSound = !isAudioMutedPref();
  ctx: AudioContext | null = null;
  bus: GainNode | null = null;
  noise: AudioBuffer | null = null;
  private master: GainNode | null = null;
  private mediaDest: MediaStreamAudioDestinationNode | null = null;
  private subs = new Set<() => void>();
  private disposed = false;
  private surfaceHidden = false;
  private suspendTimer: ReturnType<typeof setTimeout> | null = null;
  private unlockCleanup: (() => void) | null = null;

  constructor() {
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.onVisibility);
    }
  }
  subscribe(cb: () => void) {
    this.subs.add(cb);
    return () => {
      this.subs.delete(cb);
    };
  }
  private emit() {
    this.subs.forEach((s) => s());
  }
  private get effectiveHidden(): boolean {
    return (typeof document !== "undefined" && document.hidden) || this.surfaceHidden;
  }
  get savedMuted(): boolean {
    return isAudioMutedPref();
  }
  get enabled(): boolean {
    return !this.muted;
  }
  /** True when audio is both enabled and actively running (not blocked by autoplay policy). */
  get audible(): boolean {
    return !this.disposed && !this.muted && !!this.ctx && this.ctx.state === "running";
  }
  /** True when sounds can be scheduled right now. */
  get ready(): boolean {
    return this.audible && !this.effectiveHidden;
  }
  get supported(): boolean {
    return typeof window !== "undefined" && typeof window.AudioContext === "function";
  }

  /**
   * Returns a live MediaStream tap of the master audio bus when sound is active,
   * allowing the video exporter to mux live audio into recorded MP4/WebM clips.
   */
  getMediaStream(): MediaStream | null {
    if (!this.audible || !this.ctx || !this.master) return null;
    if (typeof this.ctx.createMediaStreamDestination !== "function") return null;
    if (!this.mediaDest) {
      try {
        this.mediaDest = this.ctx.createMediaStreamDestination();
        this.master.connect(this.mediaDest);
      } catch {
        this.mediaDest = null;
        return null;
      }
    }
    return this.mediaDest.stream;
  }

  private build() {
    if (!this.supported) return;
    const ctx = new AudioContext({ latencyHint: "interactive" });
    this.ctx = ctx;
    this.mediaDest = null;
    ctx.onstatechange = () => this.emit();
    const bus = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 12;
    comp.ratio.value = 4;
    comp.attack.value = 0.003;
    comp.release.value = 0.15;
    const master = ctx.createGain();
    master.gain.value = 0;
    master.gain.setValueAtTime(0, 0);
    // A very short room: dry plus a small wet send, so clicks feel set in a space.
    const verb = ctx.createConvolver();
    const len = Math.floor(ctx.sampleRate * 1.2);
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
    }
    verb.buffer = ir;
    const wet = ctx.createGain();
    wet.gain.value = 0.16;
    bus.connect(comp);
    bus.connect(verb);
    verb.connect(wet);
    wet.connect(comp);
    comp.connect(master);
    master.connect(ctx.destination);
    this.bus = bus;
    this.master = master;
    // Shared noise for every click.
    const n = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = n.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noise = n;
  }

  private level() {
    return Math.min(1.4, this.volume * this.volume * 1.5);
  }
  get status(): string {
    if (this.muted || !this.ctx) return "off";
    return this.ctx.state;
  }

  private clearUnlockHook() {
    if (this.unlockCleanup) {
      this.unlockCleanup();
      this.unlockCleanup = null;
    }
  }

  private armAutoplayUnlock() {
    if (this.unlockCleanup || typeof window === "undefined") return;
    const onGesture = () => {
      this.clearUnlockHook();
      if (this.disposed || this.muted) return;
      const ctx = this.ctx;
      if (ctx && ctx.state === "suspended") {
        void ctx
          .resume()
          .then(() => {
            if (this.disposed || this.muted || this.ctx !== ctx) return;
            if (this.master && ctx.state === "running") {
              this.master.gain.setTargetAtTime(this.level(), ctx.currentTime, 0.06);
            }
            this.emit();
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
   * Attempt to start audio on mount unless the user previously muted sound.
   * If the browser/WebView blocks autoplay until a gesture, stays honestly
   * muted in UI and unlocks cleanly on the next gesture.
   */
  autoStart() {
    if (this.disposed || !this.supported || this.savedMuted) return;
    this.enable({ persist: false, fadeTau: 0.14 });
  }

  enable(opts?: { persist?: boolean; fadeTau?: number }) {
    if (this.disposed || !this.supported) return;
    if (!this.ctx || this.ctx.state === "closed") this.build();
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    if (this.suspendTimer) {
      clearTimeout(this.suspendTimer);
      this.suspendTimer = null;
    }
    this.muted = false;
    this.wantsSound = true;
    if (opts?.persist !== false) {
      setAudioMutedPref(false);
    }
    const tau = opts?.fadeTau ?? 0.05;
    if (this.effectiveHidden) {
      if (ctx.state === "running") void ctx.suspend();
      this.emit();
      return;
    }
    const resumed = ctx.resume();
    if (ctx.state === "running") {
      this.clearUnlockHook();
      this.master.gain.setTargetAtTime(this.level(), ctx.currentTime, tau);
    }
    this.emit();
    void resumed
      .then(() => {
        if (this.disposed || this.muted || this.ctx !== ctx) return;
        if (ctx.state === "suspended") {
          this.armAutoplayUnlock();
          this.emit();
          return;
        }
        this.clearUnlockHook();
        if (this.master) {
          this.master.gain.setTargetAtTime(this.level(), ctx.currentTime, tau);
        }
        this.emit();
      })
      .catch(() => {
        if (!this.disposed && !this.muted && this.ctx === ctx) {
          this.armAutoplayUnlock();
          this.emit();
        }
      });
  }

  disable() {
    this.muted = true;
    this.wantsSound = false;
    this.clearUnlockHook();
    if (this.suspendTimer) {
      clearTimeout(this.suspendTimer);
      this.suspendTimer = null;
    }
    setAudioMutedPref(true);
    const ctx = this.ctx;
    if (ctx && this.master) {
      this.master.gain.setTargetAtTime(0, ctx.currentTime, 0.022);
      this.suspendTimer = setTimeout(() => {
        this.suspendTimer = null;
        if (this.muted && !this.disposed && ctx.state === "running") void ctx.suspend();
      }, 250);
    }
    this.emit();
  }

  toggle() {
    if (this.audible) this.disable();
    else this.enable();
  }

  setVolume(v: number) {
    this.volume = Math.min(1, Math.max(0, v));
    artPref.set("volume", String(this.volume));
    if (this.ctx && this.master && !this.muted) {
      this.master.gain.setTargetAtTime(this.level(), this.ctx.currentTime, 0.02);
    }
    this.emit();
  }

  setSurfaceHidden(hidden: boolean) {
    if (this.surfaceHidden === hidden) return;
    this.surfaceHidden = hidden;
    this.syncVisibility();
  }

  private syncVisibility() {
    const ctx = this.ctx;
    if (!ctx || this.disposed) return;
    if (this.effectiveHidden) {
      if (this.master && ctx.state === "running") {
        this.master.gain.setTargetAtTime(0, ctx.currentTime, 0.02);
      }
      if (ctx.state === "running") void ctx.suspend();
    } else if (!this.muted) {
      void ctx
        .resume()
        .then(() => {
          if (this.disposed || this.muted || this.ctx !== ctx || this.effectiveHidden) return;
          if (this.master && ctx.state === "running") {
            this.master.gain.setTargetAtTime(this.level(), ctx.currentTime, 0.06);
          }
          this.emit();
        })
        .catch(() => {});
    }
  }

  private onVisibility = () => {
    this.syncVisibility();
  };

  dispose() {
    this.disposed = true;
    const hadOutput = !this.muted && !!this.ctx && this.ctx.state === "running";
    this.muted = true;
    this.clearUnlockHook();
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.onVisibility);
    }
    if (this.suspendTimer) {
      clearTimeout(this.suspendTimer);
      this.suspendTimer = null;
    }
    const ctx = this.ctx;
    const master = this.master;
    this.ctx = this.bus = this.master = this.noise = this.mediaDest = null;
    this.subs.clear();
    if (!ctx || ctx.state === "closed") return;
    if (hadOutput && master) {
      const now = ctx.currentTime;
      master.gain.setTargetAtTime(0, now, 0.022);
      setTimeout(() => {
        if (ctx.state !== "closed") void ctx.close();
      }, 220);
    } else {
      void ctx.close();
    }
  }
}

// ---------------------------------------------------------------- keyboard synth

// D minor pentatonic, D3 to D4: whatever channels play together stays in key.
const SCALE = [146.83, 174.61, 196.0, 220.0, 261.63, 293.66];

export type StrikeKind = "human" | "agent";
export type StrikeSpec = { channel: string; kind: StrikeKind };

const rnd = (a: number, b: number) => a + Math.random() * (b - a);

/**
 * Humans: a crisp mechanical click (bright noise burst, a high transient) over a
 * short triangle "thock". Agents: a soft felted tap with the note an octave up.
 * A send, from either, is a heavy Enter key. Both pitch from the same scale, chosen by
 * channel, and pan by channel, so each channel keeps its own voice and place.
 */
export class TypingSynth {
  private gate = new RateGate();
  private sendGate = new RateGate(2.5, 3, 0, 4);
  constructor(private audio: ArtAudio) {}

  strike(s: StrikeSpec, delayMs = 0): boolean {
    const a = this.audio;
    if (!a.ready) return false;
    const ctx = a.ctx!;
    const at = ctx.currentTime + 0.015 + delayMs / 1000;
    const h = hashStr(s.channel);
    const human = s.kind === "human";
    if (!this.gate.allow(at, human ? "high" : "low", 0.2)) return false;
    a.played++;
    const density = 1 / (1 + this.gate.rate(at) / 30);
    const vel = rnd(0.7, 1) * density;
    const pan = (((h >>> 5) % 1000) / 999) * 1.6 - 0.8;
    const note = SCALE[(h >>> 11) % SCALE.length];
    const space = human && Math.random() < 0.08;
    if (human) this.click(at, pan, vel, note, space);
    else this.tick(at, pan, vel, note);
    return true;
  }

  send(s: StrikeSpec): boolean {
    const a = this.audio;
    if (!a.ready) return false;
    const ctx = a.ctx!;
    const at = ctx.currentTime + 0.02;
    if (!this.sendGate.allow(at, "high", 0.6)) return false;
    a.played++;
    const h = hashStr(s.channel);
    const pan = (((h >>> 5) % 1000) / 999) * 1.6 - 0.8;
    const note = SCALE[(h >>> 11) % SCALE.length];
    this.enterKey(at, pan, note, s.kind === "human" ? 1 : 0.7);
    return true;
  }

  private out(pan: number): AudioNode {
    const ctx = this.audio.ctx!;
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    p.connect(this.audio.bus!);
    return p;
  }
  private burst(dest: AudioNode, at: number, type: BiquadFilterType, freq: number, q: number, peak: number, attack: number, decay: number) {
    const ctx = this.audio.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.audio.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.linearRampToValueAtTime(peak, at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
    src.connect(f);
    f.connect(g);
    g.connect(dest);
    src.start(at, Math.random() * 1.8, attack + decay + 0.02);
  }
  private tone(dest: AudioNode, at: number, type: OscillatorType, f0: number, f1: number, peak: number, attack: number, decay: number, sweep = 0.02) {
    const ctx = this.audio.ctx!;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, at);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, at + sweep);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.linearRampToValueAtTime(peak, at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
    o.connect(g);
    g.connect(dest);
    o.start(at);
    o.stop(at + attack + decay + 0.02);
  }

  private click(at: number, pan: number, vel: number, note: number, space: boolean) {
    const d = this.out(pan);
    if (space) {
      this.burst(d, at, "bandpass", rnd(1100, 1600), 0.8, 0.45 * vel, 0.001, 0.05);
      this.tone(d, at, "triangle", note * 0.62 * 1.5, note * 0.62, 0.42 * vel, 0.002, 0.11, 0.03);
      return;
    }
    this.burst(d, at, "bandpass", rnd(2300, 4600), 1.3, 0.8 * vel, 0.0007, rnd(0.014, 0.026));
    this.burst(d, at, "highpass", rnd(5200, 7200), 0.7, 0.2 * vel, 0.0004, 0.006);
    this.tone(d, at, "triangle", note * 1.5 * rnd(0.99, 1.01), note, 0.5 * vel, 0.0015, rnd(0.045, 0.075));
  }

  private tick(at: number, pan: number, vel: number, note: number) {
    const d = this.out(pan);
    this.burst(d, at, "bandpass", rnd(1800, 2600), 1.6, 0.22 * vel, 0.0015, 0.018);
    this.tone(d, at, "sine", note * 2 * 1.04, note * 2, 0.22 * vel, 0.002, rnd(0.06, 0.09), 0.015);
    this.tone(d, at, "sine", note * 3, note * 3, 0.05 * vel, 0.002, 0.04);
  }

  private enterKey(at: number, pan: number, note: number, weight: number) {
    const d = this.out(pan);
    this.tone(d, at, "sine", 170, 62, 0.75 * weight, 0.002, 0.13, 0.06);
    this.burst(d, at, "bandpass", rnd(850, 1050), 0.8, 0.8 * weight, 0.0008, 0.06);
    this.burst(d, at, "highpass", 4800, 0.7, 0.18 * weight, 0.0004, 0.012);
    this.tone(d, at, "triangle", note * 0.5 * 1.3, note * 0.5, 0.28 * weight, 0.002, 0.14, 0.03);
    this.burst(d, at + 0.05, "bandpass", rnd(2200, 2800), 1.2, 0.25 * weight, 0.0006, 0.018);
  }
}
