/**
 * New lines started today in Réviser › Apprendre, kept on this device: the blue badges (the button,
 * the Train tab) count down from the daily number (Paramètres › Nouvelles lignes par jour).
 */
import { useEffect, useState } from 'react';
import { dayStart } from '../settings';

const KEY = 'learntToday';
const EVENT = 'e4e5-learnt-today';

/** New lines started today. */
export function learntTodayCount(): number {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { day: number; n: number } | null;
    return v && v.day === dayStart(new Date()) ? v.n : 0;
  } catch {
    return 0;
  }
}

/** One more new line started today (the badges follow at once). */
export function countLearntToday(): number {
  const n = learntTodayCount() + 1;
  localStorage.setItem(KEY, JSON.stringify({ day: dayStart(new Date()), n }));
  window.dispatchEvent(new Event(EVENT));
  return n;
}

/** New lines started today, kept up to date. */
export function useLearntToday(): number {
  const [n, setN] = useState(learntTodayCount);
  useEffect(() => {
    const on = () => setN(learntTodayCount());
    window.addEventListener(EVENT, on);
    // A new day while the app stays open: read again when it comes back to the front.
    document.addEventListener('visibilitychange', on);
    return () => {
      window.removeEventListener(EVENT, on);
      document.removeEventListener('visibilitychange', on);
    };
  }, []);
  return n;
}
