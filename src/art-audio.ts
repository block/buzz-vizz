// Audio and preferences for Buzz Vizz: localStorage helpers, a shared Web Audio
// output (ArtAudio) that starts muted, plus the keyboard synth (TypingSynth) for
// the Typing visualization. Everything is synthesized with Web Audio: no sample
// files, no network.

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
 * Shared AudioContext output for Buzz Vizz vignettes. Starts muted and only
 * creates the AudioContext inside a user click (autoplay policy).
 */
export class ArtAudio {
  muted = true;
  volume = ((v) => (Number.isFinite(v) && v >= 0.05 ? Math.min(1, v) : 0.6))(Number(artPref.get("volume", "0.6")));
  played = 0;
  wantsSound = artPref.get("sound", "0") === "1";
  ctx: AudioContext | null = null;
  bus: GainNode | null = null;
  noise: AudioBuffer | null = null;
  private master: GainNode | null = null;
  private subs = new Set<() => void>();
  private disposed = false;
  private suspendTimer: ReturnType<typeof setTimeout> | null = null;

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
  /** True when sounds can be scheduled right now. */
  get ready(): boolean {
    return !!this.ctx && !this.muted && this.ctx.state === "running" && !document.hidden && !this.disposed;
  }
  get supported(): boolean {
    return typeof window !== "undefined" && typeof window.AudioContext === "function";
  }

  private build() {
    if (!this.supported) return;
    const ctx = new AudioContext({ latencyHint: "interactive" });
    this.ctx = ctx;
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
  enable() {
    if (this.disposed || !this.supported) return;
    if (!this.ctx || this.ctx.state === "closed") this.build();
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    if (this.suspendTimer) clearTimeout(this.suspendTimer);
    const resumed = ctx.resume();
    this.muted = false;
    this.wantsSound = true;
    artPref.set("sound", "1");
    this.master.gain.cancelScheduledValues(ctx.currentTime);
    this.master.gain.setValueAtTime(this.level(), ctx.currentTime);
    this.emit();
    void resumed.then(() => this.emit());
  }
  disable() {
    this.muted = true;
    this.wantsSound = false;
    artPref.set("sound", "0");
    const ctx = this.ctx;
    if (ctx && this.master) {
      this.master.gain.setTargetAtTime(0, ctx.currentTime, 0.03);
      this.suspendTimer = setTimeout(() => {
        if (this.muted && ctx.state === "running") void ctx.suspend();
      }, 250);
    }
    this.emit();
  }
  toggle() {
    if (this.muted) this.enable();
    else this.disable();
  }
  setVolume(v: number) {
    this.volume = Math.min(1, Math.max(0, v));
    artPref.set("volume", String(this.volume));
    if (this.ctx && this.master && !this.muted) {
      this.master.gain.setTargetAtTime(this.level(), this.ctx.currentTime, 0.02);
    }
    this.emit();
  }
  private onVisibility = () => {
    const ctx = this.ctx;
    if (!ctx || this.disposed) return;
    if (document.hidden) void ctx.suspend();
    else if (!this.muted) void ctx.resume();
  };
  dispose() {
    this.disposed = true;
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.onVisibility);
    }
    if (this.suspendTimer) clearTimeout(this.suspendTimer);
    const ctx = this.ctx;
    this.ctx = this.bus = this.master = this.noise = null;
    if (ctx && ctx.state !== "closed") void ctx.close();
    this.subs.clear();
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
