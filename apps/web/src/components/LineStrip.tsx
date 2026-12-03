import type { RepMove } from '@e4e5/core';
import { useEffect, useRef } from 'react';
import { t } from '../i18n';
import { Icon } from '../ui';
import { San } from './Nag';

/**
 * A line as a strip of moves sliding from right to left: the move on the board is in the middle,
 * highlighted; sliding the strip brings another move to the middle, and the board follows
 * (`onGoTo`). A move with alternatives has a chevron just before it (›, ⌄ open): a tap opens
 * them (`onOpen`: the move is taken back on the board, its options shown there by arrows) and lists
 * them below the strip, to go to one (`onPick`). `hideAfter`: the moves after this ply are not
 * shown (a quiz).
 */
export function LineStrip({
  line,
  ply,
  label,
  alternatives,
  moveNumber,
  onGoTo,
  onPick,
  open,
  onOpen,
  start,
  hideAfter,
}: {
  line: RepMove[];
  /** Moves played on the board (0: the start of the line). */
  ply: number;
  label: (m: RepMove, i: number) => string;
  /** The other moves of the position before the move `i`. */
  alternatives: (i: number) => RepMove[];
  /** "3." or "3…" for the move `i` (before its options, as in the editor's row of next moves). */
  moveNumber: (i: number) => string;
  onGoTo: (ply: number) => void;
  /** An alternative to the move `i` chosen. */
  onPick: (i: number, move: RepMove) => void;
  /** The move whose options are open (null: none), and the chevron tapped. */
  open: number | null;
  onOpen: (i: number | null) => void;
  /** Label of the start position (before the first move). */
  start: string;
  hideAfter?: number;
}) {
  const shown = hideAfter === undefined ? line : line.slice(0, hideAfter);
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

  const alts = open === null ? [] : alternatives(open);
  // The options in the repertoire's order (the main move first), as the editor shows them.
  const options = open === null ? [] : [line[open]!, ...alts].sort((a, b) => Number(!!b.isMain) - Number(!!a.isMain));
  return (
    // Its own slides: not the swipe of the panel around it (next / previous step).
    <div className="line-strip" onTouchStart={(e) => e.stopPropagation()} onTouchEnd={(e) => e.stopPropagation()}>
      <div className="line-strip-scroller" ref={scroller} onScroll={onScroll}>
        <button
          type="button"
          ref={(el) => void (chips.current[0] = el)}
          className={`line-chip start${ply === 0 ? ' current' : ''}`}
          onClick={() => onGoTo(0)}
        >
          {start}
        </button>
        {shown.map((m, i) => {
          const others = alternatives(i).length;
          return (
            <span key={`${i}-${m.uci}`} className="line-chip-wrap" ref={(el) => void (chips.current[i + 1] = el)}>
              {/* Just before the move: › (its alternatives), ⌄ when open. */}
              {others > 0 && (
                <button
                  type="button"
                  className={`line-alt${open === i ? ' open' : ''}`}
                  onClick={() => onOpen(open === i ? null : i)}
                  title={t(`${others} autre${others > 1 ? 's' : ''} coup${others > 1 ? 's' : ''} ici`, `${others} other move${others > 1 ? 's' : ''} here`)}
                  aria-label={t('Voir les alternatives', 'See the alternatives')}
                  aria-expanded={open === i}
                >
                  <Icon name={open === i ? 'chevronDown' : 'chevron'} size={14} />
                </button>
              )}
              <button
                type="button"
                className={`line-chip${i + 1 === ply ? ' current' : ''}${i + 1 > ply ? ' ahead' : ''}${open === i ? ' opened' : ''}${others > 0 ? ' has-alt' : ''}`}
                onClick={() => onGoTo(i + 1)}
              >
                {label(m, i)}
              </button>
            </span>
          );
        })}
      </div>
      {open !== null && alts.length > 0 && (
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
