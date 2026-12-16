/**
 * The homework of the day, for the training's screen and its tab: today's session (a fixed number
 * of moves, Paramètres › Séance du jour) rather than everything there is to do, which only grows;
 * and how prepared I am, with its trend.
 */
import type { Me } from './api';
import type { HomeworkView } from './training/ReviewMode';
import { usePreparationTrend } from './training/preparationTrend';
import { useSettings } from './settings';
import { sessionOf, trainingToDo, useTrainingSummary } from './useTrainingSummary';

export function useHomework(me: Me | undefined): HomeworkView | undefined {
  const summary = useTrainingSummary(me);
  const { sessionSize } = useSettings();
  const hw = summary.homework;
  const trend = usePreparationTrend(hw?.preparation);
  if (!hw || !summary.data) return undefined;
  const session = sessionOf(sessionSize, hw.answeredToday, trainingToDo(summary.data.filter((r) => r.active)));
  return { session, preparation: hw.preparation, inAWeek: hw.inAWeek, trend };
}
