import { formatScore, scoredResults, totalGames, type Color, type EngineLine, type ExplorerResponse, type PlayedMove } from '@mansuba/core';
import { San } from './Nag';
import { WdlBar } from './WdlBar';
import { Fragment, useEffect, useState } from 'react';
import type { BestMovesResponse } from '../api';
import { fmt, t } from '../i18n';
import { Icon, plural } from '../ui';

const pct = (x: number) => t(`${Math.round(100 * x)} %`, `${Math.round(100 * x)}%`);
const share = (n: number, total: number) => (total ? (100 * n) / total : 0);
/** Games, compact: 950, 12,3 k, 125 k / 950, 12.3k, 125k. */
/** Rows shown before "N autres coups". */
/** A move played in fewer of the position's games is not listed: the opponent's, mine (see listedMoves). */
export const MIN_SHARE_THEIRS = 0.03;
export const MIN_SHARE_MINE = 0.05;
/** My moves listed whatever their share: the best ones on their own score (played in this many games at least). */
const TOP_DIRECT = 3;
const TOP_DIRECT_MIN_GAMES = 30;
/**
 * The moves of the table, all scored the same way (the search at my level gets this list). The
 * opponent's: played in 3% of the games at least; mine: 5%, and the 3 best on their own score
 * (wins + draws / 2, no line followed; played in 30 games at least). Either way, also a move of
 * the repertoire. Lichess only: Stockfish never changes the list (the search at my level would
 * wait for it, and start again when its best move changes).
 */
export function listedMoves(data: ExplorerResponse | undefined, fen: string, color: Color, inRep: (uci: string) => boolean): string[] {
  if (!data) return [];
  const total = totalGames(data);
  const mine = (fen.split(' ')[1] === 'b' ? 'black' : 'white') === color;
  const min = mine ? MIN_SHARE_MINE : MIN_SHARE_THEIRS;
  // Scored on the position the move reaches, every move order counted (core scoredResults).
  const direct = (move: ExplorerResponse['moves'][number]) => {
    const m = scoredResults(move);
    return ((color === 'white' ? m.white : m.black) + m.draws / 2) / Math.max(1, totalGames(m));
  };
  const topDirect = new Set(
    mine
      ? data.moves
          .filter((m) => totalGames(m) >= TOP_DIRECT_MIN_GAMES)
          .sort((a, b) => direct(b) - direct(a))
          .slice(0, TOP_DIRECT)
          .map((m) => m.uci)
      : [],
  );
  return data.moves
    .filter((m) => (total > 0 && totalGames(m) / total >= min) || topDirect.has(m.uci) || inRep(m.uci))
    .map((m) => m.uci);
}

const SHOWN = 3;
const pick = ({ white, draws, black }: { white: number; draws: number; black: number }) => ({ white, draws, black });
const games = (n: number) => (n >= 1000 ? `${fmt(n / 1000, { maximumFractionDigits: n < 100_000 ? 1 : 0 })}${t(' k', 'k')}` : String(n));

export type LevelSort = 'score' | 'freq' | 'eval';

const SORT_KEY = 'levelSortChoice';

/**
 * The sort chosen by a click on a header (score or frequency), kept on this device; null: none
 * chosen, the default applies (score on my turn, frequency on the opponent's). A click on the
 * header of the sort chosen goes back to the default.
 */
export function useLevelSort() {
  const [choice, setChoice] = useState<LevelSort | null>(() => {
    const v = localStorage.getItem(SORT_KEY);
    return v === 'score' || v === 'freq' || v === 'eval' ? v : null;
  });
  const set = (s: LevelSort | null) => {
    if (s) localStorage.setItem(SORT_KEY, s);
    else localStorage.removeItem(SORT_KEY);
    setChoice(s);
  };
  return [choice, set] as const;
}

/**
 * The Lichess moves of the position merged with the search at my level: one row per move with
 * its score, number of games (absolute: how reliable the score is) and win/draw/loss bar. The score is the move's own one
 * (wins + draws / 2, from my side) at 0, else the expected score over the lines followed while
 * they come up in at least the share of the games set by the box of the footer (checked: 6 %; the
 * number of moves follows from it). On the opponent's turn, each of its moves is scored by the
 * search started after it (my best answer, then the likely lines). Sorted by score or by
 * frequency (arrows of the headers); the first rows, "N autres coups" for the others. A row
 * tapped plays its move.
 */
export function LevelTable({
  data,
  fen,
  color,
  firstMoveNumber,
  inRep,
  nagsOf,
  onPick,
  onPlay,
  missing,
  level,
  depth,
  maxDepth,
  onDepth,
  myTurn,
  levelLoading,
  levelError,
  range,
  engineBest,
  engine,
  limit = 10,
}: {
  data: ExplorerResponse;
  fen: string;
  /** My colour (scores are from my side). */
  color: Color;
  /** Ply count of the position (for move numbers). */
  firstMoveNumber: number;
  inRep: (uci: string) => boolean;
  /** PGN annotations of a move of my repertoires here (!, ?, …): the move is coloured. */
  nagsOf?: (uci: string) => readonly number[] | null | undefined;
  onPick: (uci: string) => void;
  onPlay: (moves: PlayedMove[]) => void;
  /** Missing moves (gap finder): in orange. */
  missing?: (uci: string) => boolean;
  /** Search at my level for the depth chosen (undefined: depth 0 or not computed). */
  level: BestMovesResponse | undefined;
  depth: number;
  maxDepth: number;
  onDepth: (d: number) => void;
  /**
   * My turn: my moves, by the search from here. Else the opponent's: each of its moves scored
   * for me by the search started after it (my best answer, then the likely lines).
   */
  myTurn: boolean;
  levelLoading: boolean;
  levelError: Error | null;
  /** "1600–1999", for the footer. */
  range: string;
  /** Stockfish's best move (Stockfish on): its row marked with the engine's icon. */
  engineBest?: string;
  /**
   * Stockfish on: the evaluation of each move shown (Éval column). The table tells Stockfish its
   * moves (`onShown`); Stockfish never changes which moves the table lists.
   */
  engine?: { byMove: Map<string, EngineLine>; onShown: (ucis: string[]) => void };
  /** Only the most played moves, plus the repertoire moves played less often. */
  limit?: number;
}) {
  const [choice, setChoice] = useLevelSort();
  // By default: my turn by score (my best moves first), the opponent's by number of games (the
  // replies I will most likely face). A sort chosen by a click applies everywhere until undone.
  // The sort by evaluation needs Stockfish (else the default one).
  const sort: LevelSort = (choice === 'eval' && !engine ? null : choice) ?? (myTurn ? 'score' : 'freq');
  const [all, setAll] = useState(false);
  const total = totalGames(data);

  const searching = depth > 0;
  const found = new Map((searching ? level?.moves ?? [] : []).map((m) => [m.uci, m]));
  const reach = searching ? level?.reach ?? null : null;
  const listed = new Set(listedMoves(data, fen, color, inRep));
  const rows = data.moves
    .filter((m) => listed.has(m.uci))
    .map((m) => {
      // How often it is played here: its own games; its score: the position it reaches, every
      // move order counted (core scoredResults), so that it does not depend on the way there.
      const n = totalGames(m);
      const r = scoredResults(m);
      const rn = totalGames(r);
      const direct = rn ? ((color === 'white' ? r.white : r.black) + r.draws / 2) / rn : 0;
      const best = found.get(m.uci);
      return { m, n, rank: data.moves.indexOf(m), direct, best, score: best?.score ?? direct };
    });
  // Searching: the moves the search scored first (their scores compare the same lines), then the
  // others on their own win rate (too rarely played to be candidates: a noisy score, not the best).
  const scored = (r: (typeof rows)[number]) => (searching && level && !r.best ? 0 : 1);
  if (sort === 'score') rows.sort((a, b) => scored(b) - scored(a) || b.score - a.score || b.n - a.n);
  // Searched up to the depth reached: the best of these is the move the search recommends (my
  // turn only: on the opponent's, the best for me is not its likely move).
  const top = searching && myTurn ? rows.find((r) => r.best && r.best.minReach === reach) : undefined;
  if (sort === 'eval' && engine) {
    // The best for the side to move first (Stockfish's order: on the opponent's turn, its best
    // moves, not its mistakes); the moves not evaluated after, by number of games.
    const sign = fen.split(' ')[1] === 'w' ? 1 : -1;
    const value = (uci: string) => {
      const l = engine.byMove.get(uci);
      if (!l) return -Infinity;
      const v = 'mate' in l.score ? Math.sign(l.score.mate) * (100_000 - Math.abs(l.score.mate)) : l.score.cp;
      return sign * v;
    };
    rows.sort((a, b) => value(b.m.uci) - value(a.m.uci) || b.n - a.n);
  }
  const shown = all ? rows : rows.slice(0, SHOWN);
  // The moves shown: the ones Stockfish evaluates (with its best move).
  const shownKey = shown.map((r) => r.m.uci).join(' ');
  const engineOn = !!engine;
  useEffect(() => engine?.onShown(shownKey ? shownKey.split(' ') : []), [shownKey, fen, engineOn]);
  if (total === 0) return <div className="level-status muted">{t('Aucune partie dans cette position.', 'No games in this position.')}</div>;

  // The box sets how likely a line must stay to be followed (thresholds of the search steps),
  // not a number of moves: how far the lines go follows from it, and varies with the position.
  const steps = level?.steps ?? [0.5, 0.25, 0.12, 0.06, 0.03];
  const threshold = (d: number) => (d > 0 ? t(`lignes ≥ ${pct(steps[d - 1]!)}`, `lines ≥ ${pct(steps[d - 1]!)}`) : t('coup seul', 'move alone'));
  const reached = reach === null ? 0 : steps.indexOf(reach) + 1;
  const computing = searching && !!level && level.pending > 0;
  /** The search at work (loading or fetching positions): "profondeur" shimmers. */
  const busy = searching && (levelLoading || computing);
  // How far ahead the expected lines go at the threshold reached (half-moves).
  const plies = searching && reached > 0 ? Math.max(0, ...(level?.moves ?? []).filter((m) => m.minReach === reach).map((m) => m.line.length)) : 0;
  /** Short state for the footer; `why`: the full explanation (tooltip). */
  let short: string;
  let why: string;
  if (depth === 0)
    [short, why] = ['', t('Score de chaque coup seul : victoires + nulles / 2, pour vous, dans les parties Lichess.', 'Score of each move alone: wins + draws / 2, for you, in the Lichess games.')];
  else if (levelLoading)
    [short, why] = [
      t('calcul…', 'computing…'),
      t(
        'Calcul à votre niveau… Près du début de partie, quelques secondes la première fois (ensuite gardé sur l’appareil). En attendant : score de chaque coup seul.',
        'Computing at your level… Near the start of the game, a few seconds the first time (then kept on the device). Meanwhile: score of each move alone.',
      ),
    ];
  else if (levelError) [short, why] = [t('erreur', 'error'), levelError.message];
  // Nothing explored: the next positions are not stored (and cannot be fetched now).
  else if (reached === 0)
    [short, why] = [
      t('positions manquantes', 'missing positions'),
      t(
        'Positions suivantes absentes des statistiques enregistrées : score de chaque coup seul, pas de ligne à dérouler.',
        'Next positions missing from the stored statistics: score of each move alone, no line to unfold.',
      ),
    ];
  else if (reached < depth)
    [short, why] = [
      t(`${threshold(reached)} atteint`, `${threshold(reached)} reached`),
      t(
        `Lignes suivies jusqu’à ${pct(steps[reached - 1]!)} des parties seulement : descendre à ${pct(steps[depth - 1]!)} demanderait trop de positions.`,
        `Lines followed down to ${pct(steps[reached - 1]!)} of the games only: going down to ${pct(steps[depth - 1]!)} would need too many positions.`,
      ),
    ];
  else [short, why] = ['', ''];
  why ||= t(
    `${myTurn ? '' : 'Au tour de l’adversaire : chaque coup adverse est calculé avec votre meilleure réponse, puis les lignes probables. '}Score espéré à votre niveau jusqu’au bout des statistiques : vos meilleurs coups, d’autant moins sûrement trouvés que la position est rare, et les réponses adverses pondérées par leur fréquence${plies > 1 ? ` (ligne attendue : ${plies} demi-coups)` : ''}.`,
    `${myTurn ? '' : "Opponent's turn: each opponent move is computed with your best answer, then the likely lines. "}Expected score at your level to the end of the statistics: your best moves, the less surely found the rarer the position, and the opponent's replies weighted by their frequency${plies > 1 ? ` (expected line: ${plies} plies)` : ''}.`,
  );

  /** Move number before the i-th move of Stockfish's line. */
  const num = (i: number) => {
    const ply = firstMoveNumber + i;
    return ply % 2 === 0 ? `${ply / 2 + 1}. ` : i === 0 ? `${(ply + 1) / 2}… ` : '';
  };
  /** Stockfish's evaluation of a move (White's side, as on Lichess); its line in the tooltip. */
  const evalCell = (uci: string) => {
    if (!engine) return null;
    const l = engine.byMove.get(uci);
    if (!l) return <td className="eval-col muted">…</td>;
    const value = 'mate' in l.score ? l.score.mate : l.score.cp;
    const pv = l.pv.slice(0, 8).map((m, i) => `${num(i)}${m.san}`).join(' ');
    return (
      <td className="eval-col">
        {/* A click plays this move only, as on the rest of the row (the line: in the tooltip). */}
        <button type="button" className={`eval ${value >= 0 ? 'w' : 'b'}`} title={t(`Stockfish (profondeur ${l.depth}) : ${pv}`, `Stockfish (depth ${l.depth}): ${pv}`)}>
          {formatScore(l.score)}
        </button>
      </td>
    );
  };

  const header = (key: LevelSort, label: string, title: string, className: string) => (
    <th className={className}>
      {/* Highlighted (the text's colour) only when chosen by a click; the default sort is shown greyed like the others. */}
      <button
        type="button"
        className={`sort ${choice === key ? 'on' : ''}`}
        onClick={() => setChoice(choice === key ? null : key)}
        title={choice === key ? t(`${title} — cliquer à nouveau pour revenir au tri par défaut`, `${title} — click again to go back to the default sort`) : title}
        aria-pressed={choice === key}
      >
        {label} <span aria-hidden="true">{sort === key ? '▼' : '▽'}</span>
      </button>
    </th>
  );

  return (
    <>
      <table className="explorer">
        <thead>
          <tr>
            <th className="san">{t('Coup', 'Move')}</th>
            {header('score', 'Score', t('Trier par score (pour vous)', 'Sort by score (for you)'), 'score-col')}
            {engine &&
              header(
                'eval',
                t('Éval', 'Eval'),
                t(
                  'Trier par évaluation de Stockfish (les meilleurs coups du camp au trait en premier ; affichée pour les Blancs)',
                  'Sort by Stockfish’s evaluation (the best moves of the side to move first; shown for White)',
                ),
                'eval-col',
              )}
            {header('freq', t('Parties', 'Games'), t('Trier par nombre de parties', 'Sort by number of games'), 'count')}
            <th className="wdl" />
          </tr>
        </thead>
        <tbody>
          {shown.map(({ m, n, rank, direct, best, score }) => {
            // Games reaching the position after the move, every move order (its score's games).
            const reachedGames = m.reached ? totalGames(m.reached) : 0;
            const via = reachedGames > n ? t(` · ${fmt(reachedGames)} parties atteignent la position, tous ordres de coups confondus`, ` · ${fmt(reachedGames)} games reach the position, every move order`) : '';
            const prepared = inRep(m.uci);
            // Same colours as the arrows: green in the repertoire, orange a missing move (gap finder).
            const popular = !prepared && !!missing?.(m.uci);
            // Searched less far than the depth reached (or not at all): less precise score.
            const pruned = searching && !!level && (!best || best.minReach !== reach);
            const scoreTitle = !searching
              ? t(`${pct(direct)} pour vous dans les parties Lichess de la position atteinte`, `${pct(direct)} for you in the Lichess games of the position reached`)
              : !best
                ? t(
                    'Pas assez joué pour être calculé : score des parties de la position atteinte, classé après les coups calculés.',
                    'Not played enough to be computed: score of the games of the position reached, ranked after the computed moves.',
                  )
                : pruned
                  ? t(
                      `Écarté plus tôt : calculé moins loin, score moins précis (${pct(direct)} après ce coup seul).`,
                      `Dropped earlier: computed less far, less precise score (${pct(direct)} after this move alone).`,
                    )
                  : myTurn
                    ? t(`Score espéré à votre niveau (${pct(direct)} après ce coup seul).`, `Expected score at your level (${pct(direct)} after this move alone).`)
                    : t(
                        `Score espéré à votre niveau après ce coup, avec votre meilleure réponse (${pct(direct)} dans ses parties).`,
                        `Expected score at your level after this move, with your best answer (${pct(direct)} in its games).`,
                      );
            return (
              <Fragment key={m.uci}>
                <tr
                  className={[prepared ? 'in-rep' : popular ? 'popular' : '', top?.m.uci === m.uci ? 'level-top' : ''].join(' ')}
                  onClick={() => onPick(m.uci)}
                  title={
                    prepared
                      ? t('Dans votre répertoire', 'In your repertoire')
                      : popular
                        ? t('Coup manquant : joué souvent, pas encore dans votre répertoire', 'Missing move: often played, not in your repertoire yet')
                        : t('Jouer ce coup', 'Play this move')
                  }
                >
                  <td className="san">
                    <San san={m.san} nags={nagsOf?.(m.uci)} />
                    {engineBest === m.uci && (
                      <span className="sf-tag" title={t('Aussi le meilleur coup de Stockfish', 'Also Stockfish’s best move')} aria-label={t('Aussi le meilleur coup de Stockfish', 'Also Stockfish’s best move')}>
                        <Icon name="engine" size={12} />
                      </span>
                    )}
                  </td>
                  <td className="score-col">
                    <span className={`score ${searching && !pruned ? 'searched' : ''} ${searching && level && !best ? 'unsearched' : ''}`} title={scoreTitle}>
                      {pct(score)}
                    </span>
                  </td>
                  {evalCell(m.uci)}
                  <td className="count" title={t(
                      `${fmt(n)} parties · ${fmt(share(n, total), { maximumFractionDigits: 1 })} % des parties${via}`,
                      `${fmt(n)} games · ${fmt(share(n, total), { maximumFractionDigits: 1 })}% of the games${via}`,
                    )}
                  >
                    {games(n)}{' '}
                    <span className="share">({fmt(share(n, total), { minimumFractionDigits: 1, maximumFractionDigits: 1 })}{t(' %', '%')})</span>
                  </td>
                  <td className="wdl">
                    <WdlBar {...pick(scoredResults(m))} color={color} expected={searching && best ? best.score : undefined} />
                  </td>
                </tr>
              </Fragment>
            );
          })}
        </tbody>
      </table>
      <div className="level-footer muted">
        {rows.length > SHOWN && (
          <button className="link" onClick={() => setAll(!all)}>{all ? t('Moins', 'Less') : t(plural(rows.length - SHOWN, 'autre coup', 'autres coups'), plural(rows.length - SHOWN, 'other move', 'other moves'))}</button>
        )}
        <span className="spacer" />
        {/* The search's state left of the box, growing into the free space: the box and its word
            stay where they are when it is ticked. Computing: the word itself shimmers instead. */}
        {depth > 0 && !busy && short && (
          <span className="level-state" title={why}>
            {short}
          </span>
        )}
        <label className="level-depth" title={why}>
          <input
            type="checkbox"
            checked={depth > 0}
            onChange={(e) => onDepth(e.target.checked ? maxDepth : 0)}
            aria-label={t(
              'Profondeur : suivre les lignes probables à votre niveau (sinon : score de chaque coup seul)',
              'Depth: follow the likely lines at your level (else: score of each move alone)',
            )}
          />
          <span className={`level-info${busy ? ' busy' : ''}`}>{t('profondeur', 'depth')}</span>
        </label>
        <span className="level-range">Lichess {range}</span>
      </div>
    </>
  );
}
