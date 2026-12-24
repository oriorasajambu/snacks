import type { ThemeSounds } from '../themes/types';

export type SoundName =
  | 'eat'
  | 'turn'
  | 'crash'
  | 'win'
  | 'newBest'
  | 'count'
  | 'go'
  | 'click'
  | 'pause'
  | 'portalOpen'
  | 'warp'
  | 'powerup'
  | 'effectEnd'
  | 'dash'
  | 'dashReady';

/**
 * Small sound effects made with Web Audio oscillators: no audio files to
 * download. The context starts on the first tap or key press, as browsers
 * require.
 */
export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  muted = false;
  private pitch = 1;
  private wave: OscillatorType = 'square';

  setTheme(sounds: ThemeSounds | undefined): void {
    this.pitch = sounds?.pitch ?? 1;
    this.wave = sounds?.wave ?? 'square';
  }

  /** Call from a user gesture to allow audio. Safe to call often. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    try {
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.35;
      this.master.connect(this.ctx.destination);
      const len = Math.floor(this.ctx.sampleRate * 0.4);
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = this.noise.getChannelData(0);
      // Fixed pattern, so the crash sounds the same every time.
      let x = 12345;
      for (let i = 0; i < len; i++) {
        x = (Math.imul(x, 1103515245) + 12345) >>> 0;
        data[i] = (x / 0xffffffff) * 2 - 1;
      }
    } catch {
      this.ctx = null;
    }
  }

  /** Suspends audio while the page is hidden. */
  suspend(): void {
    void this.ctx?.suspend();
  }

  play(name: SoundName, opts: { score?: number } = {}): void {
    if (this.muted || !this.ctx || !this.master || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.005;
    const p = this.pitch;
    switch (name) {
      case 'eat': {
        // Rises gently with the score so long runs feel like they build.
        const lift = 1 + Math.min(0.5, (opts.score ?? 0) * 0.006);
        this.tone(660 * p * lift, t, 0.05, 0.5, this.wave);
        this.tone(990 * p * lift, t + 0.045, 0.07, 0.45, this.wave);
        break;
      }
      case 'turn':
        this.tone(220 * p, t, 0.018, 0.08, 'triangle');
        break;
      case 'crash':
        this.sweep(300 * p, 60 * p, t, 0.35, 0.6, 'sawtooth');
        this.burst(t, 0.3, 0.5);
        break;
      case 'win':
        [523, 659, 784, 1047, 1319].forEach((f, i) =>
          this.tone(f * p, t + i * 0.09, 0.14, 0.45, this.wave),
        );
        break;
      case 'newBest':
        [784, 988, 1175, 1568].forEach((f, i) =>
          this.tone(f * p, t + i * 0.07, 0.1, 0.4, this.wave),
        );
        break;
      case 'count':
        this.tone(440 * p, t, 0.09, 0.4, this.wave);
        break;
      case 'go':
        this.tone(880 * p, t, 0.16, 0.45, this.wave);
        break;
      case 'click':
        this.tone(520 * p, t, 0.025, 0.2, 'square');
        break;
      case 'pause':
        this.sweep(600 * p, 300 * p, t, 0.12, 0.3, 'triangle');
        break;
      case 'portalOpen':
        this.tone(392 * p, t, 0.08, 0.25, 'triangle');
        this.tone(587 * p, t + 0.07, 0.12, 0.25, 'triangle');
        break;
      case 'warp':
        this.sweep(250 * p, 1100 * p, t, 0.14, 0.3, 'sine');
        break;
      case 'powerup':
        [523, 784, 1047].forEach((f, i) => this.tone(f * p, t + i * 0.05, 0.08, 0.35, 'triangle'));
        break;
      case 'dash':
        this.sweep(180 * p, 520 * p, t, 0.16, 0.3, 'sawtooth');
        break;
      case 'dashReady':
        this.tone(1320 * p, t, 0.05, 0.18, 'triangle');
        break;
      case 'effectEnd':
        this.sweep(700 * p, 350 * p, t, 0.12, 0.2, 'triangle');
        break;
    }
  }

  private tone(freq: number, at: number, dur: number, vol: number, type: OscillatorType): void {
    const ctx = this.ctx as AudioContext;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, at);
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(vol, at + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g).connect(this.master as GainNode);
    o.start(at);
    o.stop(at + dur + 0.02);
  }

  private sweep(
    from: number,
    to: number,
    at: number,
    dur: number,
    vol: number,
    type: OscillatorType,
  ): void {
    const ctx = this.ctx as AudioContext;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(from, at);
    o.frequency.exponentialRampToValueAtTime(to, at + dur);
    g.gain.setValueAtTime(vol, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g).connect(this.master as GainNode);
    o.start(at);
    o.stop(at + dur + 0.02);
  }

  private burst(at: number, dur: number, vol: number): void {
    const ctx = this.ctx as AudioContext;
    if (!this.noise) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(1800, at);
    f.frequency.exponentialRampToValueAtTime(200, at + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    src
      .connect(f)
      .connect(g)
      .connect(this.master as GainNode);
    src.start(at);
    src.stop(at + dur);
  }
}
