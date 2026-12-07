import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { useGameSync } from './components/GameSync';
import { useSettings } from './settings';

/**
 * The games compared with the repertoires (period and speeds of the settings). Without `names`
 * (the badge of the Mes parties tab, which only counts the errors), the opening names are left
 * out: their table (~400 Ko, built move by move) is then not loaded at start-up.
 */
export function useGamesReport({ names = true }: { names?: boolean } = {}) {
  const { gamesDays, gamesSpeeds } = useSettings();
  const { state, running } = useGameSync();
  // The games stored: a sync that brought new ones gives a new report (not the cached one).
  const stored = Object.values(state?.counts ?? {}).reduce((a, b) => a + b, 0);
  return useQuery({
    queryKey: ['games-report', gamesDays, gamesSpeeds, running, stored, names],
    queryFn: () => api.gamesReport(gamesDays, gamesSpeeds, names),
    enabled: !running,
    staleTime: 60_000,
  });
}
