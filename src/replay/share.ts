import { isDir, validateConfig } from '../engine';
import type { Dir, GameConfig, PresetId } from '../engine';
import { hashString } from '../rng';
import { REPLAY_FORMAT_VERSION } from '.';
import type { Replay, ReplayInput } from '.';

/**
 * Share links: a whole replay packed into the URL fragment (`#r=...`), so a
 * shared run needs no server and works on static hosting. The fragment is
 * never sent to the server either.
 *
 * Layout (before base64url): [link version][flags][body...]. The body may be
 * deflate-compressed (flag bit 0). Body fields, in order:
 *   engine version (varint), width (u8), height (u8), preset (u8),
 *   seed (u32 LE), status (u8), ticks (varint), score (varint),
 *   mode (u8: 0 classic, 1 daily) [+ UTC day since 1970 (varint) if daily],
 *   input count (varint), then each input as varint((tickDelta << 2) | dir),
 *   then a 16-bit checksum of everything before it.
 */
export const SHARE_LINK_VERSION = 1;
export const SHARE_PARAM = 'r';

export type SharedMode =
  | { kind: 'classic' }
  | { kind: 'daily'; dayKey: string }
  /** A run played by an AI agent, from the Watch AI screen or the benchmark. */
  | { kind: 'ai'; agentId: string };

/** Agent ids in links: short, plain characters only (see AGENT_ID in src/ai/registry). */
const AGENT_ID_IN_LINK = /^[A-Za-z0-9@:._-]{1,64}$/;

export interface SharedRun {
  readonly replay: Replay;
  readonly mode: SharedMode;
}

export class ShareLinkError extends Error {}

const PRESETS: readonly PresetId[] = ['chill', 'normal', 'frenzy'];
const STATUSES: readonly Replay['status'][] = ['dead', 'won', 'playing'];
const DAY_MS = 86_400_000;

class Writer {
  private bytes: number[] = [];
  u8(v: number): void {
    this.bytes.push(v & 0xff);
  }
  u32(v: number): void {
    for (let i = 0; i < 4; i++) this.u8(v >>> (i * 8));
  }
  varint(v: number): void {
    if (!Number.isInteger(v) || v < 0) throw new ShareLinkError(`bad varint ${v}`);
    let n = v;
    while (n >= 0x80) {
      this.u8((n % 0x80) | 0x80);
      n = Math.floor(n / 0x80);
    }
    this.u8(n);
  }
  out(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }
}

class Reader {
  private i = 0;
  constructor(private readonly b: Uint8Array) {}
  get done(): boolean {
    return this.i >= this.b.length;
  }
  get offset(): number {
    return this.i;
  }
  u8(): number {
    if (this.i >= this.b.length) throw new ShareLinkError('link is cut short');
    return this.b[this.i++] as number;
  }
  u32(): number {
    let v = 0;
    for (let k = 0; k < 4; k++) v += this.u8() * 2 ** (8 * k);
    return v >>> 0;
  }
  varint(): number {
    let v = 0;
    let mul = 1;
    for (let k = 0; k < 8; k++) {
      const byte = this.u8();
      v += (byte & 0x7f) * mul;
      if ((byte & 0x80) === 0) return v;
      mul *= 0x80;
    }
    throw new ShareLinkError('bad number in link');
  }
}

function dayKeyFromDays(days: number): string {
  return new Date(days * DAY_MS).toISOString().slice(0, 10);
}

function daysFromDayKey(key: string): number {
  return Math.round(Date.parse(`${key}T00:00:00Z`) / DAY_MS);
}

function checksum(bytes: Uint8Array, end: number): number {
  let s = '';
  for (let i = 0; i < end; i++) s += String.fromCharCode(bytes[i] as number);
  return hashString(s) & 0xffff;
}

/** Packs a run into bytes (uncompressed body). */
export function packRun(run: SharedRun): Uint8Array {
  const { replay, mode } = run;
  const w = new Writer();
  w.varint(replay.engine);
  w.u8(replay.config.width);
  w.u8(replay.config.height);
  w.u8(PRESETS.indexOf(replay.config.preset));
  w.u32(replay.config.seed);
  w.u8(Math.max(0, STATUSES.indexOf(replay.status)));
  w.varint(replay.ticks);
  w.varint(replay.score);
  if (mode.kind === 'daily') {
    w.u8(1);
    w.varint(daysFromDayKey(mode.dayKey));
  } else if (mode.kind === 'ai') {
    if (!AGENT_ID_IN_LINK.test(mode.agentId)) throw new ShareLinkError('bad agent id');
    w.u8(2);
    w.varint(mode.agentId.length);
    for (let i = 0; i < mode.agentId.length; i++) w.u8(mode.agentId.charCodeAt(i));
  } else {
    w.u8(0);
  }
  w.varint(replay.inputs.length);
  let last = 0;
  for (const [tick, dir] of replay.inputs) {
    w.varint((tick - last) * 4 + dir);
    last = tick;
  }
  const body = w.out();
  const sum = checksum(body, body.length);
  const out = new Uint8Array(body.length + 2);
  out.set(body);
  out[body.length] = sum & 0xff;
  out[body.length + 1] = sum >>> 8;
  return out;
}

/** Unpacks bytes made by packRun, checking every field. */
export function unpackRun(bytes: Uint8Array): SharedRun {
  if (bytes.length < 3) throw new ShareLinkError('link is cut short');
  const end = bytes.length - 2;
  const sum = (bytes[end] as number) | ((bytes[end + 1] as number) << 8);
  if (checksum(bytes, end) !== sum) throw new ShareLinkError('link is damaged');
  const r = new Reader(bytes.subarray(0, end));
  const engine = r.varint();
  const width = r.u8();
  const height = r.u8();
  const preset = PRESETS[r.u8()];
  if (!preset) throw new ShareLinkError('unknown speed in link');
  const seed = r.u32();
  const status = STATUSES[r.u8()];
  if (!status) throw new ShareLinkError('unknown result in link');
  const ticks = r.varint();
  const score = r.varint();
  const kind = r.u8();
  let mode: SharedMode;
  if (kind === 0) mode = { kind: 'classic' };
  else if (kind === 1) mode = { kind: 'daily', dayKey: dayKeyFromDays(r.varint()) };
  else if (kind === 2) {
    const len = r.varint();
    if (len > 64) throw new ShareLinkError('bad agent in link');
    let agentId = '';
    for (let i = 0; i < len; i++) agentId += String.fromCharCode(r.u8());
    if (!AGENT_ID_IN_LINK.test(agentId)) throw new ShareLinkError('bad agent in link');
    mode = { kind: 'ai', agentId };
  } else throw new ShareLinkError('unknown mode in link');
  const count = r.varint();
  if (count > ticks + 1) throw new ShareLinkError('too many inputs in link');
  const inputs: ReplayInput[] = [];
  let tick = 0;
  for (let i = 0; i < count; i++) {
    const v = r.varint();
    const dir = v % 4;
    tick += (v - dir) / 4;
    if (!isDir(dir)) throw new ShareLinkError('bad input in link');
    if (i > 0 && v < 4) throw new ShareLinkError('bad input order in link');
    inputs.push([tick, dir as Dir]);
  }
  if (!r.done) throw new ShareLinkError('extra data in link');
  const config: GameConfig = { width, height, preset, seed };
  try {
    validateConfig(config);
  } catch {
    throw new ShareLinkError('bad board in link');
  }
  return {
    replay: { v: REPLAY_FORMAT_VERSION, engine, config, inputs, ticks, score, status },
    mode,
  };
}

// ---------- compression and text ----------

async function pipe(bytes: Uint8Array, stream: GenericTransformStream): Promise<Uint8Array> {
  const blob = new Blob([bytes as BlobPart]);
  const out = await new Response(blob.stream().pipeThrough(stream)).arrayBuffer();
  return new Uint8Array(out);
}

function canCompress(): boolean {
  return typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';
}

export function toBase64Url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new ShareLinkError('link has bad characters');
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  let s: string;
  try {
    s = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  } catch {
    throw new ShareLinkError('link is damaged');
  }
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

/** Encodes a run as the text that goes after `#r=`. */
export async function encodeShareCode(run: SharedRun): Promise<string> {
  const body = packRun(run);
  let flags = 0;
  let payload = body;
  if (canCompress()) {
    const packed = await pipe(body, new CompressionStream('deflate-raw'));
    if (packed.length < body.length) {
      payload = packed;
      flags |= 1;
    }
  }
  const out = new Uint8Array(payload.length + 2);
  out[0] = SHARE_LINK_VERSION;
  out[1] = flags;
  out.set(payload, 2);
  return toBase64Url(out);
}

/** Decodes the text after `#r=`. Throws ShareLinkError with a short reason. */
export async function decodeShareCode(code: string): Promise<SharedRun> {
  const bytes = fromBase64Url(code.trim());
  if (bytes.length < 3) throw new ShareLinkError('link is cut short');
  if (bytes[0] !== SHARE_LINK_VERSION) {
    throw new ShareLinkError('link is from a newer version of Snacks');
  }
  const flags = bytes[1] as number;
  let body = bytes.subarray(2);
  if (flags & 1) {
    if (!canCompress()) throw new ShareLinkError('this browser cannot open the link');
    try {
      body = await pipe(body, new DecompressionStream('deflate-raw'));
    } catch {
      throw new ShareLinkError('link is damaged');
    }
  }
  return unpackRun(body);
}

/** The share code in a URL or fragment, or null. */
export function shareCodeFromUrl(url: string): string | null {
  const hash = url.includes('#') ? url.slice(url.indexOf('#') + 1) : url;
  const params = new URLSearchParams(hash);
  return params.get(SHARE_PARAM);
}

export function shareUrl(base: string, code: string): string {
  return `${base}#${SHARE_PARAM}=${code}`;
}
