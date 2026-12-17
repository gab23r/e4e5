/**
 * The homework of the day, for the training's screen and its tab: today's session (a fixed number
 * moves due by the spaced repetition and the new moves of the goal, by what each is worth);
 * and how prepared I am, with its trend.
 */
import type { Me } from './api';
import type { HomeworkView } from './training/ReviewMode';
import { usePreparationTrend } from './training/preparationTrend';
import { useSettings } from './settings';
import { sessionOf, useTrainingSummary } from './useTrainingSummary';

export function useHomework(me: Me | undefined): HomeworkView | undefined {
  const summary = useTrainingSummary(me);
  const { goal } = useSettings();
  const hw = summary.homework;
  const trend = usePreparationTrend(goal, hw?.preparation);
  if (!hw || !summary.data) return undefined;
  // Today: what FSRS has due (the new moves come in the same flow, by what each is worth).
  const session = sessionOf(hw.answeredToday, summary.data.filter((r) => r.active).reduce((n, r) => n + r.due, 0));
  return { session, preparation: hw.preparation, inAWeek: hw.inAWeek, trend, goal: hw.goal, pace: hw.pace };
}
