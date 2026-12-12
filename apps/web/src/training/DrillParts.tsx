/**
 * What sits under the board in both training modes ("Réviser" and "Se tester"), so that they
 * look and work the same: the line of the quiz, the end-of-line badge; the review's buttons.
 */
import type { Color, RepMove } from '@mansuba/core';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { useLayoutEffect, useRef } from 'react';
import { San } from '../components/Nag';
import { t } from '../i18n';
import { Icon } from '../ui';

/** How a line of the session ended: right, wrong (a move missed or shown), new (learnt), passed. */
export type TrailResult = 'right' | 'wrong' | 'new' | 'passed';
export interface TrailDot {
  id: number;
  result: TrailResult;
}
/**
 * The quiz's line (`moves`, the first one at ply `firstPly`), annotations in colour, on one line:
 * kept scrolled to its end, its beginning fading out when too long. `onPick` (the review): a move
 * tapped shows the position after it (`viewed`: its index, outlined; the last one: back to the
 * live position).
 */
export function QuizLine({
  moves,
  firstPly,
  onPick,
  viewed,
  isNew,
}: {
  moves: RepMove[];
  firstPly: number;
  onPick?: (k: number) => void;
  viewed?: number | null;
  /** A move never read in Apprendre (the line past the moves known): a dot in its corner. */
  isNew?: (m: RepMove) => boolean;
}) {
  const el = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const e = el.current;
    if (!e) return;
    if (viewed === null || viewed === undefined) e.scrollLeft = e.scrollWidth;
    e.classList.toggle('cut', e.scrollWidth > e.clientWidth);
  });
  return (
    <div ref={el} className={`quiz-line${onPick ? ' pickable' : ''}`} aria-label={t('Ligne du quiz', 'Quiz line')}>
      <span>
        {moves.map((m, k) => {
          const ply = firstPly + k;
          const num = ply % 2 === 0 ? `${ply / 2 + 1}. ` : k === 0 ? `${(ply + 1) / 2}… ` : '';
          const content = (
            <>
              {num && <span className="muted">{num}</span>}
              <San san={m.san} nags={m.nags} />
            </>
          );
          return onPick ? (
            <button
              key={ply}
              type="button"
              className={`quiz-move${viewed === k ? ' viewed' : ''}${isNew?.(m) ? ' new' : ''}`}
              onClick={() => onPick(k)}
              title={isNew?.(m) ? t('Coup nouveau (jamais lu) — voir la position après lui', 'New move (never read): see the position after it') : t('Voir la position après ce coup', 'See the position after this move')}
            >
              {content}
            </button>
          ) : (
            <span key={ply} className={`quiz-move${isNew?.(m) ? ' new' : ''}`}>
              {content}
            </span>
          );
        })}
      </span>
    </div>
  );
}

/** End of a line, before the next one: the board glows, a frosted pill with a check. */
export function LineDone({ text }: { text: string }) {
  return (
    <div className="line-done" role="status">
      <svg viewBox="0 0 52 52" aria-hidden="true">
        <circle cx="26" cy="26" r="23" />
        <path d="M15 27l7 7 15-16" />
      </svg>
      <span>{text}</span>
    </div>
  );
}

/**
 * The review's buttons at the bottom: the problem before (replayed, not counted), one button for
 * the piece to move (Indice) then the solution, and the next problem (asked: passed; at the end
 * of a line: the next one now, highlighted).
 */
export function DrillActions({
  hinted,
  disabled,
  solutionTitle,
  onHint,
  onPrev,
  canPrev,
  onNext,
  next,
}: {
  /** The piece is shown (or the answer): the button gives the solution. */
  hinted: boolean;
  disabled: boolean;
  solutionTitle: string;
  onHint: () => void;
  onPrev: () => void;
  canPrev: boolean;
  onNext: () => void;
  /** What › does: pass the problem asked, go on (the line over, or a line replayed), or one more new line (the day's number reached). */
  next: 'skip' | 'go' | 'more';
}) {
  return (
    <div className="play-actions">
      <button type="button" onClick={onPrev} disabled={!canPrev} title={t('Problème précédent (rejoué, pas compté)', 'Previous problem (replayed, not counted)')}>
        <Icon name="back" size={24} />
        {t('Précédent', 'Previous')}
      </button>
      <button type="button" onClick={onHint} disabled={disabled} title={hinted ? solutionTitle : t('Montrer la pièce à jouer', 'Show the piece to move')}>
        <Icon name={hinted ? 'flag' : 'bulb'} size={24} />
        {hinted ? t('Solution', 'Solution') : t('Indice', 'Hint')}
      </button>
      <button
        type="button"
        className={next === 'go' ? 'go' : ''}
        onClick={onNext}
        title={next === 'skip' ? t('Passer ce problème (reposé plus tard)', 'Skip this problem (asked again later)') : next === 'more' ? t('Apprendre une ligne de plus', 'Learn one more line') : t('Problème suivant', 'Next problem')}
      >
        <Icon name="chevron" size={24} />
        {next === 'skip' ? t('Passer', 'Skip') : next === 'more' ? t('Continuer', 'Continue') : t('Suivant', 'Next')}
      </button>
    </div>
  );
}

/**
 * My moves in a position in all my repertoires of `color` (not only the one trained): a move of
 * another repertoire played in training is right too (an alternative), not a mistake. Fetched
 * with the question (same data as the Explorer's "in your repertoires").
 */
export function useMyMovesHere(fen: string | undefined, color: Color) {
  const q = useQuery({ queryKey: ['explorer-reps', fen], queryFn: () => api.chapterMovesAt(fen!), enabled: !!fen, staleTime: 60_000 });
  return (uci: string) => q.data?.find((r) => r.uci === uci && r.color === color && !r.paused);
}
