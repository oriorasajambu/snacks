import type { PresetId } from '../engine';
import { decodeReplay, encodeReplay } from '../replay';
import type { Replay } from '../replay';
import { dayNumber } from '../daily/daily';

export const STORAGE_KEY = 'snacks:v1';
export const SCHEMA_VERSION = 1;
/** Daily results older than this many days are trimmed. */
export const DAILY_KEEP_DAYS = 30;

export type ControlStyle = 'swipe' | 'dpad' | 'both';

export interface Settings {
  muted: boolean;
  /** null follows the device's reduced-motion preference. */
  reducedMotion: boolean | null;
  controls: ControlStyle;
  dpadSide: 'left' | 'right';
  /** Arcade's dash button. It moves to the other side when the D-pad is on this one. */
  dashSide: 'left' | 'right';
  theme: string;
  lastPreset: PresetId;
}

export interface BestEntry {
  score: number;
  /** ISO time of the run. */
  at: string;
  /** Encoded replay of the best run. */
  replay?: string;
}

export interface DailyEntry {
  dayKey: string;
  first: number;
  best: number;
  attempts: number;
  replay?: string;
}

export interface SaveData {
  schema: number;
  settings: Settings;
  /** Keyed by `${preset}:${width}x${height}`, or `arcade:${mix}:${preset}:${width}x${height}`. */
  best: Record<string, BestEntry>;
  /** Keyed by day number. */
  daily: Record<string, DailyEntry>;
  /** The last check for AI runs saved as bests (see src/ai/audit.ts); 0 = never. */
  aiAudit: number;
}

export function defaultSettings(): Settings {
  return {
    muted: false,
    reducedMotion: null,
    controls: 'swipe',
    dpadSide: 'right',
    dashSide: 'right',
    theme: 'classic',
    lastPreset: 'normal',
  };
}

export function emptySave(): SaveData {
  return { schema: SCHEMA_VERSION, settings: defaultSettings(), best: {}, daily: {}, aiAudit: 0 };
}

export function bestKey(preset: PresetId, width: number, height: number): string {
  return `${preset}:${width}x${height}`;
}

/** Arcade bests are kept per named mix and speed. */
export function arcadeBestKey(
  mix: string,
  preset: PresetId,
  width: number,
  height: number,
): string {
  return `arcade:${mix}:${preset}:${width}x${height}`;
}

/** Each entry upgrades data from schema N to N+1. */
const MIGRATIONS: Record<number, (data: Record<string, unknown>) => Record<string, unknown>> = {};

/** Brings any stored data up to the current schema, repairing what it can. */
export function migrate(raw: unknown): SaveData {
  if (typeof raw !== 'object' || raw === null) return emptySave();
  let data = raw as Record<string, unknown>;
  let v = typeof data.schema === 'number' ? data.schema : 1;
  while (v < SCHEMA_VERSION) {
    const up = MIGRATIONS[v];
    if (!up) return emptySave();
    data = up(data);
    v++;
  }
  if (v > SCHEMA_VERSION) return emptySave();
  const base = emptySave();
  const s = (data.settings ?? {}) as Partial<Settings>;
  const settings: Settings = {
    muted: typeof s.muted === 'boolean' ? s.muted : base.settings.muted,
    reducedMotion: typeof s.reducedMotion === 'boolean' ? s.reducedMotion : null,
    controls: s.controls === 'dpad' || s.controls === 'both' ? s.controls : 'swipe',
    dpadSide: s.dpadSide === 'left' ? 'left' : 'right',
    dashSide: s.dashSide === 'left' ? 'left' : 'right',
    theme: typeof s.theme === 'string' ? s.theme : 'classic',
    lastPreset:
      s.lastPreset === 'chill' || s.lastPreset === 'frenzy' || s.lastPreset === 'normal'
        ? s.lastPreset
        : 'normal',
  };
  const best: Record<string, BestEntry> = {};
  for (const [k, e] of Object.entries((data.best ?? {}) as Record<string, BestEntry>)) {
    if (e && typeof e.score === 'number') best[k] = e;
  }
  const daily: Record<string, DailyEntry> = {};
  for (const [k, e] of Object.entries((data.daily ?? {}) as Record<string, DailyEntry>)) {
    if (!e || typeof e.best !== 'number') continue;
    // Key by the day number worked out from the date, so results saved before
    // the launch day was set still land on the right daily.
    const key = /^\d{4}-\d{2}-\d{2}$/.test(e.dayKey ?? '') ? String(dayNumber(e.dayKey)) : k;
    const prev = daily[key];
    if (!prev || e.best > prev.best) daily[key] = e;
  }
  const aiAudit = typeof data.aiAudit === 'number' ? data.aiAudit : 0;
  return { schema: SCHEMA_VERSION, settings, best, daily, aiAudit };
}

/** The bits of Storage we use, so tests can pass a fake. */
export interface KeyValue {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * Local save data. Every read and write is guarded, so private browsing or a
 * full quota never breaks the game: it just keeps playing from memory.
 */
export class Store {
  private data: SaveData;

  constructor(private readonly kv: KeyValue | null) {
    this.data = this.load();
  }

  static browser(): Store {
    let kv: KeyValue | null = null;
    try {
      kv = window.localStorage;
      kv.getItem(STORAGE_KEY);
    } catch {
      kv = null;
    }
    return new Store(kv);
  }

  private load(): SaveData {
    try {
      const text = this.kv?.getItem(STORAGE_KEY);
      return text ? migrate(JSON.parse(text)) : emptySave();
    } catch {
      return emptySave();
    }
  }

  private save(): void {
    try {
      this.kv?.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch {
      // Quota full: drop stored replays (the biggest part) and try once more.
      try {
        for (const e of Object.values(this.data.daily)) delete e.replay;
        this.kv?.setItem(STORAGE_KEY, JSON.stringify(this.data));
      } catch {
        /* keep going in memory */
      }
    }
  }

  get settings(): Readonly<Settings> {
    return this.data.settings;
  }

  updateSettings(patch: Partial<Settings>): void {
    this.data.settings = { ...this.data.settings, ...patch };
    this.save();
  }

  best(preset: PresetId, width: number, height: number): number {
    return this.data.best[bestKey(preset, width, height)]?.score ?? 0;
  }

  bestReplay(preset: PresetId, width: number, height: number): Replay | null {
    return parse(this.data.best[bestKey(preset, width, height)]?.replay);
  }

  arcadeBest(mix: string, preset: PresetId, width = 20, height = 20): number {
    return this.data.best[arcadeBestKey(mix, preset, width, height)]?.score ?? 0;
  }

  arcadeBestReplay(mix: string, preset: PresetId, width = 20, height = 20): Replay | null {
    return parse(this.data.best[arcadeBestKey(mix, preset, width, height)]?.replay);
  }

  /** Records an Arcade run of a named mix. Returns true when it is a new best. */
  recordArcadeRun(mix: string, replay: Replay, now: Date): boolean {
    if (!replay.config.mods) return false;
    const { preset, width, height } = replay.config;
    return this.recordBest(arcadeBestKey(mix, preset, width, height), replay, now);
  }

  /** Records a classic run. Returns true when it is a new best. */
  recordRun(replay: Replay, now: Date): boolean {
    // An Arcade run is never a Classic best.
    if (replay.config.mods) return false;
    const { preset, width, height } = replay.config;
    return this.recordBest(bestKey(preset, width, height), replay, now);
  }

  private recordBest(key: string, replay: Replay, now: Date): boolean {
    const prev = this.data.best[key];
    if (replay.score <= 0 || (prev && replay.score <= prev.score)) return false;
    this.data.best[key] = {
      score: replay.score,
      at: now.toISOString(),
      replay: encodeReplay(replay),
    };
    this.save();
    return true;
  }

  daily(dayNumber: number): DailyEntry | null {
    return this.data.daily[String(dayNumber)] ?? null;
  }

  /** Records a daily attempt. Returns true when it beats the day's best so far. */
  recordDaily(dayNumber: number, dayKey: string, replay: Replay): boolean {
    const k = String(dayNumber);
    const prev = this.data.daily[k];
    let newBest = false;
    if (!prev) {
      this.data.daily[k] = {
        dayKey,
        first: replay.score,
        best: replay.score,
        attempts: 1,
        replay: encodeReplay(replay),
      };
      newBest = replay.score > 0;
    } else {
      prev.attempts += 1;
      if (replay.score > prev.best) {
        prev.best = replay.score;
        prev.replay = encodeReplay(replay);
        newBest = true;
      }
    }
    this.trimDaily(dayNumber);
    this.save();
    return newBest;
  }

  dailyReplay(dayNumber: number): Replay | null {
    return parse(this.data.daily[String(dayNumber)]?.replay);
  }

  /** Daily entries, newest first. */
  dailyHistory(): { dayNumber: number; entry: DailyEntry }[] {
    return Object.entries(this.data.daily)
      .map(([k, entry]) => ({ dayNumber: Number(k), entry }))
      .sort((a, b) => b.dayNumber - a.dayNumber);
  }

  private trimDaily(today: number): void {
    for (const k of Object.keys(this.data.daily)) {
      if (Number(k) <= today - DAILY_KEEP_DAYS) delete this.data.daily[k];
    }
  }

  get aiAudit(): number {
    return this.data.aiAudit;
  }

  /**
   * Saved runs that have a replay, for the AI check. Ids are `best:<key>` and
   * `daily:<day number>`.
   */
  auditItems(): { id: string; replay: Replay }[] {
    const items: { id: string; replay: Replay }[] = [];
    for (const [k, e] of Object.entries(this.data.best)) {
      const replay = parse(e.replay);
      if (replay) items.push({ id: `best:${k}`, replay });
    }
    for (const [k, e] of Object.entries(this.data.daily)) {
      const replay = parse(e.replay);
      if (replay) items.push({ id: `daily:${k}`, replay });
    }
    return items;
  }

  /**
   * Removes saved runs an AI played (ids from `auditItems`) and records that
   * the check at `version` is done. A best goes entirely; the player's run it
   * replaced is not known. A daily keeps the player's first try as its best,
   * or goes if the AI run was its only attempt. Returns how many were removed.
   */
  removeAiRuns(ids: readonly string[], version: number): number {
    let removed = 0;
    for (const id of ids) {
      const [kind, key] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)];
      if (kind === 'best' && this.data.best[key]) {
        delete this.data.best[key];
        removed++;
      } else if (kind === 'daily' && this.data.daily[key]) {
        const e = this.data.daily[key];
        if (e.attempts <= 1) delete this.data.daily[key];
        else {
          e.attempts -= 1;
          e.best = e.first;
          delete e.replay;
        }
        removed++;
      }
    }
    this.data.aiAudit = version;
    this.save();
    return removed;
  }

  /** For tests and the settings screen. */
  snapshot(): SaveData {
    return JSON.parse(JSON.stringify(this.data)) as SaveData;
  }
}

function parse(text: string | undefined): Replay | null {
  if (!text) return null;
  try {
    return decodeReplay(text);
  } catch {
    return null;
  }
}
