import type { GameConfig } from '../engine';
import { hashString } from '../rng';

/**
 * The first day of the daily challenge: Daily #1. This is the UTC day that was
 * live when 1.0.0 was released (early on Dec 24 in Jakarta). Never change it
 * after release: day numbers in share lines would shift.
 */
export const LAUNCH_DAY = '2026-12-23';

export const DAILY_WIDTH = 20;
export const DAILY_HEIGHT = 20;

const DAY_MS = 86_400_000;

/** The UTC date as YYYY-MM-DD. Midnight UTC starts a new day for everyone. */
export function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function dailySeed(key: string): number {
  return hashString(`snacks-daily-v1-${key}`);
}

function utcMidnight(key: string): number {
  return Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10)));
}

/** Days since launch, counting the launch day as 1. */
export function dayNumber(key: string): number {
  return Math.round((utcMidnight(key) - utcMidnight(LAUNCH_DAY)) / DAY_MS) + 1;
}

/** Milliseconds until the next daily starts. */
export function msUntilNextDay(now: Date): number {
  const next = utcMidnight(dayKey(now)) + DAY_MS;
  return next - now.getTime();
}

export function dailyConfig(key: string): GameConfig {
  return { width: DAILY_WIDTH, height: DAILY_HEIGHT, preset: 'normal', seed: dailySeed(key) };
}

export interface DailyInfo {
  readonly key: string;
  readonly number: number;
  readonly config: GameConfig;
}

export function dailyFor(now: Date): DailyInfo {
  const key = dayKey(now);
  return { key, number: dayNumber(key), config: dailyConfig(key) };
}

export function shareText(number: number, score: number, url?: string): string {
  const line = `Snacks Daily #${number} · ${score}`;
  return url ? `${line}\n${url}` : line;
}
