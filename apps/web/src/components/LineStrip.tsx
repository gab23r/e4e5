import { t } from '../i18n';
import type { RepMove } from '@e4e5/core';
import { useEffect, useRef, type ReactNode } from 'react';
import { San } from './Nag';

/**
 * A line as a strip of moves sliding from right to left: the move on the board is in the middle,
 * highlighted; sliding the strip brings another move to the middle, and the board follows
 * (`onGoTo`). The options of the next move (`open`) are listed below the strip, to go to one
 * (`onPick`).
 */
export function LineStrip({
  line,
  ply,
  draftFrom,
  unseen,
  veiled,
  label,
  options,
  optionsRow,
  moveNumber,
  onGoTo,
  onPick,
  open,
  start,
  afterCurrent,
}: {
  line: RepMove[];
  /** Moves played on the board (0: the start of the line). */
  ply: number;
  /** The moves from this index are a new variation, not saved yet (orange). */
  draftFrom?: number;
  /** A move never seen: a small dot on it. */
  unseen?: (m: RepMove) => boolean;
  /** A move after the board to keep hidden (blurred): the line to find again (Apprendre, the eye closed). */
  veiled?: (i: number) => boolean;
  label: (m: RepMove, i: number) => string;
  /** The moves of the position before the move `open` (its options), in the repertoire's order. */
  options: RepMove[];
  /** The row of the options, when the page draws it (e.g. draggable, as in the editor). */
  optionsRow?: ReactNode;
  /** "3." or "3…" for the move `i` (before its options, as in the editor's row of next moves). */
  moveNumber: (i: number) => string;
  onGoTo: (ply: number) => void;
  /** An alternative to the move `i` chosen. */
  onPick: (i: number, move: RepMove) => void;
  /** The move whose options are shown under the strip (null: none). */
  open: number | null;
  /**
   * Label of the start position (before the first move). None: no word, only a narrow mark (still
   * where the strip slides back to the start).
   */
  start?: string;
  /** Right after the move on the board (e.g. a button to annotate it). */
  afterCurrent?: ReactNode;
}) {
  const shown = line;
  const scroller = useRef<HTMLDivElement>(null);
  const chips = useRef<(HTMLElement | null)[]>([]);
  /** Scrolled by the app (the board moved): the scroll events are not a slide. */
  const auto = useRef(0);
  const settle = useRef<ReturnType<typeof setTimeout>>(undefined);

  // The move on the board in the middle.
  useEffect(() => {
    const box = scroller.current;
    const chip = chips.current[ply];
    if (!box || !chip) return;
    const left = chip.offsetLeft - box.clientWidth / 2 + chip.offsetWidth / 2;
    if (Math.abs(box.scrollLeft - left) < 2) return;
    auto.current = Date.now();
    box.scrollTo({ left, behavior: 'smooth' });
  }, [ply, line, shown.length]);

  /** A slide: when it stops, the move in the middle goes on the board. */
  const onScroll = () => {
    clearTimeout(settle.current);
    settle.current = setTimeout(() => {
      if (Date.now() - auto.current < 600) return;
      const box = scroller.current;
      if (!box) return;
      const middle = box.scrollLeft + box.clientWidth / 2;
      let best = ply;
      let dist = Infinity;
      chips.current.forEach((c, k) => {
        if (!c || k > shown.length) return;
        const d = Math.abs(c.offsetLeft + c.offsetWidth / 2 - middle);
        if (d < dist) (dist = d), (best = k);
      });
      if (best !== ply) onGoTo(best);
    }, 140);
  };
  useEffect(() => () => clearTimeout(settle.current), []);

  return (
    // Its own slides: not the swipe of the panel around it (next / previous step).
    <div className="line-strip" onTouchStart={(e) => e.stopPropagation()} onTouchEnd={(e) => e.stopPropagation()}>
      <div className="line-strip-scroller" ref={scroller} onScroll={onScroll}>
        <button
          type="button"
          ref={(el) => void (chips.current[0] = el)}
          className={`line-chip start${start ? '' : ' bare'}${ply === 0 ? ' current' : ''}`}
          onClick={() => onGoTo(0)}
          aria-label={start ? undefined : t('Position de départ', 'Starting position')}
        >
          {start}
        </button>
        {shown.map((m, i) => {
          return (
            <span key={`${i}-${m.uci}`} className="line-chip-wrap" ref={(el) => void (chips.current[i + 1] = el)}>
              <button
                type="button"
                className={`line-chip${i + 1 === ply ? ' current' : ''}${i + 1 > ply ? ' ahead' : ''}${draftFrom !== undefined && i >= draftFrom ? ' line-draft' : ''}${unseen?.(m) ? ' unseen' : ''}${i + 1 > ply && veiled?.(i) ? ' veiled' : ''}`}
                onClick={() => onGoTo(i + 1)}
              >
                {label(m, i)}
              </button>
              {i + 1 === ply && afterCurrent}
            </span>
          );
        })}
      </div>
      {open !== null && options.length > 1 && optionsRow}
      {open !== null && options.length > 1 && !optionsRow && (
        // As the editor's next moves (components/MoveChips): "3…", then the moves, the main one outlined.
        <div className="move-chips line-alts" role="menu">
          <span className="move-num">{moveNumber(open)}</span>
          {options.map((m) => (
            <button
              key={m.uci}
              type="button"
              role="menuitem"
              className={`move-chip${m.isMain && options.length > 1 ? ' main' : ''}${m.paused ? ' paused' : ''}`}
              onClick={() => onPick(open, m)}
            >
              <San san={m.san} nags={m.nags} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
