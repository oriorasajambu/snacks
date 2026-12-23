import { CosmeticRng } from '../rng';

const MAX_PARTICLES = 256;

/**
 * Visual effects in board pixels: particles, screen shake and flashes. Uses
 * preallocated typed arrays so nothing is created per frame.
 */
export class Effects {
  private readonly x = new Float32Array(MAX_PARTICLES);
  private readonly y = new Float32Array(MAX_PARTICLES);
  private readonly vx = new Float32Array(MAX_PARTICLES);
  private readonly vy = new Float32Array(MAX_PARTICLES);
  private readonly life = new Float32Array(MAX_PARTICLES);
  private readonly maxLife = new Float32Array(MAX_PARTICLES);
  private readonly color = new Uint8Array(MAX_PARTICLES);
  private next = 0;
  private shakeTime = 0;
  private shakeTotal = 0;
  private shakePower = 0;
  private flashTime = 0;
  private flashTotal = 0;
  readonly rng = new CosmeticRng(0x5eed);
  /** When true, shake and flashes are skipped. */
  reducedMotion = false;
  shakeX = 0;
  shakeY = 0;

  burst(cx: number, cy: number, count: number, colors: number, speed = 40): void {
    for (let i = 0; i < count; i++) {
      const k = this.next;
      this.next = (this.next + 1) % MAX_PARTICLES;
      const a = this.rng.float() * Math.PI * 2;
      const s = speed * (0.4 + this.rng.float() * 0.8);
      this.x[k] = cx;
      this.y[k] = cy;
      this.vx[k] = Math.cos(a) * s;
      this.vy[k] = Math.sin(a) * s - speed * 0.3;
      const l = 0.35 + this.rng.float() * 0.35;
      this.life[k] = l;
      this.maxLife[k] = l;
      this.color[k] = this.rng.int(Math.max(1, colors));
    }
  }

  shake(power: number, ms: number): void {
    if (this.reducedMotion) return;
    this.shakePower = power;
    this.shakeTime = ms;
    this.shakeTotal = ms;
  }

  flash(ms: number): void {
    if (this.reducedMotion) return;
    this.flashTime = ms;
    this.flashTotal = ms;
  }

  /** 0..1 flash strength for this frame. */
  get flashAlpha(): number {
    return this.flashTotal > 0 ? Math.max(0, this.flashTime / this.flashTotal) : 0;
  }

  clear(): void {
    this.life.fill(0);
    this.shakeTime = 0;
    this.flashTime = 0;
    this.shakeX = 0;
    this.shakeY = 0;
  }

  update(dtMs: number): void {
    const dt = dtMs / 1000;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      if ((this.life[i] as number) <= 0) continue;
      this.life[i] = (this.life[i] as number) - dt;
      this.vy[i] = (this.vy[i] as number) + 90 * dt;
      this.x[i] = (this.x[i] as number) + (this.vx[i] as number) * dt;
      this.y[i] = (this.y[i] as number) + (this.vy[i] as number) * dt;
    }
    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dtMs);
      const p = (this.shakePower * this.shakeTime) / this.shakeTotal;
      this.shakeX = Math.round((this.rng.float() * 2 - 1) * p);
      this.shakeY = Math.round((this.rng.float() * 2 - 1) * p);
    } else {
      this.shakeX = 0;
      this.shakeY = 0;
    }
    if (this.flashTime > 0) this.flashTime = Math.max(0, this.flashTime - dtMs);
  }

  draw(ctx: CanvasRenderingContext2D, palette: readonly string[]): void {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const l = this.life[i] as number;
      if (l <= 0) continue;
      ctx.fillStyle = palette[this.color[i] as number] ?? '#fff';
      const size = l > (this.maxLife[i] as number) * 0.5 ? 2 : 1;
      ctx.fillRect(Math.round(this.x[i] as number), Math.round(this.y[i] as number), size, size);
    }
  }
}
