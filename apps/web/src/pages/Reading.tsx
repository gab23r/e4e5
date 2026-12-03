/**
 * Apprendre (/r/:id/read, ?chapter=<id>): a chapter gone through move by move, the main line, then
 * back to each variation (training/readingScript.ts); the line as a strip of moves, the options
 * of the next move, the repertoire's own comment of each move; a quiz; editing as in the editor.
 */
import { playUci, Repertoire, START_FEN, type PlayedMove, type RepMove } from '@e4e5/core';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import { api, type Me, type StoredMove } from '../api';
import { markRead, markUnread, readingOf, shareRead } from '../readingProgress';
import { chapterRoot } from '../chapters';
import { Board } from '../components/Board';
import { EvalBar } from '../components/EnginePanel';
import { ExplorerPanel } from '../components/ExplorerPanel';
import { AnalysisToggle, useAnalysisToggle } from '../components/ToolCards';
import { LEVEL_STEPS, useBestMoves, useLevelDepth } from '../components/BestMoves';
import { useTableEngine } from '../engine/useEngine';
import { moveNag } from '../components/Nag';
import { t } from '../i18n';
import { explorerParams, rangeLabel, useSettings } from '../settings';
import { chapterLines, ordered, readingScript, type ChapterLine, type Step } from '../training/readingScript';
import { LineStrip } from '../components/LineStrip';
import { MoveChips } from '../components/MoveChips';
import { MoveActionsDialog } from '../components/MoveActionsDialog';
import { CommentNote, useMoveEdits } from '../components/moveEditing';
import { Button, Icon, Menu, PageHeader, plural, Switch, type MenuItem } from '../ui';
import { useRepertoireMenu } from '../components/RepertoireMenu';
import { useGaps } from '../useGaps';

/** Going to the next chapter: each move shared with the chapter before, replayed this fast. */
const REPLAY_STEP_MS = 250;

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
  const steps = useMemo(() => readingScript(rep, root), [rep, root]);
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
  // A chapter opened: the reading goes on where it was left in it (the same line), unless a
  // position is asked (?fen=, below), or it comes after the chapter before (Suivant: replayed).
  useEffect(() => {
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
    if (!chapter || params.get('fen')) return;
    const saved = readingOf(id).lines[chapter.id];
    if (!saved) return;
    const k = steps.findIndex((s) => s.line.map((m) => m.uci).join(',') === saved);
    if (k > 0) setAt(k);
  }, [chapter?.id]);
  // ?fen= (from the editor's Lire): the reading starts on the first step showing that position.
  const startFen = params.get('fen');
  useEffect(() => {
    if (!startFen || !data) return;
    const k = steps.findIndex((s) => (s.line.at(-1)?.toFen ?? root) === startFen);
    if (k > 0) setAt(k);
    setParams(chapter ? { chapter: chapter.id } : {}, { replace: true });
  }, [startFen, steps, data]);
  const step: Step = steps[Math.min(at, steps.length - 1)]!;
  /**
   * Quiz (without the arrows), on the repertoire's tree from the position on the board: my main
   * move is asked (played on the board; my other moves are not trained here); the opponent's
   * reply is played by itself when it is the only one, else its options are shown (arrows, the
   * row under the strip) and I choose which one to follow. `quizOn`: the whole reading as a quiz
   * (kept); `retry`: one line done again as a quiz (offered at each end of a line), its own moves
   * asked and played.
   */
  const [quizOn, setQuizOn] = useState(() => localStorage.getItem('readingQuiz') === '1');
  const toggleQuiz = () => {
    localStorage.setItem('readingQuiz', quizOn ? '0' : '1');
    setQuizOn(!quizOn);
  };
  const [retry, setRetry] = useState<{ line: ChapterLine; misses: number } | null>(null);
  /** The mistakes on the move asked, at a position (`other`: another move of mine played, not a mistake). */
  const [tries, setTries] = useState<{ at: number; misses: number; other?: RepMove; hinted?: boolean } | null>(null);
  const quiz = quizOn || retry !== null;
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
  // Each step shown: its moves are read, and the reading goes on from it next time.
  const [, setProgressed] = useState(0);
  useEffect(() => {
    if (!data || !chapter) return;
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
    // A new variation: one move back along it (the moves after it kept).
    if (draft) return draft.ply > 0 && setDraft({ ...draft, ply: draft.ply - 1 });
    setReplay(null);
    if (upTo !== undefined) go(upTo);
  };
  const canBack = upTo !== undefined;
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
  /** The board on the move `p` of the strip's moves. */
  /** The line going on from the strip's moves (the board's line first). */
  const playedLine = [stripLine, ...lines].find((l) => l && inside(l.path, shownPath));
  /**
   * The moves of the strip: those played, then (not in a quiz) the rest of their line, greyed
   * as the moves after the board.
   */
  const stripPath = !quiz && playedLine ? playedLine.path : shownPath;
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
  const cur = expected && myTurn && !revisiting ? { move: expected, misses: mine?.misses ?? 0, other: mine?.other, hinted: !!mine?.hinted } : null;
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
  /** "Refaire en quiz": the line on the strip, from where it parts from the line before. */
  const startRetry = () => {
    const line = stripLine ?? currentLine;
    if (!line) return;
    setRetry({ line, misses: 0 });
    setTries(null);
    chain.current = true;
    const from = line.start > 0 ? Math.max(0, steps[line.start]!.line.length - 1) : 0;
    goToMove(line, from);
  };
  const forward = () => {
    // A new variation: one move on along it.
    if (draft) return draft.ply < draft.line.length && setDraft({ ...draft, ply: draft.ply + 1 });
    // Replaying the moves shared with the chapter before: straight to where it diverges.
    if (replay !== null) {
      go(replay);
      return setReplay(null);
    }
    // The end of the chapter: the next one.
    if (step.say?.kind === 'done') return toNextChapter();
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
    const l = lines.find((x) => line.every((m, k) => x.path[k]?.uci === m.uci));
    if (l) goToMove(l, line.length);
  };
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

  // The analysis (one button, as in the editor): Lichess at my level and Stockfish, in one table,
  // and the evaluation bar; on the position on the board (the new variation's end too).
  const [analysisOn, toggleAnalysis] = useAnalysisToggle();
  const anaFen = draft ? (draftShown.at(-1)?.toFen ?? root) : boardFen;
  const anaPly = draft ? draft.ply : boardLine.length;
  const engine = useTableEngine(anaFen, analysisOn && !quiz);
  const [levelDepth, onDepth] = useLevelDepth();
  const depth = analysisOn && !quiz ? levelDepth : 0;
  const anaMyTurn = rep.isMyTurn(anaFen);
  const level = useBestMoves(anaFen, ex.speeds, ex.ratings, depth > 0, depth, rep.color);
  const anaStats = useQuery({
    queryKey: ['explorer', anaFen, ex.speeds, ex.ratings],
    queryFn: () => api.explorer(anaFen, ex.speeds, ex.ratings),
    enabled: analysisOn && !quiz,
    staleTime: Infinity,
    retry: false,
  });
  const last = step.line.at(-1);
  // The repertoire's own comment of the move (PGN), the only words shown (not while replaying the
  // moves shared with the chapter before).
  const comment = replay === null && step.say?.kind !== 'done' && last?.comment ? last.comment : undefined;
  // Éditer (or Échap): the editor on the chapter and the line of the reading, the same moves in
  // the same order from the chapter's start (a position alone may be reached there by another
  // move order: a transposition, with other statistics on the way).
  const exit = `/r/${id}?${new URLSearchParams({
    ...(chapter ? { chapter: chapter.id } : {}),
    ...(last ? { fen: root, line: step.line.map((m) => m.uci).join(',') } : {}),
  })}`;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('textarea, input, select')) return;
      // My move to find: the hint first, then the move (as the bulb, then the flag).
      if (e.key === 'ArrowRight' || e.key === ' ') (e.preventDefault(), cur && !cur.hinted && cur.misses < 2 ? hint() : forward());
      if (e.key === 'ArrowLeft') (e.preventDefault(), back());
      if (e.key === 'q') toggleQuiz();
      if ((e.key === 'a' || e.key === 'e') && !quiz) toggleAnalysis(!analysisOn);
      if (e.key === 'Escape' && drafting) setDraft(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const [touchX, setTouchX] = useState<number | null>(null);

  // The repertoire's ⋯ menu, the same as in the editor (components/RepertoireMenu), after the
  // reading's own entry.
  const gaps = useGaps(me, !!data);
  const menu = useRepertoireMenu({
    repertoire: data,
    chapterId: chapter?.id,
    ignoredCount: data ? (gaps.data?.[data.color]?.ignored?.[id] ?? 0) : 0,
    extra: [
      { label: t('Recommencer depuis le début', 'Start again from the beginning'), onClick: restart },
      // Until everything is here: the full editor (explorer, missing moves), on the same line.
      { label: t('Ouvrir dans l’éditeur complet', 'Open in the full editor'), onClick: () => navigate(exit) },
    ],
  });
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
   * The menu of the move on the board (⋮): its comment edited; it and the moves after it marked as
   * not read; the strip back on the main line after it (the board stays on the move).
   */
  const moveActions = (m: StoredMove): MenuItem[] => {
    const items: MenuItem[] = [{ label: t('Éditer le commentaire', 'Edit the comment'), onClick: () => setEditing(m.id) }];
    if (draft || !data) return items;
    items.push({
      label: t('Marquer comme non lu', 'Mark as unread'),
      onClick: () => {
        const ids = [m.id];
        const seen = new Set([m.toFen]);
        const stack = [m.toFen];
        while (stack.length)
          for (const x of rep.movesAt(stack.pop()!)) {
            const stored = storedOf(x);
            if (stored) ids.push(stored.id);
            if (!seen.has(x.toFen)) seen.add(x.toFen), stack.push(x.toFen);
          }
        markUnread(id, data.moves, ids);
        setProgressed((n) => n + 1);
      },
    });
    // The line going on with the main move at each position after this one (the moves played after
    // this one, greyed on the strip, are forgotten: the strip shows that line).
    const p = boardLine.length;
    const mainAfter = (l: ChapterLine) => l.path.slice(p).every((x) => ordered(rep, x.fromFen)[0]?.uci === x.uci);
    const main = lines.find((l) => inside(l.path, boardLine) && mainAfter(l));
    const onMain = stripLine && inside(stripLine.path, boardLine) && mainAfter(stripLine);
    if (main && !onMain && rep.movesAt(m.toFen).length)
      items.push({ label: t('Retourner sur la variante principale après ce coup', 'Back to the main line after this move'), onClick: () => (setPlayed(boardLine), goToMove(main, p)) });
    return items;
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
  // The analysis: Stockfish's best move (dark arrow), not in a quiz.
  const ucis = (u: string, brush: string, lineWidth: number): DrawShape => ({ orig: u.slice(0, 2) as Key, dest: u.slice(2, 4) as Key, brush, modifiers: { lineWidth } });
  const engineBest = analysisOn ? engine.lines[0]?.pv[0]?.uci : undefined;
  const analysisShapes: DrawShape[] = quiz || !engineBest ? [] : [ucis(engineBest, 'engine', 4)];
  const moveShapes: DrawShape[] = drafting
    ? []
    : openAlts !== null ? altMoves.map((m) => ({ ...arrow(m), modifiers: { lineWidth: Math.max(4, Math.round(4 + 12 * altShare(m.uci))) } })) : answerMove ? (cur!.misses >= 2 ? [arrow(answerMove)] : cur!.hinted ? [{ orig: answerMove.uci.slice(0, 2) as Key, brush: 'repertoire' }] : []) : ahead && !quiz ? [arrow(ahead)] : [];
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
  /**
   * Where the reading is in the chapter: the line on the strip, not the step shown (on the moves
   * a line shares with the ones before, e.g. back at its intersection, the step is an earlier one).
   */
  const progress = (stripLine && at < stripLine.start ? stripLine.start : at) / Math.max(1, steps.length - 1);
  /** The end of a line: the move ▶ goes back to play, starting the next line ("Retour à 3.Nf3"). */
  const backTo = (() => {
    if (draft || cur || nextMove || done || replay !== null || (quiz && hereMoves.length)) return undefined;
    const into = steps[nextFrom(at)]?.line;
    if (!into?.length || (into.length === step.line.length + 1 && inside(into, step.line))) return undefined;
    return label(into.at(-1)!, into.length - 1).replace(/^(\d+[.…]) /, '$1');
  })();
  // Share of the moves read, the repertoire's (all chapters) and each chapter's.
  const reading = readingOf(id);
  // Quiz off: the moves never seen in Apprendre (a dot on the strip and among the options).
  const readIds = new Set(reading.read);
  const unseen = (m: RepMove) => !quiz && 'id' in m && (m as StoredMove).id > 0 && !readIds.has((m as StoredMove).id);
  const readPct = (moves: StoredMove[]) => Math.floor(100 * shareRead(reading, moves));

  return (
    <div className="reading">
      {/* The editor's header (same place for Éditer | Lire, the ⋯ menu and the back button). */}
      <PageHeader
        back="/repertoires"
        backInHistory
        title={data.name}
        subtitle={t(
          `${data.color === 'white' ? 'Blancs' : 'Noirs'} · ${plural(chapters.length, 'chapitre', 'chapitres')} · ${readPct(data.moves)} % vu`,
          `${data.color === 'white' ? 'White' : 'Black'} · ${plural(chapters.length, 'chapter', 'chapters')} · ${readPct(data.moves)}% seen`,
        )}
        menu={menu.items}
      />
      {menu.dialogs}

      <div className="reading-body">
        {/* As in the editor (ChapterBar): the chapter, and Éditer | Lire at the same place. */}
        <div className="chapter-bar reading-bar">
          <select value={chapter?.id ?? ''} onChange={(e) => setParams({ chapter: e.target.value }, { replace: true })} aria-label={t('Chapitre', 'Chapter')}>
            {chapters.map((c, k) => (
              <option key={c.id} value={c.id}>
                {k + 1}. {c.name} ({t(`${readPct(data.moves.filter((m) => m.chapterId === c.id))} %`, `${readPct(data.moves.filter((m) => m.chapterId === c.id))}%`)})
              </option>
            ))}
          </select>
          {/* Quiz on / off (q): without the arrows, my moves played on the board. Off: the moves
              shown, a move of my own played adds a variation. */}
          <label className="quiz-switch" title={t('Mode quiz : sans les flèches, vous jouez vos coups (q)', 'Quiz mode: without the arrows, you play your moves (q)')}>
            <span>{t('Quiz', 'Quiz')}</span>
            <Switch on={quizOn} onChange={toggleQuiz} label={t('Mode quiz', 'Quiz mode')} />
          </label>
          {/* In the bar's bottom margin: the board stays where the editor's is. */}
          <div className="reading-progress" title={t(`${Math.round(100 * progress)} % du chapitre`, `${Math.round(100 * progress)}% of the chapter`)}>
            <span style={{ width: `${100 * progress}%` }} />
          </div>
        </div>
        <div className="reading-board">
          {analysisOn && !quiz && <EvalBar line={engine.lines[0]} orientation={data.color} />}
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
            <div className="line-row">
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
              onPick={pickAlternative}
              open={drafting ? null : openAlts}
              start={t('Début', 'Start')}
            />
            {/* Right of the line: annotate and comment the move on the board; a new variation:
                drop it (✕), save it (✓). */}
            {editMove && editMove.id > 0 && !quiz && editing !== editMove.id && (
              <Menu icon="moreVertical" className="btn-sm line-edit" title={t(`Actions sur ${editMove.san}`, `Actions on ${editMove.san}`)} items={moveActions(editMove)} />
            )}
            {drafting && (
              <>
                <Button size="sm" variant="ghost" icon="close" className="line-edit" title={t('Annuler la variante (Échap)', 'Drop the variation (Esc)')} onClick={() => setDraft(null)} />
                <Button size="sm" variant="primary" icon="check" className="line-edit" title={t('Enregistrer la variante', 'Save the variation')} onClick={saveDraft} disabled={saveLine.isPending} />
              </>
            )}
            </div>
          )}
          {/* The move's own comment (the move is highlighted on the strip above); none: no zone. */}
          {saveLine.error && <p className="error small-text">{saveLine.error.message}</p>}
          {editMove && !quiz && (editing === editMove.id || editMove.id < 0) ? (
            // The move on the board edited: its annotation and comment (as in the editor); an
            // unsaved one: kept with the variation.
            <CommentNote
              key={editMove.id}
              move={editMove}
              editing
              live={editMove.id < 0}
              onEdit={(on) => setEditing(on ? editMove.id : null)}
              onSave={(text) => (editMove.id < 0 ? setNote(-1 - editMove.id, { comment: text }) : edits.setComment.mutate({ m: editMove, comment: text }))}
              onNag={(nag) => (editMove.id < 0 ? setNote(-1 - editMove.id, { nag }) : edits.setNag.mutate({ m: editMove, nag }))}
            />
          ) : empty && !drafting ? (
            <p className="muted">{t('Ce chapitre n’a pas encore de coups : jouez-les sur l’échiquier.', 'This chapter has no moves yet: play them on the board.')}</p>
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
              <p>
                {retry!.misses === 0
                  ? t('✓ Ligne refaite sans erreur !', '✓ Line done again without a mistake!')
                  : t(`Ligne refaite avec ${plural(retry!.misses, 'erreur', 'erreurs')}.`, `Line done again with ${plural(retry!.misses, 'mistake', 'mistakes')}.`)}
              </p>
              <div className="row">
                {!done && <Button variant="primary" icon="chevron" onClick={forward}>{t('Continuer', 'Continue')}</Button>}
                <Button onClick={startRetry}>{t('Refaire', 'Again')}</Button>
              </div>
            </div>
          )}
          {/* At each end of a line: do it again as a quiz (without the arrows). */}
          {step.end && !cur && !retried && !empty && !drafting && (
            <Button className="reading-quiz-offer" icon="target" onClick={startRetry}>
              {t('Refaire cette ligne en quiz', 'Do this line again as a quiz')}
            </Button>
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
        {/* The analysis: the Lichess moves at my level with Stockfish's evaluation (as in the editor). */}
        {analysisOn && !quiz && (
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
            engine={{ byMove: engine.byMove, best: engine.lines[0], lines: engine.lines, depth: engine.depth, maxDepth: engine.maxDepth, onShown: engine.onShown }}
          />
          </div>
        )}
      </div>

      <nav className="reading-nav">
        {/* Not in a quiz: nothing that gives the answer away. */}
        {!quiz && <AnalysisToggle enabled={analysisOn} onToggle={toggleAnalysis} />}
        {/* The same in a new variation: back and on along it (✕ and ✓ right of the line). */}
        {/* From the start again (the chapter's first move; a new variation dropped). */}
        <button
          type="button"
          className="reading-restart"
          onClick={() => {
            // The alternatives chosen forgotten: the strip empty, the main line next.
            setDraft(null);
            setReplay(null);
            setPlayed([]);
            setPinned(null);
            setTries(null);
            setRetry(null);
            restart();
          }}
          disabled={!draft && at === 0 && shownPath.length === 0}
          title={t('Recommencer depuis le début', 'Start again from the beginning')}
          aria-label={t('Recommencer', 'Start again')}
        >
          <Icon name="replay" size={22} />
        </button>
        <button type="button" onClick={back} disabled={draft ? draft.ply === 0 : !canBack} aria-label={t('Précédent', 'Previous')}>
          <Icon name="back" size={26} />
        </button>
        {cur ? (
          // My move to find (quiz): the bulb shows the piece to move, then the flag plays the move.
          cur.hinted || cur.misses >= 2 ? (
            <button type="button" className="primary" onClick={forward} title={t('Jouer le coup (compté comme manqué)', 'Play the move (counted as missed)')} aria-label={t('Solution', 'Solution')}>
              <Icon name="flag" size={24} />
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
          disabled={draft ? draft.ply >= draft.line.length : (done && !nextChapter) || empty}
          aria-label={backTo ? t(`Retour à ${backTo}`, `Back to ${backTo}`) : done && nextChapter && !draft ? t(`Chapitre suivant : ${nextChapter.name}`, `Next chapter: ${nextChapter.name}`) : t('Suivant', 'Next')}
          title={done && nextChapter && !draft ? t(`Chapitre suivant : ${nextChapter.name}`, `Next chapter: ${nextChapter.name}`) : undefined}
          className={backTo ? 'primary reading-backto' : 'primary'}
        >
          {backTo ? (
            <span>{t(`Retour à ${backTo}`, `Back to ${backTo}`)}</span>
          ) : (
            <Icon name="chevron" size={26} />
          )}
        </button>
        )}
      </nav>
    </div>
  );
}
