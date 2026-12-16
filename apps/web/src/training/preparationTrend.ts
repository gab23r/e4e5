/**
 * The preparation score day after day (one value per day, kept on the device), for its trend:
 * how much it moved since about a week ago. Without an older day yet: no trend.
 */
import { useEffect } from 'react';
import { dayStart } from '../settings';

// (v3: the lines got through when the opponent follows the repertoire; earlier measures not comparable.)
const KEY = 'preparationLines';
const DAY = 86_400_000;
/** Days kept. */
const KEEP = 60;

type History = Record<string, number>;

function read(): History {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? '{}') as History) ?? {};
  } catch {
    return {};
  }
}

/** Today's value recorded; the days older than KEEP dropped. */
export function record(value: number, now = Date.now()): void {
  const today = dayStart(new Date(now));
  const h = read();
  h[String(today)] = value;
  for (const d of Object.keys(h)) if (Number(d) < today - KEEP * DAY) delete h[d];
  localStorage.setItem(KEY, JSON.stringify(h));
}

/**
 * How much the score moved (now − then) since the oldest day of the last 7 (yesterday at the
 * latest), and that day; null without one.
 */
export function trendOf(value: number, now = Date.now()): { delta: number; since: number } | null {
  const today = dayStart(new Date(now));
  const h = read();
  const days = Object.keys(h)
    .map(Number)
    .filter((d) => d < today && d >= today - 7 * DAY - DAY / 2)
    .sort((a, b) => a - b);
  const since = days[0];
  return since === undefined ? null : { delta: value - h[String(since)]!, since };
}

/** Records today's score while it is shown, and gives its trend. */
export function usePreparationTrend(value: number | null | undefined): { delta: number; since: number } | null {
  useEffect(() => {
    if (value !== null && value !== undefined) record(value);
  }, [value]);
  return value === null || value === undefined ? null : trendOf(value);
}
