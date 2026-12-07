/**
 * The two tools of the board, each its own button: Stockfish (the evaluation bar and its best
 * move's arrow) and the statistics (the moves of Lichess players at my level, ExplorerPanel).
 */
import { useState } from 'react';
import { t } from '../i18n';
import { Icon } from '../ui';

/** On/off of a tool, kept for the browser session only. */
function useSessionToggle(key: string) {
  const [on, setOn] = useState(() => sessionStorage.getItem(key) === 'on');
  const toggle = (next: boolean) => {
    sessionStorage.setItem(key, next ? 'on' : 'off');
    setOn(next);
  };
  return [on, toggle] as const;
}

/** The statistics: the search at my level costs many Lichess requests, so it never starts by itself on a new visit. */
export const useStatsToggle = () => useSessionToggle('analysis');
/** Stockfish (on the device): the evaluation bar and the arrow of its best move. */
export const useEngineToggle = () => useSessionToggle('engine');

function ToolToggle({ enabled, onToggle, icon, on, off, label }: { enabled: boolean; onToggle: (on: boolean) => void; icon: 'engine' | 'level'; on: string; off: string; label: string }) {
  return (
    <button className={`analysis-toggle ${enabled ? 'on' : ''}`} onClick={() => onToggle(!enabled)} title={enabled ? on : off} aria-label={label} aria-pressed={enabled}>
      <Icon name={icon} />
    </button>
  );
}

/** Stockfish's button, next to the board navigation. */
export function EngineToggle({ enabled, onToggle }: { enabled: boolean; onToggle: (on: boolean) => void }) {
  return (
    <ToolToggle
      enabled={enabled}
      onToggle={onToggle}
      icon="engine"
      on={t('Arrêter Stockfish (e)', 'Stop Stockfish (e)')}
      off={t('Stockfish : barre d’évaluation et flèche du meilleur coup (e)', 'Stockfish: evaluation bar and best-move arrow (e)')}
      label={t('Stockfish', 'Stockfish')}
    />
  );
}

/** The statistics' button, next to the board navigation. */
export function StatsToggle({ enabled, onToggle }: { enabled: boolean; onToggle: (on: boolean) => void }) {
  return (
    <ToolToggle
      enabled={enabled}
      onToggle={onToggle}
      icon="level"
      on={t('Masquer les statistiques (s)', 'Hide the statistics (s)')}
      off={t('Statistiques : coups des joueurs Lichess à votre niveau (s)', 'Statistics: moves of Lichess players at your level (s)')}
      label={t('Statistiques Lichess', 'Lichess statistics')}
    />
  );
}
