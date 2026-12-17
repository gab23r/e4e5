/**
 * A repertoire (/r/:id, ?chapter=<id>, ?fen=<position>, ?line=<uci,…> from the start or from
 * ?fen=, ?organize=1 for its chapters): a chapter gone through move by move, the main line, then
 * back to each variation (training/readingScript.ts); the line as a strip of moves, the options
 * of the next move, the repertoire's own comment of each move; a quiz; editing as in the editor.
 */
import { pathTo, playUci, Repertoire, START_FEN, type PlayedMove, type RepMove } from '@mansuba/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import { api, type Me, type StoredMove } from '../api';
import { countedMoves, markRead, markReadIds, markUnread, readingOf, refreshShare } from '../readingProgress';
import { cardsQuery } from '../offline/reviews';
import { chapterForLine, chapterForPosition, chapterRoot, playLine } from '../chapters';
import { ChapterBar } from '../components/ChapterBar';
import { ContinuesElsewhere } from '../components/ContinuesElsewhere';
import { Board } from '../components/Board';
import { EvalBar } from '../components/EnginePanel';
import { ExplorerPanel } from '../components/ExplorerPanel';
import { EngineToggle, StatsToggle, useEngineToggle, useStatsToggle } from '../components/ToolCards';
import { LEVEL_STEPS, useBestMoves, useLevelDepth } from '../components/BestMoves';
import { listedMoves } from '../components/LevelTable';
import { useTableEngine } from '../engine/useEngine';
import { moveNag } from '../components/Nag';
import { t } from '../i18n';
import { analyseInLichessApp, isAndroid } from '../native';
import { explorerParams, rangeLabel, useSettings } from '../settings';
import { chapterLines, ordered, readingScript, type ChapterLine, type Step } from '../training/readingScript';
import { LineStrip } from '../components/LineStrip';
import { MoveChips } from '../components/MoveChips';
import { MoveActionsDialog } from '../components/MoveActionsDialog';
import { CommentNote, useMoveEdits } from '../components/moveEditing';
import { Button, Icon, Menu, PageHeader, plural, type MenuItem } from '../ui';
import { useRepertoireMenu } from '../components/RepertoireMenu';
import { useGaps } from '../useGaps';

/** Going to the next chapter: each move shared with the chapter before, replayed this fast. */
const REPLAY_STEP_MS = 250;
/** Abandon in a quiz: the rest of the line played this fast. */
const GIVE_UP_STEP_MS = 120;

export function Reading({ me }: { me: Me }) {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { data, isLoading, error } = useQuery({ queryKey: ['repertoire', id], queryFn: () => api.repertoire(id) });
  const chapters = data?.chapters ?? [];
  // The chapter asked, else the one where the reading was left, else the first.
  const chapter = chapters.find((c) => c.id === params.get('chapter')) ?? chapters.find((c) => c.id === readingOf(id).chapter) ?? chapters[0];
  const index = chapters.findIndex((c) => c.id === chapter?.id);
  const nextChapter = chapters[index + 1];
  const root = chapter ? chapterRoot(chapter) : START_FEN;
  const rep = useMemo(() => new Repertoire(data?.color ?? 'white', (data?.moves ?? []).filter((m) => m.chapterId === chapter?.id)), [data, chapter?.id]);
  // Paramètres › Ordre des coups adverses: the opponent's most played moves at my level first
  // (the gap report's reach), else the PGN's order.
  const { learnOrder } = useSettings();
  const gaps = useGaps(me, !!data);
  const probs = learnOrder === 'frequency' ? gaps.data?.[data?.color ?? 'white']?.reach : undefined;
  const steps = useMemo(() => readingScript(rep, root, probs), [rep, root, probs]);
  /**
   * The reading walks the chapter's tree depth first (the script, readingScript): Suivant goes one
   * step on, Précédent one move up (see back). `trail`: the steps shown, the last one on the board.
   */
  type Shown = { k: number };
  // The reading opens on the chapter's first move, not on its empty start (step 0).
  const first = steps[1] && steps[1].line.length === 1 ? 1 : 0;
  const [trail, setTrail] = useState<Shown[]>([{ k: first }]);
  // Within the chapter's steps (another chapter just opened: its first render still has the old step).
  const at = Math.min(trail.at(-1)!.k, Math.max(0, steps.length - 1));
  /** A fresh start on step `k` (chapter opened, reading resumed, position asked, Recommencer). */
  const setAt = (k: number) => setTrail([{ k }]);
  /** Shows step `k` next. */
  const go = (k: number) => setTrail((h) => (k === h.at(-1)!.k ? h : [...h, { k }]));
  const restart = () => setAt(first);
  // The order changed (the statistics arrived, the setting changed): the script is written again,
  // the board stays on the same line (its step in the new script).
  const shownLine = useRef('');
  const lineKey = (l: RepMove[]) => l.map((m) => m.uci).join(',');
  const lastProbs = useRef(probs);
  useEffect(() => {
    if (lastProbs.current === probs) return;
    lastProbs.current = probs;
    const k = steps.findIndex((x) => lineKey(x.line) === shownLine.current);
    if (k >= 0) setAt(k);
  }, [steps]);
  // (Kept from the script before: not overwritten by the render of the new one, before the effect.)
  if (lastProbs.current === probs) shownLine.current = lineKey(steps[at]?.line ?? []);
  /**
   * Suivant at the end of a chapter: the next one, its moves shared with this chapter (its main
   * line while it stays in it) replayed quickly from the start, without the coach nor the quiz, up
   * to where it diverges. `replay`: the step where the replay stops.
   */
  const [replay, setReplay] = useState<number | null>(null);
  const fromChapter = useRef<string | null>(null);
  const toNextChapter = () => {
    if (!nextChapter || !chapter) return;
    fromChapter.current = chapter.id;
    setParams({ chapter: nextChapter.id }, { replace: true });
  };
  /** A chapter just opened: its first render shows a step about to change (restored, asked). */
  const opening = useRef(false);
  // A chapter opened: the reading goes on where it was left in it (the same line), unless a
  // position is asked (?fen=, below), or it comes after the chapter before (Suivant: replayed).
  useEffect(() => {
    // The step on the board is not the one going to be shown: not read, not saved (below).
    opening.current = true;
    restart();
    setReplay(null);
    const before = fromChapter.current;
    fromChapter.current = null;
    if (before && chapter && data) {
      const prev = new Repertoire(data.color, data.moves.filter((m) => m.chapterId === before));
      let p = 0;
      // The main line: steps 1, 2… each one move longer.
      for (let k = 1; k < steps.length && steps[k]!.line.length === k; k++) {
        const m = steps[k]!.line.at(-1)!;
        if (!prev.has(m.fromFen, m.uci)) break;
        p = k;
      }
      if (p > 0) setReplay(p);
      return;
    }
    if (!chapter || params.get('fen') || params.get('line') !== null || params.get('unread')) return;
    const saved = readingOf(id).lines[chapter.id];
    if (!saved) return;
    const k = steps.findIndex((s) => s.line.map((m) => m.uci).join(',') === saved);
    if (k > 0) setAt(k);
  }, [chapter?.id]);
  // ?fen= (a missing move, a position of the training): the reading starts on the first step
  // showing that position; not in the chapter open, in the chapter reaching it (opened first,
  // then this again). With ?line=, the line is played from there instead (below).
  const startFen = params.get('fen');
  const startLine = params.get('line');
  useEffect(() => {
    if (!startFen || startLine !== null || !data) return;
    const k = steps.findIndex((s) => (s.line.at(-1)?.toFen ?? root) === startFen);
    if (k < 0) {
      const other = chapterForPosition(data.color, data.chapters, data.moves, startFen);
      if (other && other.chapter.id !== chapter?.id) return setParams({ chapter: other.chapter.id, fen: startFen }, { replace: true });
    }
    if (k > 0) setAt(k);
    setParams(chapter ? { chapter: chapter.id } : {}, { replace: true });
  }, [startFen, steps, data]);
  // ?unread=1 ("Continuer" in the list of repertoires): the first move not read yet, the chapters
  // in order, each in the reading's order; opened as a line (?line=, below). All read: as usual.
  useEffect(() => {
    if (!params.get('unread') || !data) return;
    const read = new Set(readingOf(id).read);
    for (const c of data.chapters) {
      const moves = data.moves.filter((m) => m.chapterId === c.id);
      const unreadIds = new Set(moves.filter((m) => !read.has(m.id)).map((m) => `${m.fromFen} ${m.uci}`));
      if (!unreadIds.size) continue;
      const start = chapterRoot(c);
      const script = readingScript(new Repertoire(data.color, moves), start);
      const hit = script.find((x) => x.line.length > 0 && unreadIds.has(`${x.line.at(-1)!.fromFen} ${x.line.at(-1)!.uci}`));
      if (hit) return setParams({ chapter: c.id, fen: start, line: hit.line.map((m) => m.uci).join(',') }, { replace: true });
    }
    setParams(chapter ? { chapter: chapter.id } : {}, { replace: true });
  }, [params, data]);
  // ?line=<uci,…> (from the start, or from ?fen=): that line in the chapter following it the
  // furthest (the one given by ?chapter= else), its moves not in the repertoire a new variation.
  const [lineAsked, setLineAsked] = useState<PlayedMove[] | null>(null);
  const viaAsked = useRef<string[] | null>(null);
  useEffect(() => {
    if (startLine === null || !data) return;
    const moves = playLine(startFen ?? START_FEN, startLine ? startLine.split(',') : []);
    const given = params.get('chapter');
    const target = given ? null : chapterForLine(data.color, data.chapters, data.moves, moves);
    if (target && target.chapter.id !== chapter?.id) return setParams({ chapter: target.chapter.id, ...(startFen ? { fen: startFen } : {}), line: startLine }, { replace: true });
    // From the chapter's start (a chapter starting later: the moves after its first position).
    const at0 = root === START_FEN || startFen === root ? 0 : moves.findIndex((m) => m.toFen === root) + 1;
    const asked = moves.slice(at0);
    // Not in the chapter, but its position is, by another move order (a transposition, e.g. from
    // the Explorer's list of the chapters with this position): the chapter's own way there.
    const end = asked.at(-1)?.toFen;
    const followed = asked.every((m) => rep.has(m.fromFen, m.uci));
    const own = end && !followed ? pathTo(rep, end, root) : null;
    // Not in the chapter given at all (the training names the chapter of its question, the line
    // may have gone on into another one by a transposition): the chapter holding the position the
    // furthest along the line, its own way there, then the rest of the line.
    if (given && !followed && !own) {
      const best = chapterForLine(data.color, data.chapters, data.moves, moves);
      if (best && best.chapter.id !== chapter?.id) return setParams({ chapter: best.chapter.id, ...(startFen ? { fen: startFen } : {}), line: startLine }, { replace: true });
      if (best) {
        const from = best.line.findIndex((m) => m.fromFen === root);
        if (from >= 0 || root === START_FEN) {
          viaAsked.current = params.get('via')?.split(',') ?? null;
          setLineAsked(best.line.slice(Math.max(0, from)));
          setParams(chapter ? { chapter: chapter.id } : {}, { replace: true });
          return;
        }
      }
    }
    // ?via=<uci,…> (Accueil › Lignes à étudier): the line to follow from there (its moves after the
    // board: through the frequent reply, not the PGN's main move).
    viaAsked.current = params.get('via')?.split(',') ?? null;
    setLineAsked(own ?? asked);
    setParams(chapter ? { chapter: chapter.id } : {}, { replace: true });
  }, [startLine, data, chapter?.id]);
  const step: Step = steps[Math.min(at, steps.length - 1)]!;
  /**
   * Quiz (without the arrows), on the repertoire's tree from the position on the board: my main
   * move is asked (played on the board; my other moves are not trained here); the opponent's
   * reply is played by itself when it is the only one, else its options are shown (arrows, the
   * row under the strip) and I choose which one to follow. `retry`: one line done as a quiz (offered
   * at each end of a line, or from a move: ⋮ › S'exercer depuis ce coup), its own moves asked and played.
   */
  /**
   * The quiz: `line` the line being done (its moves after `from` asked), `misses` its mistakes,
   * `abandoned` given up (the flag: the rest played by itself). An exercise (⋮ › S'exercer depuis
   * ce coup) does every line through a move, in a random order: `queue` the lines still to do,
   * `total` how many in all, `done` how many done, `errors` the mistakes on them.
   */
  const [retry, setRetry] = useState<{
    line: ChapterLine;
    from: number;
    misses: number;
    abandoned?: boolean;
    queue: ChapterLine[];
    total: number;
    done: number;
    errors: number;
  } | null>(null);
  /** The mistakes on the move asked, at a position (`other`: another move of mine played, not a mistake). */
  const [tries, setTries] = useState<{ at: number; misses: number; other?: RepMove; hinted?: boolean } | null>(null);
  const quiz = retry !== null;
  /**
   * A new variation (quiz off): a move played that is not in the repertoire, and the moves after
   * it, not saved yet (in orange on the strip). Suivant saves it (Enregistrer), Précédent drops it.
   */
  type Note = { comment?: string; nag?: number | null };
  type Draft = { line: PlayedMove[]; from: number; ply: number; notes: Record<number, Note> };
  /**
   * `line`: the moves from the chapter's start, unsaved from `from`; `ply`: the moves on the board
   * (gone back over, the others greyed); `notes`: the comment and annotation of unsaved moves
   * (by index), saved with them.
   */
  const [draft, setDraft] = useState<Draft | null>(null);
  const drafting = draft !== null;
  const draftShown = draft ? draft.line.slice(0, draft.ply) : [];
  useEffect(() => setDraft(null), [chapter?.id]);
  useEffect(() => setRetry(null), [chapter?.id]);
  /**
   * The quiz is a step of the history (?exercise=1, added when it starts): going back leaves it,
   * the reading going on from the move on the board; the quiz left otherwise (Continuer, another
   * chapter…), the step goes (Continuer: back over it, else replaced).
   */
  const inExercise = params.get('exercise') === '1';
  const wasExercise = useRef(inExercise);
  useEffect(() => {
    if (wasExercise.current && !inExercise) setRetry(null);
    wasExercise.current = inExercise;
  }, [inExercise]);
  useEffect(() => {
    if (retry || !inExercise) return;
    wasExercise.current = false;
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        next.delete('exercise');
        return next;
      },
      { replace: true },
    );
  }, [retry]);
  /** Continuer (the quiz over): back over its step of the history, the reading goes on. */
  const leaveQuiz = () => (inExercise ? navigate(-1) : setRetry(null));
  // Each step shown: its moves are read, and the reading goes on from it next time.
  const [, setProgressed] = useState(0);
  useEffect(() => {
    if (!data || !chapter) return;
    // Not the step shown while the chapter opens (it would overwrite the line to go on with).
    if (opening.current) return void (opening.current = false);
    markRead(id, data.moves, chapter.id, step.line as StoredMove[]);
    setProgressed((n) => n + 1);
  }, [step, chapter?.id, data]);
  /** `l` goes through the line `prefix` (the same moves first). */
  const inside = (l: RepMove[], prefix: RepMove[]) => l.length >= prefix.length && prefix.every((m, k) => l[k]!.fromFen === m.fromFen && l[k]!.uci === m.uci);
  /** The next step (the last one, the end of the chapter, stays). */
  const nextFrom = (i: number) => Math.min(i + 1, steps.length - 1);
  /** Where Suivant goes: the next step. */
  const nextStep = () => nextFrom(at);
  /**
   * Précédent: always one move up, the position before the last move on the board (the step that
   * showed it, the latest one before); nothing above the chapter's start.
   */
  const upTo = (() => {
    if (!step.line.length) return undefined;
    const parent = step.line.slice(0, -1).map((m) => m.uci).join(',');
    for (let k = at - 1; k >= 0; k--) if (steps[k]!.line.map((m) => m.uci).join(',') === parent) return k;
    return undefined;
  })();
  const back = () => {
    // A new variation: its last move added is taken back; back on a position the repertoire knows
    // (no new move left), the variation is over: the reading as usual there (the repertoire's
    // line, its alternatives).
    if (draft) {
      if (draft.ply <= 0) return;
      const ply = draft.ply - 1;
      if (ply <= draft.from) return playLineOf(draft.line.slice(0, ply));
      const notes = Object.fromEntries(Object.entries(draft.notes).filter(([k]) => Number(k) < ply));
      return setDraft({ ...draft, line: draft.line.slice(0, ply), ply, notes });
    }
    setReplay(null);
    if (upTo !== undefined) go(upTo);
  };
  const canBack = upTo !== undefined;
  /**
   * « : the board back on the last intersection of the line shown (a position with at least two
   * active moves, paused ones left out); on one already, the one before. The moves after it stay
   * on the strip.
   */
  const crossing = (fen: string) => rep.movesAt(fen).filter((m) => !(m as StoredMove).paused).length >= 2;
  const crossingBefore = (path: RepMove[], from: number) => {
    for (let p = from - 1; p >= 0; p--) if (crossing(p === 0 ? root : path[p - 1]!.toFen)) return p;
    // No intersection before: the chapter's starting position (unless the board is there already).
    return from > 0 ? 0 : undefined;
  };
  // The replay: one move after the other, quickly, up to where the chapter diverges.
  useEffect(() => {
    if (replay === null) return;
    if (at >= replay) return setReplay(null);
    const timer = setTimeout(() => go(at + 1), REPLAY_STEP_MS);
    return () => clearTimeout(timer);
  }, [replay, at]);

  // Move numbers from the chapter's start (a chapter may start later in the game).
  const rootPly = useMemo(() => {
    const f = chapter?.startFen?.split(' ');
    if (!f) return 0;
    return 2 * ((Number(f[5]) || 1) - 1) + (f[1] === 'b' ? 1 : 0);
  }, [chapter?.startFen]);
  /** "3… Nc6!" for the move at `i` of the line. */
  const label = (m: RepMove, i: number) => {
    const ply = rootPly + i;
    return `${ply % 2 === 0 ? `${ply / 2 + 1}.` : `${(ply + 1) / 2}…`} ${m.san}${moveNag(m.nags)?.symbol ?? ''}`;
  };
  /**
   * The lines of the chapter, named by their intersections ("2…b6 … 5.Nf3"), to go straight to one;
   * the current one: the last announced up to the step on the board.
   */
  const lines = useMemo(
    () => chapterLines(rep, steps, (m, i) => label(m, i).replace(/^(\d+[.…]) /, '$1')),
    [rep, steps, rootPly],
  );
  const currentLine = [...lines].reverse().find((l) => l.start <= at);
  /** The line of the strip: the one chosen (slid along, an alternative picked) while the board is on it. */
  const [pinned, setPinned] = useState<ChapterLine | null>(null);
  useEffect(() => setPinned(null), [chapter?.id]);
  const boardLine = step.line;
  const stripLine = [pinned, currentLine].find((l) => l && inside(l.path, boardLine)) ?? lines.find((l) => inside(l.path, boardLine));
  /**
   * The moves of the strip: those played so far, as in the editor; gone back over, the moves
   * after the board's stay (greyed) until another move is played.
   */
  const [played, setPlayed] = useState<RepMove[]>([]);
  const shownPath = inside(played, boardLine) ? played : boardLine;
  useEffect(() => {
    if (shownPath !== played) setPlayed(shownPath);
  }, [shownPath]);
  useEffect(() => setPlayed([]), [chapter?.id]);
  /** × of the strip pressed: the moves after the board fading out, before they are erased. */
  const [clearing, setClearing] = useState(false);
  /** The board on the move `p` of the strip's moves. */
  /** The line going on from the strip's moves (the board's line first). */
  const playedLine = [stripLine, ...lines].find((l) => l && inside(l.path, shownPath));
  /**
   * The moves of the strip: only those played (gone back over: the ones after the board, greyed);
   * the rest of the line is not shown ahead (sliding there would read it): ▶ plays it, move after move.
   */
  const stripPath = shownPath;
  const goToPlayed = (p: number) => {
    const line = playedLine ?? lines.find((l) => inside(l.path, shownPath.slice(0, p)));
    if (line) goToMove(line, p);
  };
  /** The step showing the first `p` moves of `line` (one of its own steps first). */
  const stepOf = (line: ChapterLine, p: number) => {
    const target = line.path.slice(0, p);
    const fits = (k: number) => steps[k]!.line.length === p && inside(steps[k]!.line, target);
    for (let k = line.start; k <= line.end; k++) if (fits(k)) return k;
    return steps.findIndex((_, k) => fits(k));
  };
  /** Slid along the strip (or a move tapped): the board on its move `p`. */
  const goToMove = (line: ChapterLine, p: number) => {
    setPinned(line);
    const k = p === 0 ? 0 : stepOf(line, p);
    if (k >= 0) go(k);
  };
  /** A move of the position before the move `i` of the strip's line: the line going on with it. */
  const pickAlternative = (i: number, move: RepMove) => {
    const prefix = [...shownPath.slice(0, i), move];
    const line = lines.find((l) => inside(l.path, prefix));
    if (line) goToMove(line, i + 1);
  };
  /**
   * The options of the next move, shown when there are several (in a quiz, only the opponent's:
   * mine are to be found): every move of the position on the board by an arrow, and in a row under
   * the strip (one played on the board, or tapped there: its line).
   */
  const nextI = boardLine.length;
  const boardFen = boardLine.at(-1)?.toFen ?? root;
  /** The next move: the one played after (gone back), else the line's. */
  const nextMove = shownPath[nextI] ?? stripLine?.path[nextI];
  const hasAlts = rep.movesAt(boardFen).length > 1;
  // In a quiz, open by default only on the opponent's choice (my moves are to be found).
  const wantAlts = !quiz || (!retry && !rep.isMyTurn(boardFen));
  const openAlts = hasAlts && wantAlts ? nextI : null;
  // In their order (the main move, the others, the paused ones), as the reading follows them.
  const altMoves = openAlts !== null ? ordered(rep, boardFen) : [];
  /**
   * Editing from Apprendre, as in the editor: the options of a move dragged (the main one first,
   * paused at the end; long press: pause, delete), the move on the board annotated and commented
   * (pencil).
   */
  const edits = useMoveEdits(id);
  const optionChips = altMoves as StoredMove[];
  const [acting, setActing] = useState<StoredMove | null>(null);
  const deleteMove = useMutation({ mutationFn: (m: StoredMove) => api.deleteMove(m.chapterId, m.id), onSuccess: edits.refresh });
  const [editing, setEditing] = useState<number | null>(null);
  /** ⋮ › Déplacer ce coup dans un autre chapitre: the move whose chapter is being chosen. */
  const [moving, setMoving] = useState<StoredMove | null>(null);
  /**
   * Edit mode (the pencil next to the chapter, kept on this device): the move on the board edited
   * (annotation, comment, moved to another chapter, deleted) and the moves played added to the
   * chapter (✓). Off: the moves played off the repertoire are only an exploration (greyed, not
   * saved).
   */
  // ?edit=1 (Étendre › a missing move to prepare): opened in edit mode.
  const [editMode, setEditMode] = useState(() => params.get('edit') === '1' || localStorage.getItem('readingEdit') === '1');
  const toggleEditMode = () => {
    localStorage.setItem('readingEdit', editMode ? '0' : '1');
    setEditMode(!editMode);
    setEditing(null);
  };
  /** Delete asked on the move edited: its confirmation (the move's id). */
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  /** A move played on the board while the options are open: one of them, its line. */
  const playAlt = (uci: string) => {
    const m = altMoves.find((x) => x.uci === uci);
    if (!m || openAlts === null) return false;
    chain.current = true;
    pickAlternative(openAlts, m);
    return true;
  };

  // The quiz, from the position on the board.
  const hereFen = boardLine.at(-1)?.toFen ?? root;
  const hereMoves = rep.movesAt(hereFen);
  const myTurn = rep.isMyTurn(hereFen);
  const ply = boardLine.length;
  /** Line done again: on it while the board follows it; done at its end. */
  const onRetry = retry !== null && inside(retry.line.path, boardLine);
  const retried = onRetry && ply >= retry!.line.path.length;
  /** The move to play here in the quiz: the line's (done again), else my main move / the only reply. */
  const quizMove = (): RepMove | undefined => {
    if (!quiz || replay !== null || !hereMoves.length) return undefined;
    if (onRetry) return retry!.line.path[ply];
    if (myTurn) return hereMoves.find((m) => m.isMain) ?? hereMoves[0];
    return hereMoves.length === 1 ? hereMoves[0] : undefined;
  };
  const expected = quizMove();
  const mine = tries?.at === at ? tries : undefined;
  // Gone back over moves already played (greyed on the strip): nothing asked, ▶ replays them.
  const revisiting = shownPath.length > ply;
  const cur = expected && myTurn && !revisiting && !retry?.abandoned ? { move: expected, misses: mine?.misses ?? 0, other: mine?.other, hinted: !!mine?.hinted } : null;
  /** Indice (the bulb in place of ▶): the piece to move shown; then the flag plays the move (missed). */
  const hint = () => cur && setTries({ at, misses: cur.misses, other: cur.other, hinted: true });
  /** A move on from the board: the line going on with it (the one done again, the strip's, else the first). */
  const playOn = (m: RepMove) => {
    const prefix = [...boardLine, m];
    const line = [onRetry ? retry!.line : null, stripLine].find((l) => l && inside(l.path, prefix)) ?? lines.find((l) => inside(l.path, prefix));
    if (line) goToMove(line, prefix.length);
  };
  // After my move (or at the start of a line done again), the opponent's only reply (or the
  // line's) is played by itself; not when going back over the moves (Précédent, the strip).
  const chain = useRef(false);
  useEffect(() => {
    if (!chain.current) return;
    chain.current = false;
    if (!expected || myTurn) return;
    const timer = setTimeout(() => playOn(expected), 500);
    return () => clearTimeout(timer);
  }, [at, quiz, onRetry]);
  /** Abandon (the flag): counted as a mistake, the rest of the line played by itself to its end. */
  const giveUp = () => {
    if (!retry || retry.abandoned) return;
    setRetry({ ...retry, misses: retry.misses + 1, abandoned: true });
    setTries(null);
  };
  useEffect(() => {
    if (!retry?.abandoned || !onRetry || ply >= retry.line.path.length) return;
    const timer = setTimeout(() => playOn(retry.line.path[ply]!), GIVE_UP_STEP_MS);
    return () => clearTimeout(timer);
  }, [at, retry]);
  /** My move asked, played on the board: right, the line goes on; else try again. */
  const answer = (uci: string) => {
    if (!cur) return;
    if (uci === cur.move.uci) {
      chain.current = true;
      playOn(cur.move);
      return true;
    }
    // Another move of mine here: not a mistake (only the main one is trained here).
    const other = hereMoves.find((m) => m.uci === uci);
    if (other) {
      setTries({ at, misses: cur.misses, other, hinted: cur.hinted });
      return 'retry';
    }
    setTries({ at, misses: cur.misses + 1, hinted: cur.hinted });
    if (retry) setRetry({ ...retry, misses: retry.misses + 1 });
    return false;
  };
  /** The line on the strip as a quiz, from its move `from` (the board on it, the moves after it asked). */
  /**
   * A quiz only asks the moves already seen (no dot): `line` cut before its first move not read yet
   * after its move `from`; null when none follows `from`.
   */
  const seenPart = (line: ChapterLine, from: number): ChapterLine | null => {
    const read = new Set(readingOf(id).read);
    let k = from;
    while (k < line.path.length && read.has(storedOf(line.path[k]!)?.id ?? -1)) k++;
    return k > from ? { ...line, path: line.path.slice(0, k) } : null;
  };
  const quizFrom = (line: ChapterLine, from: number, queue: ChapterLine[] = [], before?: { total: number; done: number; errors: number }) => {
    // A step in the history (?exercise=1): back (←, the browser's, Android's) leaves the quiz.
    if (!inExercise)
      setParams((p) => {
        const next = new URLSearchParams(p);
        next.set('exercise', '1');
        return next;
      });
    setRetry({ line, from, misses: 0, queue, total: before?.total ?? queue.length + 1, done: before?.done ?? 0, errors: before?.errors ?? 0 });
    setTries(null);
    chain.current = true;
    // The strip on this line only (the moves played after the board forgotten: nothing replayed).
    setPlayed(line.path.slice(0, from));
    goToMove(line, from);
  };
  /** S'exercer depuis ce coup: every line through the first `from` moves of `path`, in a random order. */
  const exercise = (path: RepMove[], from: number) => {
    const cut = lines.filter((l) => inside(l.path, path.slice(0, from))).flatMap((l) => seenPart(l, from) ?? []);
    // A line cut inside another one (the same moves, fewer) is done with it.
    const all = cut.filter((l, i) => !cut.some((o, j) => j !== i && inside(o.path, l.path) && (o.path.length > l.path.length || j < i)));
    for (let i = all.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [all[i], all[j]] = [all[j]!, all[i]!];
    }
    if (all.length) quizFrom(all[0]!, from, all.slice(1));
  };
  /** At the end of a line of the exercise (▶): the next one, from the same move. */
  const nextExercise = () => {
    if (!retry?.queue.length) return;
    const [line, ...queue] = retry.queue;
    quizFrom(line!, retry.from, queue, { total: retry.total, done: retry.done + 1, errors: retry.errors + retry.misses });
  };
  /** "Refaire en quiz": the line on the strip, from where it parts from the line before. */
  const retryLine = () => {
    const line = stripLine ?? currentLine;
    return line && seenPart(line, line.start > 0 ? Math.max(0, steps[line.start]!.line.length - 1) : 0);
  };
  const startRetry = () => {
    const line = retryLine();
    if (line) quizFrom(line, line.start > 0 ? Math.max(0, steps[line.start]!.line.length - 1) : 0);
  };
  const forward = () => {
    // A new variation: one move on along it.
    if (draft) return draft.ply < draft.line.length && setDraft({ ...draft, ply: draft.ply + 1 });
    // Replaying the moves shared with the chapter before: straight to where it diverges.
    if (replay !== null) {
      go(replay);
      return setReplay(null);
    }
    // The end of a line: ▶ does nothing (« goes back to an intersection), except at the end of the
    // chapter's last line: the next chapter.
    // The end of a line of an exercise: the next line.
    if (retried && retry!.queue.length) return nextExercise();
    if (atLineEnd) return chapterEnd && nextChapter ? toNextChapter() : undefined;
    // Gone back over moves already played: on along them.
    if (quiz && revisiting) return playOn(shownPath[ply]!);
    if (quiz && hereMoves.length) {
      // Asked: the move is shown (not found).
      if (cur) {
        if (retry) setRetry({ ...retry, misses: retry.misses + 1 });
        chain.current = true;
        return playOn(cur.move);
      }
      // The opponent's choice: the strip's line goes on.
      const next = expected ?? nextMove ?? hereMoves[0]!;
      return playOn(next);
    }
    // The line done again: back to the reading.
    if (retried) setRetry(null);
    // On along the moves of the strip: the one played after (gone back over, e.g. an alternative
    // chosen), else the line's; at the end of a line, the next step of the reading.
    if (nextMove) return playOn(nextMove);
    const k = nextFrom(at);
    const into = steps[k]!.line;
    // Another line ("Retour à 3.Nf3"): back to its intersection, its options shown, its move
    // outlined as the next one (▶ plays it).
    if (k !== at && into.length && !(into.length === step.line.length + 1 && inside(into, step.line))) {
      const line = lines.find((l) => inside(l.path, into));
      if (line) {
        setPlayed(into.slice(0, -1));
        return goToMove(line, into.length - 1);
      }
    }
    go(k);
  };

  // How often the players of my level play the opponent's move of this step (Lichess statistics).
  const { speed, range } = useSettings();
  const ex = explorerParams(me, speed, range);
  // The options of a move open: how often each is played at my level (the wider, the more played).
  const altsFen = openAlts !== null ? boardFen : undefined;
  const altStats = useQuery({
    queryKey: ['explorer', altsFen, ex.speeds, ex.ratings],
    queryFn: () => api.explorer(altsFen!, ex.speeds, ex.ratings),
    enabled: !!altsFen,
    staleTime: Infinity,
    retry: false,
  });
  /** Share of the games at my level where a move of the open options is played (0 unknown). */
  const altShare = (uci: string) => {
    const d = altStats.data?.data;
    const total = d ? d.white + d.draws + d.black : 0;
    const m = d?.moves.find((x) => x.uci === uci);
    return total && m ? (m.white + m.draws + m.black) / total : 0;
  };

  /** A move of the chapter, as stored (its id, comment, annotation). */
  const storedOf = (m: { fromFen: string; uci: string }) =>
    data?.moves.find((x) => x.chapterId === chapter?.id && x.fromFen === m.fromFen && x.uci === m.uci);
  /** A line from the chapter's start: its line in the repertoire, else a new variation (unsaved from its first move not in it). */
  const playLineOf = (line: PlayedMove[]) => {
    const from = line.findIndex((m) => !rep.has(m.fromFen, m.uci));
    // The notes of the moves kept (the same moves before the one changed).
    const keep = draft ? draft.line.findIndex((m, k) => line[k]?.uci !== m.uci) : 0;
    const notes = Object.fromEntries(Object.entries(draft?.notes ?? {}).filter(([k]) => keep < 0 || Number(k) < keep));
    if (from >= 0) return setDraft({ line, from, ply: line.length, notes });
    setDraft(null);
    const fits = (x: ChapterLine) => line.every((m, k) => x.path[k]?.uci === m.uci);
    const via = viaAsked.current;
    viaAsked.current = null;
    const l = (via && lines.find((x) => fits(x) && via.every((u, k) => x.path[k]?.uci === u))) || lines.find(fits);
    if (l) goToMove(l, line.length);
  };
  // The repertoire's moves arrived (or changed) while a new variation is shown: what is in the
  // repertoire now is not new any more (e.g. ?line= played on a stale copy, then the fresh one).
  useEffect(() => {
    if (!draft) return;
    const from = draft.line.findIndex((m) => !rep.has(m.fromFen, m.uci));
    if (from === draft.from) return;
    if (from < 0) playLineOf(draft.line);
    else setDraft({ ...draft, from });
  }, [rep]);
  // The line asked by ?line= (above), once the chapter is open.
  useEffect(() => {
    if (!lineAsked) return;
    playLineOf(lineAsked);
    setLineAsked(null);
  }, [lineAsked]);
  /** A move played on the board (quiz off): the repertoire's, its line; another one, a new variation. */
  const freePlay = (uci: string) => {
    const here = draft ? draftShown : boardLine;
    // The next move of the variation (gone back over): on along it.
    if (draft && draft.line[draft.ply]?.uci === uci) {
      setDraft({ ...draft, ply: draft.ply + 1 });
      return true;
    }
    if (!draft) {
      const own = rep.movesAt(boardFen).find((m) => m.uci === uci);
      if (own) {
        playOn(own);
        return true;
      }
    }
    const m = playUci(here.at(-1)?.toFen ?? root, uci);
    if (!m) return false;
    playLineOf([...here, m]);
    return true;
  };
  /**
   * ✕ (or Échap): the new variation dropped, the board back on its last move already in the
   * repertoire (where it left it: e.g. the opponent's missing move, from Étendre), not the start.
   */
  const dropDraft = () => {
    if (!draft) return;
    playLineOf(draft.line.slice(0, draft.from));
  };
  /** Enregistrer: the variation saved; the board stays at its end (once the chapter is reloaded). */
  const pendingLine = useRef<string[] | null>(null);
  const saveLine = useMutation({
    mutationFn: (ucis: string[]) => api.saveLine(chapter!.id, ucis),
    onSuccess: async (_r, ucis) => {
      pendingLine.current = ucis;
      await edits.refresh();
    },
  });
  /** The notes of the variation saved, put on its moves once saved. */
  const pendingNotes = useRef<{ m: PlayedMove; note: Note }[]>([]);
  const saveDraft = () => {
    if (!chapter || !draft || saveLine.isPending) return;
    pendingNotes.current = Object.entries(draft.notes).map(([k, note]) => ({ m: draft.line[Number(k)]!, note }));
    saveLine.mutate(draft.line.map((m) => m.uci));
  };
  useEffect(() => {
    const ucis = pendingLine.current;
    if (!ucis) return;
    const line = lines.find((l) => ucis.every((u, k) => l.path[k]?.uci === u));
    if (!line) return;
    pendingLine.current = null;
    setDraft(null);
    goToMove(line, ucis.length);
    for (const { m, note } of pendingNotes.current) {
      const stored = storedOf(m);
      if (!stored) continue;
      if (note.comment) edits.setComment.mutate({ m: stored, comment: note.comment });
      if (note.nag) edits.setNag.mutate({ m: stored, nag: note.nag });
    }
    pendingNotes.current = [];
  }, [lines]);

  // Two tools, each its own button, on the position on the board (the new variation's end too):
  // the statistics (Lichess at my level, the table) and Stockfish (the evaluation bar and its best
  // move's arrow). Neither in a quiz (nothing that gives the answer away).
  const [statsOn, toggleStats] = useStatsToggle();
  const [engineOn, toggleEngine] = useEngineToggle();
  const anaFen = draft ? (draftShown.at(-1)?.toFen ?? root) : boardFen;
  const anaPly = draft ? draft.ply : boardLine.length;
  const engine = useTableEngine(anaFen, engineOn && !quiz);
  const [levelDepth, onDepth] = useLevelDepth();
  const depth = statsOn && !quiz ? levelDepth : 0;
  const anaMyTurn = rep.isMyTurn(anaFen);
  const anaStats = useQuery({
    queryKey: ['explorer', anaFen, ex.speeds, ex.ratings],
    queryFn: () => api.explorer(anaFen, ex.speeds, ex.ratings),
    enabled: statsOn && !quiz,
    staleTime: Infinity,
    retry: false,
  });
  // The moves of the table (listedMoves), all searched at the same depth (Lichess only: never waiting for Stockfish).
  const listed = listedMoves(anaStats.data?.data, anaFen, rep.color, (uci) => rep.has(anaFen, uci));
  const level = useBestMoves(anaFen, ex.speeds, ex.ratings, depth > 0 && !!anaStats.data, depth, rep.color, listed);
  const last = step.line.at(-1);
  // The repertoire's own comment of the move (PGN), the only words shown (not while replaying the
  // moves shared with the chapter before).
  const comment = replay === null && step.say?.kind !== 'done' && last?.comment ? last.comment : undefined;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('textarea, input, select')) return;
      // My move to find: the hint first, then the move (as the bulb, then the flag).
      if (e.key === 'ArrowRight' || e.key === ' ') (e.preventDefault(), cur && !cur.hinted && cur.misses < 2 ? hint() : forward());
      if (e.key === 'ArrowLeft') (e.preventDefault(), back());
      if (e.key === 'e' && !quiz) toggleEngine(!engineOn);
      if ((e.key === 's' || e.key === 'a') && !quiz) toggleStats(!statsOn);
      if (e.key === 'Escape' && drafting) dropDraft();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const [touchX, setTouchX] = useState<number | null>(null);

  // The repertoire's ⋯ menu (components/RepertoireMenu), after the
  // reading's own entry.
  const qc = useQueryClient();
  /**
   * A move (and what follows it) moved to another chapter: its reading progress follows it, and
   * the reading goes on there, on its position.
   */
  const moveToChapter = useMutation({
    // `to`: a chapter, or the name of a new one (created starting on the move's position).
    mutationFn: async ({ m, to }: { m: StoredMove; to: string | { name: string } }) => {
      const target =
        typeof to === 'string' ? to : (await api.createChapters(id, [{ name: to.name, pgn: `[FEN "${m.fromFen}"]\n[SetUp "1"]\n\n*` }]))[0]!.chapter.id;
      return { r: await api.moveMoveToChapter(m.chapterId, m.id, target), to: target };
    },
    onSuccess: async ({ r, to }, { m }) => {
      const fresh = await api.repertoire(id);
      qc.setQueryData(['repertoire', id], fresh);
      const wasRead = new Set(readingOf(id).read);
      markReadIds(id, fresh.moves, r.ids.flatMap((x) => (x.to !== null && wasRead.has(x.from) ? [x.to] : [])));
      for (const key of ['repertoires', 'training-summary', 'gaps', 'games-report', 'explorer-reps', 'explorer-pos-reps']) void qc.invalidateQueries({ queryKey: [key] });
      setMoving(null);
      setParams({ chapter: to, fen: m.fromFen }, { replace: true });
    },
  });
  // The chapters' dialog (organise, rename, move, create), from the ⋯ menu or ?organize=1.
  const [organizing, setOrganizing] = useState(false);
  useEffect(() => {
    if (!params.get('organize') || !data) return;
    setOrganizing(true);
    setParams(chapter ? { chapter: chapter.id } : {}, { replace: true });
  }, [params, data]);
  const menu = useRepertoireMenu({
    repertoire: data,
    chapterId: chapter?.id,
    onOrganize: () => setOrganizing(true),
    onUnread: () => setProgressed((n) => n + 1),
    ignoredCount: data ? (gaps.data?.[data.color]?.ignored?.[id] ?? 0) : 0,
  });
  // No answer recorded yet (first visit): a line read can be reviewed at once, not only at the chapter's end.
  const firstReview = useQuery(cardsQuery).data?.length === 0;
  // Moves put in pause, per chapter (shown with the share read: they are not counted in it).
  const pausedByChapter = useMemo(() => {
    const n = new Map<string, number>();
    for (const m of data?.moves ?? []) if (m.paused) n.set(m.chapterId, (n.get(m.chapterId) ?? 0) + 1);
    return n;
  }, [data?.moves]);
  // The repertoire's moves changed (a move paused, resumed, deleted, added): its share read saved
  // again (the list of repertoires and the home page show the saved one).
  useEffect(() => {
    if (data) refreshShare(id, data.moves);
  }, [data?.moves]);
  // The moves the share read counts, per chapter: a walk of the whole repertoire, so only when it changes.
  const countedByChapter = useMemo(() => {
    const byChapter = new Map<string, StoredMove[]>();
    for (const m of countedMoves(data?.moves ?? [])) (byChapter.get(m.chapterId) ?? byChapter.set(m.chapterId, []).get(m.chapterId)!).push(m);
    return byChapter;
  }, [data?.moves]);
  if (isLoading) return <div className="reading"><p className="muted">{t('Chargement…', 'Loading…')}</p></div>;
  if (error || !data) return <div className="reading"><p className="error">{t('Impossible de charger le répertoire.', 'Could not load the repertoire.')}</p></div>;

  const fen = draft ? (draftShown.at(-1)?.toFen ?? root) : (last?.toFen ?? root);
  /**
   * The move on the board, to annotate and comment (pencil): in a new variation, an unsaved one
   * (its note kept with the variation, a negative id) or a saved one; else the step's move.
   */
  const draftIdx = draft ? draft.ply - 1 : -1;
  const noteOf = (k: number) => draft?.notes[k];
  const unsavedMove = (k: number): StoredMove => {
    const m = draft!.line[k]!;
    const note = noteOf(k);
    return { ...m, id: -1 - k, source: '', chapterId: chapter?.id ?? '', comment: note?.comment ?? null, nags: note?.nag ? [note.nag] : null };
  };
  const editMove: StoredMove | undefined = draft
    ? draftIdx < 0
      ? undefined
      : draftIdx >= draft.from
        ? unsavedMove(draftIdx)
        : storedOf(draft.line[draftIdx]!)
    : (last as StoredMove | undefined);
  const shownComment = draft ? (editMove?.comment ?? undefined) : comment;
  const setNote = (k: number, patch: Note) => draft && setDraft({ ...draft, notes: { ...draft.notes, [k]: { ...draft.notes[k], ...patch } } });
  const boardLast = draft ? draftShown.at(-1) : last;
  /**
   * The menu of the move on the board (⋮): the line practised from it (quiz); it and the moves
   * after it marked as not read; the position in the Explorer. (Editing it: edit mode, its pencil.)
   */
  const moveActions = (m: StoredMove): MenuItem[] => {
    const items: MenuItem[] = [];
    if (draft || !data) return items;
    // The line on the strip as a quiz from this move (when moves follow it).
    // (Only the moves already seen are asked: at least one after this move.)
    if (lines.some((l) => inside(l.path, boardLine) && seenPart(l, boardLine.length)))
      items.push({ label: t('S’exercer depuis ce coup', 'Practise from this move'), onClick: () => exercise(boardLine, boardLine.length) });
    // The move and every move after it in the chapter: marked as not read, or (the move not read)
    // as read.
    const andAfter = () => {
      const ids = [m.id];
      const seen = new Set([m.toFen]);
      const stack = [m.toFen];
      while (stack.length)
        for (const x of rep.movesAt(stack.pop()!)) {
          const stored = storedOf(x);
          if (stored) ids.push(stored.id);
          if (!seen.has(x.toFen)) seen.add(x.toFen), stack.push(x.toFen);
        }
      return ids;
    };
    const isRead = readingOf(id).read.includes(m.id);
    items.push({
      label: isRead ? t('Marquer comme non lu', 'Mark as unread') : t('Marquer comme lu', 'Mark as read'),
      onClick: () => {
        if (isRead) markUnread(id, data.moves, andAfter());
        else markReadIds(id, data.moves, andAfter());
        setProgressed((n) => n + 1);
      },
    });
    // The position after this move in the Explorer (its line from the initial position: a chapter
    // starting later goes through the moves leading to its start in the repertoire).
    const lead = root === START_FEN ? [] : pathTo(new Repertoire(data.color, data.moves), root);
    if (lead)
      items.push({
        label: t('Voir dans l’Explorer', 'See in the Explorer'),
        to: `/explorer?${new URLSearchParams({ line: [...lead, ...boardLine].map((x) => x.uci).join(','), ...(data.color === 'black' ? { color: 'black' } : {}) })}`,
      });
    // The position after this move on Lichess's analysis board: the line from the initial position
    // when known (its moves listed there), else the position alone. In the Android app, the Lichess
    // app when installed (it opens shared PGNs, not /analysis links); else a new tab.
    items.push({
      label: t('Analyser sur Lichess', 'Analyse on Lichess'),
      onClick: () => {
        const line = lead ? [...lead, ...boardLine] : null;
        const pgn = line?.map((x, i) => `${i % 2 === 0 ? `${i / 2 + 1}. ` : ''}${x.san}`).join(' ');
        const fullFen = m.toFen.split(' ').length < 6 ? `${m.toFen} 0 1` : m.toFen;
        const url = pgn
          ? `https://lichess.org/analysis/pgn/${encodeURIComponent(pgn)}?color=${data.color}`
          : `https://lichess.org/analysis/standard/${fullFen.replace(/ /g, '_')}?color=${data.color}`;
        const open = () => void window.open(url, '_blank', 'noopener');
        // Not awaited off Android: a window opened after an await may be blocked as a popup.
        if (!isAndroid()) return open();
        void analyseInLichessApp(pgn ? `${pgn} *` : `[SetUp "1"]\n[FEN "${fullFen}"]\n\n*`).then((ok) => ok || open());
      },
    });
    return items;
  };
  /**
   * Edit mode › Supprimer: the move on the board and what only follows it, out of this chapter;
   * the board goes back to the position before it first.
   */
  const deleteHere = (m: StoredMove) => {
    setConfirmDelete(null);
    setEditing(null);
    // The strip forgets the moves played from it on (else they would stay shown after it).
    setPlayed(boardLine.slice(0, -1));
    setPinned(null);
    playLineOf(boardLine.slice(0, -1));
    deleteMove.mutate(m);
  };
  const empty = steps.length <= 2;
  // The next move of the script, outlined on the board (where the reading goes).
  // The next step shown (the one Suivant goes to).
  const next = steps[nextStep()]?.line;
  const ahead = next && next.length === step.line.length + 1 && next.slice(0, -1).every((m, k) => m === step.line[k]) ? next.at(-1) : undefined;
  const arrow = (m: RepMove): DrawShape => ({ orig: m.uci.slice(0, 2) as Key, dest: m.uci.slice(2, 4) as Key, brush: 'repertoire' });
  // In a quiz: no arrow, but the answer after two mistakes.
  const answerMove = cur?.move;
  // The options of a move open (line strip): every move of the position, by an arrow.
  // Stockfish on: its best move (dark arrow), not in a quiz.
  const ucis = (u: string, brush: string, lineWidth: number): DrawShape => ({ orig: u.slice(0, 2) as Key, dest: u.slice(2, 4) as Key, brush, modifiers: { lineWidth } });
  const engineBest = engineOn ? engine.lines[0]?.pv[0]?.uci : undefined;
  const analysisShapes: DrawShape[] = quiz || !engineBest ? [] : [ucis(engineBest, 'engine', 4)];
  const moveShapes: DrawShape[] = drafting
    ? []
    : openAlts !== null ? altMoves.filter((m) => !(m as StoredMove).paused).map((m) => ({ ...arrow(m), modifiers: { lineWidth: Math.max(4, Math.round(4 + 12 * altShare(m.uci))) } })) : answerMove ? (cur!.misses >= 2 ? [arrow(answerMove)] : cur!.hinted ? [{ orig: answerMove.uci.slice(0, 2) as Key, brush: 'repertoire' }] : []) : ahead && !quiz ? [arrow(ahead)] : [];
  // (No missing moves while reading: they are in Répertoires › Étendre, one at a time.)
  const shapes = [...moveShapes, ...analysisShapes];
  const quizWords = cur
    ? cur.other
      ? onRetry
        ? t(`${cur.other.san} est aussi dans le répertoire, mais cette ligne continue avec un autre coup.`, `${cur.other.san} is in the repertoire too, but this line goes on with another move.`)
        : t(`${cur.other.san} est aussi dans le répertoire, mais ici on s’entraîne sur le coup principal.`, `${cur.other.san} is in the repertoire too, but here we train the main move.`)
      : cur.misses === 0
        ? undefined
        : cur.misses === 1
          ? t('Pas tout à fait… essayez encore.', 'Not quite… try again.')
          : t('La flèche vous montre le coup : jouez-le.', 'The arrow shows you the move: play it.')
    : undefined;
  const done = step.say?.kind === 'done';
  /** The line on the board is over: no move after it (the strip has none, the position none or the line read ends here). */
  // (A line of a quiz ends where its moves seen end: `retried`.)
  const atLineEnd = !draft && replay === null && !nextMove && !cur && (done || !!step.end || !hereMoves.length || retried);
  /** …and it is the chapter's last line: only the end of the chapter comes after it. */
  const chapterEnd = atLineEnd && steps.slice(at + 1).every((x) => x.say?.kind === 'done');
  /**
   * The end of a line reaching a position this chapter goes on from, by another move order (a
   * transposition: its moves read where the reading first showed it): that step, to go on there.
   */
  const sameChapterGoesOn = (() => {
    if (!atLineEnd || quiz) return undefined;
    const moves = ordered(rep, hereFen).filter((m) => !m.paused);
    if (!moves.length) return undefined;
    const k = steps.findIndex((x) => (x.line.at(-1)?.toFen ?? root) === hereFen);
    if (k < 0 || lineKey(steps[k]!.line) === lineKey(boardLine)) return undefined;
    return { moves, onGo: () => go(k) };
  })();
  /**
   * « : back to the last intersection of the line shown with a move not read yet there (paused
   * ones left out); the button names the move landed on (already seen, e.g. « 7…Be4 •, the dot: a
   * move not read there); none: the chapter's start (|«). A new variation: its last intersection.
   */
  const unreadCross = (() => {
    if (draft) return undefined;
    const readNow = new Set(readingOf(id).read);
    for (let p = boardLine.length - 1; p >= 0; p--) {
      const fen = p === 0 ? root : shownPath[p - 1]!.toFen;
      const active = rep.movesAt(fen).filter((m) => !(m as StoredMove).paused);
      const unread = active.length >= 2 ? active.find((m) => !readNow.has((m as StoredMove).id)) : undefined;
      if (unread) return { p, move: unread };
    }
    return undefined;
  })();
  const crossTo = draft ? crossingBefore(draft.line, draft.ply) : (unreadCross?.p ?? (boardLine.length > 0 ? 0 : undefined));
  /**
   * ×: the moves after the board on the strip (played before, gone back over) erased, after they
   * fade out; the line goes on with the chapter's default moves from here (▶, the arrow).
   */
  const canClear = !quiz && !draft && shownPath.length > boardLine.length;
  const clearAhead = () => {
    if (clearing) return;
    setClearing(true);
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    setTimeout(() => {
      setPlayed(boardLine);
      setPinned(lines.find((l) => inside(l.path, boardLine)) ?? null);
      setClearing(false);
    }, reduce ? 0 : 160);
  };
  const toCrossing = () => {
    if (crossTo === undefined) return;
    if (draft) return setDraft({ ...draft, ply: crossTo });
    setReplay(null);
    goToPlayed(crossTo);
  };
  /**
   * Where the reading is in the chapter: the line on the strip, not the step shown (on the moves
   * a line shares with the ones before, e.g. back at its intersection, the step is an earlier one).
   */
  // In a quiz: the lines done out of all of them, and how far along the line being done.
  // The green bar: the steps of the reading read so far, those through a paused move left out (as
  // in the share read).
  const progress = retry
    ? (retry.done + Math.min(1, Math.max(0, ply - retry.from) / Math.max(1, retry.line.path.length - retry.from))) / retry.total
    : (() => {
        const through = (k: number) => steps[k]!.line.some((m) => m.paused);
        const upTo = stripLine && at < stripLine.start ? stripLine.start : at;
        let total = 0;
        let done = 0;
        for (let k = 1; k < steps.length; k++) {
          if (through(k)) continue;
          total++;
          if (k <= upTo) done++;
        }
        return total ? done / total : 0;
      })();
  // Share of the moves read, the repertoire's (all chapters) and each chapter's.
  const reading = readingOf(id);
  // Quiz off: the moves never seen in Apprendre (a dot on the strip and among the options).
  const readIds = new Set(reading.read);
  /**
   * The bar under the chapter: every move of the chapter once, in the reading's order (line after
   * line: the moves each one adds), the moves next to each other of the same colour together in a
   * zone: green seen, grey not yet. A zone tapped: the board before its first move (a grey one: the
   * first move not read there), the strip on its line. The whole chapter in the width of the screen.
   */
  const moveKey = (m: { fromFen: string; uci: string }) => `${m.fromFen} ${m.uci}`;
  const idByKey = new Map(data.moves.filter((m) => m.chapterId === chapter?.id).map((m) => [moveKey(m), m.id]));
  // A zone: moves read (green), not read (grey), or paused, a paused move and what follows it on
  // its line (hatched green: not counted in the share read).
  type ZoneState = 'seen' | 'unread' | 'paused';
  const zones: { state: ZoneState; seen: boolean; n: number; line: ChapterLine; i: number; keys: Set<string> }[] = [];
  {
    const covered = new Set<string>();
    for (const l of lines)
      l.path.forEach((m, i) => {
        const k = moveKey(m);
        if (covered.has(k)) return;
        covered.add(k);
        const state: ZoneState = l.path.slice(0, i + 1).some((x) => x.paused) ? 'paused' : readIds.has(idByKey.get(k) ?? -1) ? 'seen' : 'unread';
        const z = zones.at(-1);
        if (z && z.state === state) z.n++, z.keys.add(k);
        else zones.push({ state, seen: state === 'seen', n: 1, line: l, i, keys: new Set([k]) });
      });
  }
  // The zone outlined: the one of the next move (where ▶ goes, e.g. the first one not read after a
  // grey zone tapped), else (the end of a line) the one of the board's move.
  const zoneMove = nextMove ?? boardLine.at(-1);
  const zoneHere = zoneMove ? zones.findIndex((z) => z.keys.has(moveKey(zoneMove))) : -1;
  const jumpToZone = (z: (typeof zones)[number]) => {
    setReplay(null);
    setPlayed(z.line.path.slice(0, z.i));
    goToMove(z.line, z.i);
  };
  // The dot: a move never read; a move leading to an intersection (several active moves), also
  // while one of the moves there is not read (paused moves left out).
  const notRead = (m: RepMove) => 'id' in m && (m as StoredMove).id > 0 && !readIds.has((m as StoredMove).id);
  const altUnread = (fen: string) => {
    const active = rep.movesAt(fen).filter((x) => !(x as StoredMove).paused);
    return active.length >= 2 && active.some(notRead);
  };
  const unseen = (m: RepMove) => !quiz && 'id' in m && (m as StoredMove).id > 0 && !(m as StoredMove).paused && (notRead(m) || altUnread(m.toFen));
  const readPct = (counted: StoredMove[]) => (counted.length ? Math.floor((100 * counted.filter((m) => readIds.has(m.id)).length) / counted.length) : 0);
  const repertoirePct = readPct([...countedByChapter.values()].flat());
  const pctByChapter = new Map([...countedByChapter].map(([chapterId, counted]) => [chapterId, readPct(counted)]));
  const chapterPct = (chapterId: string) => pctByChapter.get(chapterId) ?? 0;

  return (
    <div className="reading">
      {moving && (
        <MoveToChapterDialog
          move={moving}
          chapters={chapters.filter((c) => c.id !== moving.chapterId)}
          busy={moveToChapter.isPending}
          error={moveToChapter.error?.message}
          suggested={label(moving, Math.max(0, boardLine.findIndex((x) => x.uci === moving.uci && x.fromFen === moving.fromFen)))}
          onPick={(to) => moveToChapter.mutate({ m: moving, to })}
          onClose={() => (moveToChapter.reset(), setMoving(null))}
        />
      )}
      {/* The repertoire's header: back, name, the ⋯ menu. */}
      <PageHeader
        back="/repertoires"
        backInHistory
        title={data.name}
        subtitle={t(
          `${data.color === 'white' ? 'Blancs' : 'Noirs'} · ${plural(chapters.length, 'chapitre', 'chapitres')} · ${repertoirePct} % vu`,
          `${data.color === 'white' ? 'White' : 'Black'} · ${plural(chapters.length, 'chapter', 'chapters')} · ${repertoirePct}% seen`,
        )}
        menu={menu.items}
      />
      {menu.dialogs}

      <div className="reading-body">
        {/* The chapter (with how much is read), its dialog (organise, create), the progress below. */}
        <ChapterBar
          className="reading-bar"
          repertoireId={id}
          color={data.color}
          chapters={chapters}
          moves={data.moves}
          current={chapter}
          boardFen={fen === root ? null : fen}
          onSelect={(c) => setParams({ chapter: c }, { replace: true })}
          organizing={organizing}
          onOrganize={setOrganizing}
          // The share read, and the moves put in pause (not counted: 100 % is everything chosen).
          label={(c) => {
            const paused = pausedByChapter.get(c.id) ?? 0;
            return paused
              ? t(`(${chapterPct(c.id)} % · ${paused} en pause)`, `(${chapterPct(c.id)}% · ${paused} paused)`)
              : t(`(${chapterPct(c.id)} %)`, `(${chapterPct(c.id)}%)`);
          }}
          extra={
            chapters.length > 0 && (
              <>
                {/* Right of the chapter, above the green bar: ↻ from the start (a new variation dropped),
                    and the analysis. Not in a quiz (nothing that gives the answer away). */}
                {!quiz && (
                  <span className="reading-bar-actions">
                    {/* Edit mode: the move on the board edited, the moves played added to the chapter. */}
                    <button
                      type="button"
                      className={`edit-toggle${editMode ? ' on' : ''}`}
                      onClick={toggleEditMode}
                      aria-pressed={editMode}
                      title={
                        editMode
                          ? t('Mode édition : quitter (les coups joués ne seront plus ajoutés)', 'Edit mode: leave (the moves played will no longer be added)')
                          : t('Mode édition : annoter, commenter, déplacer ou supprimer un coup, ajouter des coups', 'Edit mode: annotate, comment, move or delete a move, add moves')
                      }
                      aria-label={t('Mode édition', 'Edit mode')}
                    >
                      <Icon name="pencil" size={18} />
                    </button>
                    <EngineToggle enabled={engineOn} onToggle={toggleEngine} />
                    <StatsToggle enabled={statsOn} onToggle={toggleStats} />
                  </span>
                )}
                {/* In a quiz, how far it has gone (in the bar's bottom margin); else what is read of
                    the chapter, in zones (a zone tapped: its first move), on its own row. */}
                {quiz ? (
                  <div className="reading-progress" title={t(`${Math.round(100 * progress)} % de l’exercice`, `${Math.round(100 * progress)}% of the exercise`)}>
                    <span style={{ width: `${100 * progress}%` }} />
                  </div>
                ) : (
                  <div className="reading-progress segmented">
                    {zones.map((z, k) => (
                      <button
                        key={`${k}-${z.state}`}
                        type="button"
                        className={`zone${z.seen ? ' seen' : ''}${z.state === 'paused' ? ' paused' : ''}${k === zoneHere ? ' current' : ''}`}
                        style={{ flexGrow: z.n, flexBasis: 0, minWidth: `min(8px, calc(${100 / zones.length}% - 2px))` }}
                        title={
                          z.state === 'paused'
                            ? t(`${plural(z.n, 'coup', 'coups')} en pause (pas comptés) : aller au premier`, `${plural(z.n, 'move', 'moves')} paused (not counted): go to the first one`)
                            : z.seen
                            ? t(plural(z.n, 'coup lu', 'coups lus'), plural(z.n, 'move read', 'moves read'))
                            : t(`${plural(z.n, 'coup', 'coups')} pas encore lus : aller au premier`, `${plural(z.n, 'move', 'moves')} not read yet: go to the first one`)
                        }
                        onClick={() => jumpToZone(z)}
                        disabled={drafting}
                      />
                    ))}
                  </div>
                )}
              </>
            )
          }
        />
        <div className="reading-board">
          {engineOn && !quiz && <EvalBar line={engine.lines[0]} orientation={data.color} />}
          <Board
            fen={fen}
            orientation={data.color}
            lastMove={boardLast?.uci}
            lastMoveNags={drafting ? undefined : last?.nags}
            shapes={shapes}
            onMove={cur ? answer : quiz ? (openAlts !== null ? playAlt : undefined) : (uci) => (openAlts !== null && playAlt(uci)) || freePlay(uci)}
          />
        </div>

        <div
          className="reading-text panel"
          onTouchStart={(e) => setTouchX(e.touches[0]!.clientX)}
          onTouchEnd={(e) => {
            // A new variation: saved or dropped by its buttons only, not by a swipe.
            if (touchX === null || drafting) return;
            const dx = e.changedTouches[0]!.clientX - touchX;
            if (dx < -50) forward();
            if (dx > 50) back();
            setTouchX(null);
          }}
        >
          {/* The line as a strip of moves: slide it to move along the line, ▾ for the alternatives. */}
          {(stripPath.length > 0 || openAlts !== null || drafting) && (
            <div className={`line-row${drafting && !editMode ? ' exploring' : ''}${clearing ? ' clearing' : ''}`}>
            <LineStrip
              line={draft ? draft.line.map((m, k) => (k >= draft.from ? unsavedMove(k) : m)) : stripPath}
              ply={draft ? draft.ply : boardLine.length}
              draftFrom={draft?.from}
              unseen={unseen}
              label={(m, i) => label(m, i).replace(/^(\d+[.…]) /, '$1')}
              options={altMoves}
              optionsRow={
                <div className="line-alts">
                  <MoveChips
                    moves={optionChips}
                    outlined={nextMove?.uci}
                    unseen={unseen}
                    draft={null}
                    moveNumber={(() => {
                      const ply = rootPly + nextI;
                      return ply % 2 === 0 ? `${ply / 2 + 1}.` : `${(ply + 1) / 2}…`;
                    })()}
                    onPlay={(uci) => {
                      const m = altMoves.find((x) => x.uci === uci);
                      if (m) pickAlternative(nextI, m);
                    }}
                    onDrop={(moveId, target) => edits.dropMove(optionChips, moveId, target)}
                    onActions={setActing}
                  />
                </div>
              }
              moveNumber={(i) => {
                const ply = rootPly + i;
                return ply % 2 === 0 ? `${ply / 2 + 1}.` : `${(ply + 1) / 2}…`;
              }}
              onGoTo={(p) => (draft ? setDraft({ ...draft, ply: p }) : goToPlayed(p))}
              // Edit mode: the move on the board edited (annotation, comment; a saved one also moved
              // or deleted), by this button.
              afterCurrent={
                editMode && editMove && !quiz ? (
                  // On / off: the zone opened, the button stays (filled) to close it.
                  <button
                    type="button"
                    className={`line-note-btn${editing === editMove.id ? ' on' : ''}`}
                    aria-pressed={editing === editMove.id}
                    onClick={() => setEditing(editing === editMove.id ? null : editMove.id)}
                    title={t(`Modifier ${editMove.san}`, `Edit ${editMove.san}`)}
                    aria-label={t(`Modifier ${editMove.san}`, `Edit ${editMove.san}`)}
                  >
                    <Icon name="pencil" size={14} />
                  </button>
                ) : null
              }
              onPick={pickAlternative}
              open={drafting ? null : openAlts}
            />
            {/* Right of the line: annotate and comment the move on the board; a new variation:
                drop it (✕), save it (✓). */}
            {/* Gone back on the line: the moves after the board erased (the default ones proposed again). */}
            {canClear && (
              <Button
                size="sm"
                variant="ghost"
                icon="close"
                className="line-edit line-clear"
                title={t('Effacer la suite (les coups après l’échiquier)', 'Erase what follows (the moves after the board)')}
                onClick={clearAhead}
              />
            )}
            {editMove && editMove.id > 0 && !quiz && editing !== editMove.id && moveActions(editMove).length > 0 && (
              <Menu icon="moreVertical" className="btn-sm line-edit" title={t(`Actions sur ${editMove.san}`, `Actions on ${editMove.san}`)} items={moveActions(editMove)} />
            )}
            {drafting && (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  icon="close"
                  className="line-edit"
                  title={editMode ? t('Annuler la variante (Échap)', 'Drop the variation (Esc)') : t('Revenir au répertoire (Échap)', 'Back to the repertoire (Esc)')}
                  onClick={dropDraft}
                />
                {/* Saved in edit mode only: off, the moves played are an exploration. */}
                {editMode && <Button size="sm" variant="primary" icon="check" className="line-edit" title={t('Enregistrer la variante', 'Save the variation')} onClick={saveDraft} disabled={saveLine.isPending} />}
              </>
            )}
            </div>
          )}
          {/* The move's own comment (the move is highlighted on the strip above); none: no zone. */}
          {saveLine.error && <p className="error small-text">{saveLine.error.message}</p>}
          {editMode && editMove && !quiz && editing === editMove.id ? (
            // The move on the board edited: its annotation and comment (as in the editor); an
            // unsaved one: kept with the variation. A saved one (not in a new variation): also
            // moved to another chapter or deleted.
            <div className="move-edit">
              <CommentNote
                key={editMove.id}
                move={editMove}
                editing
                live={editMove.id < 0}
                onEdit={(on) => setEditing(on ? editMove.id : null)}
                onSave={(text) => (editMove.id < 0 ? setNote(-1 - editMove.id, { comment: text }) : edits.setComment.mutate({ m: editMove, comment: text }))}
                onNag={(nag) => (editMove.id < 0 ? setNote(-1 - editMove.id, { nag }) : edits.setNag.mutate({ m: editMove, nag }))}
                // The move itself (not its comment), a saved one: to another chapter, deleted; icons
                // at the right end of the Enregistrer row (their action in the tooltip).
                aside={
                  editMove.id > 0 && !drafting ? (
                    <>
                      <Button size="sm" variant="ghost" icon="moveOut" onClick={() => setMoving(editMove)} title={t(`Déplacer ${editMove.san} et sa suite dans un autre chapitre`, `Move ${editMove.san} and what follows it to another chapter`)} />
                      <Button
                        size="sm"
                        variant="ghost"
                        icon="trash"
                        className={`move-delete${confirmDelete === editMove.id ? ' on' : ''}`}
                        onClick={() => setConfirmDelete(confirmDelete === editMove.id ? null : editMove.id)}
                        title={t(`Supprimer ${editMove.san} et sa suite de ce chapitre`, `Delete ${editMove.san} and what follows it from this chapter`)}
                      />
                    </>
                  ) : undefined
                }
              />
              {editMove.id > 0 && !drafting && confirmDelete === editMove.id && (
                <div className="move-edit-confirm">
                  <p>
                    {t(
                      <>Supprimer <strong>{editMove.san}</strong> et sa suite de ce chapitre ?</>,
                      <>Delete <strong>{editMove.san}</strong> and what follows it from this chapter?</>,
                    )}
                  </p>
                  <div className="row">
                    <Button size="sm" icon="trash" className="move-delete-confirm" onClick={() => deleteHere(editMove)} disabled={deleteMove.isPending}>{t('Supprimer', 'Delete')}</Button>
                    <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(null)}>{t('Annuler', 'Cancel')}</Button>
                  </div>
                </div>
              )}
            </div>
          ) : empty && !drafting ? (
            <p className="muted">
              {chapters.length
                ? editMode
                  ? t('Ce chapitre n’a pas encore de coups : jouez-les sur l’échiquier.', 'This chapter has no moves yet: play them on the board.')
                  : t('Ce chapitre n’a pas encore de coups : passez en mode édition (crayon ci-dessus) et jouez-les sur l’échiquier.', 'This chapter has no moves yet: turn on edit mode (pencil above) and play them on the board.')
                : t('Créez un premier chapitre (bouton ci-dessus), puis jouez ses coups sur l’échiquier en mode édition.', 'Create a first chapter (button above), then play its moves on the board in edit mode.')}
            </p>
          ) : (
            shownComment && (
              <div className="coach" key={at}>
                <div className="coach-bubble">
                  <p className="coach-comment">{shownComment}</p>
                </div>
              </div>
            )
          )}
          {acting && (
            <MoveActionsDialog
              san={acting.san}
              nags={acting.nags}
              paused={!!acting.paused}
              where={t('de ce répertoire', 'from this repertoire')}
              onPause={(pause) => edits.arrange.mutate([{ m: acting, patch: { paused: pause } }])}
              onDelete={() => deleteMove.mutate(acting)}
              onClose={() => setActing(null)}
            />
          )}
          {/* In a quiz: the move to find (after the coach's words on the move before, if any). */}
          {quizWords && (
            <div className="coach" key={`q${at}`}>
              <div className="coach-bubble quiz">
                <p>{quizWords}</p>
              </div>
            </div>
          )}
          {/* The line done again as a quiz: how it went, then back to the reading. */}
          {retried && (
            <div className="reading-retry">
              {retry!.total > 1 && <p className="muted small-text">{t(`Ligne ${retry!.done + 1} sur ${retry!.total}`, `Line ${retry!.done + 1} of ${retry!.total}`)}</p>}
              <p>
                {retry!.abandoned
                  ? t('Abandon : voici la fin de la ligne.', 'Given up: here is the end of the line.')
                  : retry!.misses === 0
                  ? t('✓ Ligne faite sans erreur !', '✓ Line done without a mistake!')
                  : t(`Ligne faite avec ${plural(retry!.misses, 'erreur', 'erreurs')}.`, `Line done with ${plural(retry!.misses, 'mistake', 'mistakes')}.`)}
              </p>
              {retry!.queue.length > 0 ? (
                <p className="muted small-text">{t('▶ pour la ligne suivante.', '▶ for the next line.')}</p>
              ) : (
                <>
                  {retry!.total > 1 && (
                    <p>
                      <strong>
                        {t(
                          `Exercice terminé : ${plural(retry!.total, 'ligne', 'lignes')}, ${plural(retry!.errors + retry!.misses, 'erreur', 'erreurs')}.`,
                          `Exercise done: ${plural(retry!.total, 'line', 'lines')}, ${plural(retry!.errors + retry!.misses, 'mistake', 'mistakes')}.`,
                        )}
                      </strong>
                    </p>
                  )}
                  <div className="row">
                    {/* Back to the reading (the end of a line: « for another one). */}
                    {!done && <Button variant="primary" icon="check" onClick={leaveQuiz}>{t('Continuer', 'Continue')}</Button>}
                    {/* Again: the same exercise (a new order), or the same line. */}
                    <Button onClick={() => (retry!.total > 1 ? exercise(retry!.line.path, retry!.from) : startRetry())}>{t('Refaire', 'Again')}</Button>
                  </div>
                </>
              )}
            </div>
          )}
          {/* At each end of a line: do it again as a quiz (without the arrows). */}
          {step.end && !cur && !retried && !empty && !drafting && !quiz && retryLine() && (
            <Button className="reading-quiz-offer" icon="target" onClick={startRetry}>
              {t('Refaire cette ligne en quiz', 'Do this line again as a quiz')}
            </Button>
          )}
          {/* At the end of a line: the other chapters where this position goes on, to jump to one. */}
          {atLineEnd && !quiz && boardLine.length > 0 && (
            <ContinuesElsewhere
              fen={fen}
              color={data.color}
              chapterId={chapter?.id}
              ply={rootPly + boardLine.length}
              sameChapter={sameChapterGoesOn}
              line={(() => {
                // From the initial position (a chapter starting later: the moves leading to its start), else from its start.
                const lead = root === START_FEN ? [] : pathTo(new Repertoire(data.color, data.moves), root);
                return lead ? { ucis: [...lead, ...boardLine].map((m) => m.uci) } : { ucis: boardLine.map((m) => m.uci), from: root };
              })()}
            />
          )}
          {atLineEnd && !done && !quiz && !draft && firstReview && (
            <div className="reading-done">
              <Button variant="primary" icon="target" to={`/r/${id}/train?chapter=${chapter?.id ?? ''}`}>{t('Réviser ce que vous avez lu', 'Review what you’ve read')}</Button>
            </div>
          )}
          {done && (
            <div className="reading-done">
              <Button variant="primary" icon="target" to={`/r/${id}/train?chapter=${chapter?.id ?? ''}`}>{t('Réviser ce chapitre', 'Review this chapter')}</Button>
              {nextChapter && (
                <Button icon="chevron" onClick={toNextChapter}>
                  {t(`Chapitre suivant : ${nextChapter.name}`, `Next chapter: ${nextChapter.name}`)}
                </Button>
              )}
              <Button variant="ghost" onClick={restart}>{t('Recommencer', 'Start again')}</Button>
            </div>
          )}
        </div>
        {/* The statistics: the Lichess moves at my level (Stockfish on: its best move's row marked). */}
        {statsOn && !quiz && (
          <div className="reading-analysis">
          <ExplorerPanel
            fen={anaFen}
            color={rep.color}
            inRep={(uci) => rep.has(anaFen, uci)}
            nagsOf={(uci) => rep.movesAt(anaFen).find((m) => m.uci === uci)?.nags}
            stats={anaStats.data}
            error={anaStats.error}
            loading={anaStats.isLoading}
            onPick={(uci) => void freePlay(uci)}
            isMissing={() => false}
            firstMoveNumber={rootPly + anaPly}
            onPlay={(moves) => playLineOf([...(draft ? draftShown : boardLine), ...moves])}
            level={{
              data: level.data,
              loading: level.isLoading,
              error: level.error,
              depth,
              maxDepth: LEVEL_STEPS,
              onDepth,
              myTurn: anaMyTurn,
              range: rangeLabel(ex.ratings),
              engineBest,
            }}
            engine={engineOn ? { byMove: engine.byMove, onShown: engine.onShown } : undefined}
          />
          </div>
        )}
      </div>

      <nav className="reading-nav">
        {/* Not in a quiz: nothing that gives the answer away. */}
        {/* The same in a new variation: back and on along it (✕ and ✓ right of the line). */}
        {!quiz && (
        <button
          type="button"
          onClick={toCrossing}
          disabled={crossTo === undefined}
          className={unreadCross ? 'reading-cross unread' : 'reading-cross'}
          title={
            unreadCross
              ? t(`Revenir à la dernière intersection avec un coup non lu (${unreadCross.move.san})`, `Back to the last intersection with a move not read (${unreadCross.move.san})`)
              : draft
                ? t('Revenir à la dernière intersection', 'Back to the last intersection')
                : t('Tout est lu par ici : revenir au début', 'All read around here: back to the start')
          }
          aria-label={unreadCross ? t(`Dernière intersection non lue : ${unreadCross.move.san}`, `Last intersection not read: ${unreadCross.move.san}`) : t('Dernière intersection', 'Last intersection')}
        >
          {unreadCross || draft ? <Icon name="chevronsLeft" size={24} /> : <Icon name="skipBack" size={20} />}
          {/* The move landed on (already seen), numbered; the dot: a move not read waits there. */}
          {unreadCross && (
            <span className="reading-cross-move">
              {unreadCross.p > 0 ? label(shownPath[unreadCross.p - 1]!, unreadCross.p - 1).replace(/^(\d+[.…]) /, '$1') : ''}
            </span>
          )}
        </button>
        )}
        {/* In a quiz: give up, the rest of the line played to its end. */}
        {quiz && (
          <button
            type="button"
            onClick={giveUp}
            disabled={!!retry?.abandoned || retried}
            title={t('Abandonner : la ligne est jouée jusqu’au bout', 'Give up: the line is played to its end')}
            aria-label={t('Abandon', 'Give up')}
          >
            <Icon name="flag" size={22} />
          </button>
        )}
        <button type="button" onClick={back} disabled={draft ? draft.ply === 0 : !canBack} aria-label={t('Précédent', 'Previous')}>
          <Icon name="back" size={26} />
        </button>
        {cur ? (
          // My move to find (quiz): the bulb shows the piece to move, then ▶ plays the move (missed).
          cur.hinted || cur.misses >= 2 ? (
            <button type="button" className="primary" onClick={forward} title={t('Jouer le coup (compté comme manqué)', 'Play the move (counted as missed)')} aria-label={t('Solution', 'Solution')}>
              <Icon name="chevron" size={26} />
            </button>
          ) : (
            <button type="button" className="primary" onClick={hint} title={t('Indice : la pièce à jouer', 'Hint: the piece to move')} aria-label={t('Indice', 'Hint')}>
              <Icon name="bulb" size={24} />
            </button>
          )
        ) : (
        <button
          type="button"
          onClick={forward}
          disabled={draft ? draft.ply >= draft.line.length : (atLineEnd && !(chapterEnd && nextChapter) && !(retried && retry!.queue.length)) || empty}
          aria-label={chapterEnd && nextChapter ? t(`Chapitre suivant : ${nextChapter.name}`, `Next chapter: ${nextChapter.name}`) : t('Suivant', 'Next')}
          title={chapterEnd && nextChapter ? t(`Chapitre suivant : ${nextChapter.name}`, `Next chapter: ${nextChapter.name}`) : undefined}
          className="primary"
        >
          <Icon name="chevron" size={26} />
        </button>
        )}
      </nav>
    </div>
  );
}

/**
 * ⋮ › Déplacer dans un autre chapitre: the other chapters of the repertoire, or a new one named here
 * (it starts on the move's position).
 */
function MoveToChapterDialog({
  move,
  chapters,
  busy,
  error,
  suggested,
  onPick,
  onClose,
}: {
  move: StoredMove;
  chapters: { id: string; name: string }[];
  busy: boolean;
  error?: string;
  /** The name offered for a new chapter (the move, e.g. "6… Qf6"). */
  suggested: string;
  onPick: (to: string | { name: string }) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  const [name, setName] = useState(suggested);
  const create = () => name.trim() && onPick({ name: name.trim() });
  return (
    <dialog ref={ref} className="game-detail" onClose={onClose} onClick={(e) => e.target === ref.current && ref.current?.close()}>
      <div className="game-detail-content stack">
        <p className="move-actions-title">
          <strong>{t(`Déplacer ${move.san} et sa suite vers…`, `Move ${move.san} and what follows it to…`)}</strong>
        </p>
        <div className="stack">
          {chapters.map((c) => (
            <Button key={c.id} onClick={() => onPick(c.id)} disabled={busy}>
              {c.name}
            </Button>
          ))}
          {/* Or a new chapter, starting on this position. */}
          <div className="row move-to-new">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && create()}
              placeholder={t('Nouveau chapitre', 'New chapter')}
              aria-label={t('Nom du nouveau chapitre', 'Name of the new chapter')}
            />
            <Button variant="primary" icon="plus" onClick={create} disabled={busy || !name.trim()}>
              {t('Créer et déplacer', 'Create and move')}
            </Button>
          </div>
        </div>
        {error && <p className="error small-text">{error}</p>}
        <div className="row move-actions-footer">
          <Button variant="ghost" onClick={() => ref.current?.close()}>{t('Annuler', 'Cancel')}</Button>
        </div>
      </div>
    </dialog>
  );
}
