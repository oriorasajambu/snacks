import { validateConfig } from '../engine';
import type { GameConfig, Mods, PresetId } from '../engine';
import { hashString } from '../rng';
import { ARCADE_REPLAY_FORMAT_VERSION, checkInputs, isInputCode, REPLAY_FORMAT_VERSION } from '.';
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
 *
 * Link version 2 is for Arcade runs only (Classic, daily and Classic AI runs
 * keep writing version 1, so older copies of the game still open them). It
 * adds, right after the mode: a mods byte (bit 0 power-ups, 1 dash, 2 maze,
 * 3 fog, 4 portals) and the Arcade rules version (varint). Mode 3 is an
 * Arcade player's run with its mix id. Inputs are varint((tickDelta << 3) |
 * code), where codes 4 and 5 are dash down and up, and a delta of 0 is
 * allowed for a dash change and a turn on the same tick.
 */
export const SHARE_LINK_VERSION = 1;
export const ARCADE_LINK_VERSION = 2;
export const SHARE_PARAM = 'r';

export type SharedMode =
  | { kind: 'classic' }
  | { kind: 'daily'; dayKey: string }
  /** A run played by an AI agent, from the Watch AI screen or the benchmark. */
  | { kind: 'ai'; agentId: string }
  /** An Arcade player's run. `mix` is a named mix id or `custom`. */
  | { kind: 'arcade'; mix: string };

/** Mix ids in links: short, plain characters only. */
const MIX_IN_LINK = /^[a-z0-9-]{1,24}$/;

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

const MOD_BITS = ['powerups', 'dash', 'maze', 'fog', 'portals'] as const;

function modsByte(mods: Mods): number {
  let b = 0;
  MOD_BITS.forEach((k, i) => {
    if (mods[k]) b |= 1 << i;
  });
  return b;
}

function modsFrom(byte: number, v: number): Mods {
  if (byte >= 1 << MOD_BITS.length) throw new ShareLinkError('unknown switch in link');
  return {
    v,
    powerups: (byte & 1) !== 0,
    dash: (byte & 2) !== 0,
    maze: (byte & 4) !== 0,
    fog: (byte & 8) !== 0,
    portals: (byte & 16) !== 0,
  };
}

function writeText(w: Writer, text: string): void {
  w.varint(text.length);
  for (let i = 0; i < text.length; i++) w.u8(text.charCodeAt(i));
}

function readText(r: Reader, max: number): string {
  const len = r.varint();
  if (len > max) throw new ShareLinkError('bad text in link');
  let out = '';
  for (let i = 0; i < len; i++) out += String.fromCharCode(r.u8());
  return out;
}

/** The link version a run is written in: 2 for Arcade, 1 for everything else. */
export function linkVersionFor(run: SharedRun): number {
  return run.replay.config.mods ? ARCADE_LINK_VERSION : SHARE_LINK_VERSION;
}

/** Packs a run into bytes (uncompressed body). */
export function packRun(run: SharedRun): Uint8Array {
  const { replay, mode } = run;
  const mods = replay.config.mods;
  if (mode.kind === 'arcade' && !mods) throw new ShareLinkError('an Arcade run needs mods');
  if (mode.kind === 'daily' && mods) throw new ShareLinkError('the daily is Classic');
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
    writeText(w, mode.agentId);
  } else if (mode.kind === 'arcade') {
    if (!MIX_IN_LINK.test(mode.mix)) throw new ShareLinkError('bad mix id');
    w.u8(3);
    writeText(w, mode.mix);
  } else {
    w.u8(0);
  }
  if (mods) {
    w.u8(modsByte(mods));
    w.varint(mods.v);
  }
  const shift = mods ? 8 : 4;
  w.varint(replay.inputs.length);
  let last = 0;
  for (const [tick, code] of replay.inputs) {
    w.varint((tick - last) * shift + code);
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
export function unpackRun(bytes: Uint8Array, linkVersion: number = SHARE_LINK_VERSION): SharedRun {
  const arcade = linkVersion === ARCADE_LINK_VERSION;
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
    const agentId = readText(r, 64);
    if (!AGENT_ID_IN_LINK.test(agentId)) throw new ShareLinkError('bad agent in link');
    mode = { kind: 'ai', agentId };
  } else if (kind === 3 && arcade) {
    const mix = readText(r, 24);
    if (!MIX_IN_LINK.test(mix)) throw new ShareLinkError('bad mix in link');
    mode = { kind: 'arcade', mix };
  } else throw new ShareLinkError('unknown mode in link');
  let mods: Mods | undefined;
  if (arcade) {
    if (mode.kind === 'daily') throw new ShareLinkError('unknown mode in link');
    const byte = r.u8();
    mods = modsFrom(byte, r.varint());
  }
  const shift = arcade ? 8 : 4;
  const count = r.varint();
  // Arcade adds up to two dash changes per tick.
  if (count > (arcade ? 3 : 1) * (ticks + 1)) throw new ShareLinkError('too many inputs in link');
  const raw: [number, number][] = [];
  let tick = 0;
  for (let i = 0; i < count; i++) {
    const v = r.varint();
    const code = v % shift;
    tick += (v - code) / shift;
    if (!isInputCode(code, arcade)) throw new ShareLinkError('bad input in link');
    raw.push([tick, code]);
  }
  if (!r.done) throw new ShareLinkError('extra data in link');
  let inputs: ReplayInput[];
  try {
    inputs = checkInputs(raw, arcade);
  } catch {
    throw new ShareLinkError('bad input order in link');
  }
  const config: GameConfig = { width, height, preset, seed, ...(mods ? { mods } : {}) };
  try {
    validateConfig(config);
  } catch (e) {
    if (mods && e instanceof RangeError && /Arcade rules/.test(e.message)) {
      throw new ShareLinkError('link needs a different version of Snacks');
    }
    throw new ShareLinkError('bad board in link');
  }
  const v = arcade ? ARCADE_REPLAY_FORMAT_VERSION : REPLAY_FORMAT_VERSION;
  return {
    replay: { v, engine, config, inputs, ticks, score, status },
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
  out[0] = linkVersionFor(run);
  out[1] = flags;
  out.set(payload, 2);
  return toBase64Url(out);
}

/** Decodes the text after `#r=`. Throws ShareLinkError with a short reason. */
export async function decodeShareCode(code: string): Promise<SharedRun> {
  const bytes = fromBase64Url(code.trim());
  if (bytes.length < 3) throw new ShareLinkError('link is cut short');
  const version = bytes[0] as number;
  if (version !== SHARE_LINK_VERSION && version !== ARCADE_LINK_VERSION) {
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
  return unpackRun(body, version);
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
