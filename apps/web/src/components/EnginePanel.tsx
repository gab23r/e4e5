import { formatScore, type Color, type EngineLine } from '@mansuba/core';
import { useRef } from 'react';
import { t } from '../i18n';

/**
 * Share of the bar for White (0-1) for an evaluation from White's side: Lichess's curve
 * (winning chances from centipawns); a mate fills it.
 */
function whiteShare(score: EngineLine['score']): number {
  if ('mate' in score) return score.mate > 0 ? 1 : 0;
  return 1 / (1 + Math.exp(-0.00368208 * score.cp));
}

/**
 * Evaluation bar left of the board (engine on): White's part from White's side of the board
 * (bottom when the board is seen from White), the score written at the end of the side ahead.
 * Neutral until the engine has a line; `off`: an empty slot keeping the board's size.
 */
/**
 * The evaluation written in the bar (16 px wide): short, as on Lichess. One decimal under 10
 * ("0.2", "3.5"), none above ("12"), "M3" for a mate; no sign (the side of the label says who).
 */
function barLabel(score: EngineLine['score']): string {
  if ('mate' in score) return `M${Math.abs(score.mate)}`;
  const v = Math.abs(score.cp) / 100;
  return v >= 9.95 ? String(Math.round(v)) : v.toFixed(1);
}

export function EvalBar({ line: fresh, orientation, off = false }: { line: EngineLine | undefined; orientation: Color; off?: boolean }) {
  // A new position, Stockfish not answered yet: the bar stays where it was (no drop to the middle
  // and back); neutral only before the first evaluation (or after the engine was off).
  const kept = useRef<EngineLine | undefined>(undefined);
  if (off) kept.current = undefined;
  else if (fresh) kept.current = fresh;
  const line = kept.current;
  // Engine off: an empty slot of the same width, so that the board keeps its size.
  if (off) return <div className="eval-bar off" aria-hidden="true" />;
  const share = line ? whiteShare(line.score) : 0.5;
  const whiteAhead = share >= 0.5;
  const label = line ? barLabel(line.score) : '';
  // White at the bottom when the board is seen from White, at the top otherwise.
  const whiteAtBottom = orientation === 'white';
  return (
    <div className="eval-bar" role="img" aria-label={line ? t(`Évaluation ${formatScore(line.score)}`, `Evaluation ${formatScore(line.score)}`) : t('Évaluation en cours', 'Evaluating')}>
      <div className={`eval-white ${whiteAtBottom ? 'bottom' : 'top'}`} style={{ height: `${share * 100}%` }} />
      <div className="eval-mid" />
      {label && (
        <span className={`eval-label ${whiteAhead === whiteAtBottom ? 'bottom' : 'top'} ${whiteAhead ? 'on-white' : 'on-black'}`}>
          {label}
        </span>
      )}
    </div>
  );
}
