import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { api, type Me } from './api';
import { explorerParams, useSettings } from './settings';

/**
 * Gap finder report (both colours) for the user's statistics settings: depth per repertoire and
 * holes, on the stored statistics (nothing is fetched).
 */
/**
 * How deep the gap finder explores (a floor, not the threshold): each repertoire's missing moves
 * then go as far as its own coverage says (data gapsAnalysis: the most frequent ones making 90 %
 * of the games leaving its preparation).
 */
export const GAP_CUTOFF = 0.0005;

export function useGaps(me: Me | undefined, enabled = true) {
  const { speed, range } = useSettings();
  const gapCutoff = GAP_CUTOFF;
  const ex = me ? explorerParams(me, speed, range) : { speeds: [], ratings: [] };
  return useQuery({
    queryKey: ['gaps', ex.speeds, ex.ratings, gapCutoff],
    queryFn: () => api.gaps(ex.speeds, ex.ratings, gapCutoff),
    enabled: enabled && !!me,
    staleTime: 60_000,
  });
}

type Reach = Record<string, number> | undefined;
export interface GapReach {
  /** Probability of reaching each position of the repertoires of a colour (gap report). */
  reach: { white: Reach; black: Reach } | undefined;
  /** What I lose in each position of mine if I have forgotten my move (gap report, core errorCost). */
  cost: { white: Reach; black: Reach } | undefined;
  isLoading: boolean;
}

/**
 * The reach probabilities of the gap report, for the heavy computations (training summary, lines
 * shortened by depth, order of the new lines): a stable object while they are unchanged.
 */
export function useGapReach(me: Me | undefined): GapReach {
  const gaps = useGaps(me);
  const white = gaps.data?.white?.reach;
  const black = gaps.data?.black?.reach;
  const reach = useMemo(() => (gaps.data ? { white, black } : undefined), [gaps.data ? 1 : 0, white, black]);
  const costWhite = gaps.data?.white?.cost;
  const costBlack = gaps.data?.black?.cost;
  const cost = useMemo(() => (gaps.data ? { white: costWhite, black: costBlack } : undefined), [gaps.data ? 1 : 0, costWhite, costBlack]);
  return { reach, cost, isLoading: gaps.isLoading };
}
