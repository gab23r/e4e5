/**
 * Lecture (/r/:id/read, ?chapter=<id>): a chapter read move by move with a coach, full screen. The
 * coach goes through the main line, then back to each variation (training/readingScript.ts), and
 * says what is going on: where there are choices, which variation comes next and how often the
 * players of my level play it (Lichess statistics), transpositions, the end of the chapter. The
 * repertoire's own comment of each move is shown under its words.
 */
import { Repertoire, START_FEN, type RepMove } from '@e4e5/core';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import { api, type Me, type StoredMove } from '../api';
import { markRead, readingOf, shareRead } from '../readingProgress';
import { chapterRoot } from '../chapters';
import { Board } from '../components/Board';
import { moveNag } from '../components/Nag';
import { fmt, t } from '../i18n';
import { explorerParams, useSettings } from '../settings';
import { chapterLines, readingScript, type ChapterLine, type Step } from '../training/readingScript';
import { LineStrip } from '../components/LineStrip';
import { Button, Icon, ModeSwitch, PageHeader, plural } from '../ui';
import { useRepertoireMenu } from '../components/RepertoireMenu';
import { useGaps } from '../useGaps';

/** Going to the next chapter: each move shared with the chapter before, replayed this fast. */
const REPLAY_STEP_MS = 250;

/** One of the phrasings, the same for a step every time it is shown. */
const pick = <T,>(seed: number, list: T[]): T => list[seed % list.length]!;

type NagKind = 'brilliant' | 'good' | 'interesting' | 'dubious' | 'mistake' | 'blunder';
/** The annotation of a move (!!, !, !?, ?!, ?, ??), by kind. */
const nagOf = (m: RepMove | undefined) => moveNag(m?.nags)?.kind as NagKind | undefined;

/**
 * The verdict of a position annotation at the end of a line (=, ∞, ±, +−…: PGN NAGs 10-19),
 * from my side: its words, and who it favours (1: me, -1: the opponent, 0: nobody).
 */
function verdict(nags: readonly number[] | null | undefined, color: 'white' | 'black'): { text: string; sign: number } | undefined {
  const n = nags?.find((x) => x >= 10 && x <= 19);
  if (n === undefined) return undefined;
  if (n === 10 || n === 11 || n === 12) return { text: t('Bilan : position égale sur le papier.', 'Verdict: an equal position on paper.'), sign: 0 };
  if (n === 13) return { text: t('Bilan : position floue, tout reste à jouer.', 'Verdict: an unclear position, everything is still to play for.'), sign: 0 };
  const white = n % 2 === 0; // 14, 16, 18: White better; 15, 17, 19: Black better
  const ours = white === (color === 'white');
  const level = n <= 15 ? 0 : n <= 17 ? 1 : 2;
  const text = ours
    ? [t('Bilan : on est légèrement mieux.', 'Verdict: we are slightly better.'), t('Bilan : on est nettement mieux !', 'Verdict: we are clearly better!'), t('Bilan : position gagnante pour nous !', 'Verdict: a winning position for us!')][level]!
    : [t('Bilan : l’adversaire est un peu mieux, restez prudent.', 'Verdict: the opponent is slightly better, stay careful.'), t('Bilan : l’adversaire est nettement mieux, à retravailler.', 'Verdict: the opponent is clearly better, worth working on.'), t('Bilan : position perdue pour nous… à éviter !', 'Verdict: a lost position for us… to avoid!')][level]!;
  return { text, sign: ours ? 1 : -1 };
}

/** Results of the players of my level in a position: games, wins, draws, losses, from my side. */
interface Practice {
  games: number;
  win: number;
  draw: number;
  loss: number;
}

/**
 * How it goes in practice at my level (Lichess statistics of the position), from my side; after
 * a verdict, said against it when the games say otherwise ("Mais en pratique…").
 */
function practiceText(p: Practice, sign: number | undefined, pct: (x: number) => string, seed: number): string | undefined {
  if (p.games < 20) return undefined;
  const score = p.win + p.draw / 2;
  const tilt = score >= 0.56 ? 1 : score <= 0.44 ? -1 : 0;
  const details = t(`${pct(p.win)} de victoires, ${pct(p.draw)} de nulles`, `${pct(p.win)} wins, ${pct(p.draw)} draws`);
  const against = sign !== undefined && sign !== tilt;
  const lead = against ? t('Mais en pratique', 'But in practice') : t('En pratique', 'In practice');
  if (tilt > 0)
    return pick(seed, [
      t(`${lead}, ça vous sourit : à votre niveau, vous marquez ${pct(score)} des points ici (${details}).`, `${lead}, it smiles on you: at your level you score ${pct(score)} of the points here (${details}).`),
      t(`${lead}, les joueurs de votre niveau s’en sortent très bien avec votre camp : ${pct(score)} des points (${details}).`, `${lead}, players of your level do very well with your side: ${pct(score)} of the points (${details}).`),
    ]);
  if (tilt < 0)
    return pick(seed, [
      t(`${lead}, c’est plus dur : à votre niveau, votre camp ne marque que ${pct(score)} des points (${details}).`, `${lead}, it’s harder: at your level your side only scores ${pct(score)} of the points (${details}).`),
      t(`${lead}, l’adversaire a souvent le dessus : ${pct(score)} des points seulement pour vous (${details}).`, `${lead}, the opponent often comes out on top: only ${pct(score)} of the points for you (${details}).`),
    ]);
  return t(`${lead}, c’est équilibré : ${pct(score)} des points pour vous à votre niveau (${details}).`, `${lead}, it’s balanced: ${pct(score)} of the points for you at your level (${details}).`);
}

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
  const [trail, setTrail] = useState<Shown[]>([{ k: 0 }]);
  // Within the chapter's steps (another chapter just opened: its first render still has the old step).
  const at = Math.min(trail.at(-1)!.k, Math.max(0, steps.length - 1));
  /** A fresh start on step `k` (chapter opened, reading resumed, position asked, Recommencer). */
  const setAt = (k: number) => setTrail([{ k }]);
  /** Shows step `k` next. */
  const go = (k: number) => setTrail((h) => (k === h.at(-1)!.k ? h : [...h, { k }]));
  const restart = () => setAt(0);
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
   * Quiz (without the arrows): my moves are not shown, I play them on the board. `quizOn`: the
   * whole reading as a quiz (kept); `retry`: one line done again as a quiz, from its start to its
   * end (offered at each end of a line). In a quiz, the next move of mine on the line is played
   * from the board; the first move of a variation, when mine, is asked (`asking`: its position
   * before is shown). Right, the opponent's reply follows by itself.
   */
  const [quizOn, setQuizOn] = useState(() => localStorage.getItem('readingQuiz') === '1');
  const toggleQuiz = () => {
    localStorage.setItem('readingQuiz', quizOn ? '0' : '1');
    setQuizOn(!quizOn);
    setAsking(null);
  };
  const [retry, setRetry] = useState<{ end: number; misses: number } | null>(null);
  const [asking, setAsking] = useState<{ k: number } | null>(null);
  /** The mistakes on the move asked (`other`: another move of mine played, not a mistake). */
  const [tries, setTries] = useState<{ k: number; misses: number; other?: RepMove } | null>(null);
  const quiz = quizOn || retry !== null;
  useEffect(() => (setAsking(null), setTries(null)), [at, chapter?.id]);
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
  /** Step `k` goes on from the one on the board by one move (the same line). */
  const continues = (k: number) => k !== at && steps[k]!.line.length === step.line.length + 1 && inside(steps[k]!.line, step.line);
  const mineAt = (k: number) => {
    const m = steps[k]?.line.at(-1);
    return !!m && rep.isMyTurn(m.fromFen);
  };
  const retried = retry !== null && !asking && at >= retry.end;
  // The move of mine to find, and the mistakes made on it.
  const contK = nextStep();
  const askedK = asking?.k ?? (quiz && replay === null && !retried && continues(contK) && mineAt(contK) ? contK : null);
  const cur = askedK === null ? null : tries?.k === askedK ? tries : { k: askedK, misses: 0 };
  /** In a quiz, the first move of a variation, when mine, is asked; else the step is shown. */
  const goStep = (k: number) => {
    if (quiz && !continues(k) && mineAt(k) && steps[k]!.line.at(-1) !== step.line.at(-1)) setAsking({ k });
    else go(k);
  };
  const forward = () => {
    // Replaying the moves shared with the chapter before: straight to where it diverges.
    if (replay !== null) {
      go(replay);
      return setReplay(null);
    }
    // The end of the chapter: the next one.
    if (step.say?.kind === 'done') return toNextChapter();
    // Asked: the move is shown (not found).
    if (cur) {
      if (retry) setRetry({ ...retry, misses: retry.misses + 1 });
      return go(cur.k);
    }
    // The line done again: back to the reading.
    if (retry && at >= retry.end) setRetry(null);
    const k = nextStep();
    if (k !== at) goStep(k);
  };
  /** After a move of mine found, the opponent's reply on the line is played by itself. */
  const chain = useRef(false);
  useEffect(() => {
    if (!chain.current) return;
    chain.current = false;
    if (!quiz || step.end) return;
    const k = nextFrom(at);
    if (!continues(k) || mineAt(k)) return;
    const timer = setTimeout(() => go(k), 500);
    return () => clearTimeout(timer);
  }, [at]);
  /** The move of mine asked, played on the board: right, the step is shown; else try again. */
  const answer = (uci: string) => {
    if (!cur) return;
    const move = steps[cur.k]!.line.at(-1)!;
    if (uci === move.uci) {
      chain.current = true;
      go(cur.k);
      return true;
    }
    // Another move of mine here (seen in another variation): not a mistake, the other one is asked.
    const other = rep.movesAt(move.fromFen).find((m) => m.uci === uci);
    if (other) {
      setTries({ ...cur, other });
      return 'retry';
    }
    setTries({ ...cur, misses: cur.misses + 1, other: undefined });
    if (retry) setRetry({ ...retry, misses: retry.misses + 1 });
    return false;
  };
  /** "Refaire en quiz": the line ending here, from its start (where its variation begins). */
  const startRetry = () => {
    let s = 0;
    for (let k = at; k >= 0; k--) {
      const kind = steps[k]!.say?.kind;
      if (kind === 'jump' || kind === 'start') {
        s = k;
        break;
      }
    }
    setRetry({ end: at, misses: 0 });
    // Its first move (the one leading to the variation) is asked when it is mine.
    if (mineAt(s)) setAsking({ k: s });
    else go(s);
  };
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
  // Asked (quiz): the position before the move to find.
  const boardLine = asking ? steps[asking.k]!.line.slice(0, -1) : step.line;
  const stripLine = [pinned, currentLine].find((l) => l && inside(l.path, boardLine)) ?? lines.find((l) => inside(l.path, boardLine));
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
    if (!stripLine) return;
    setAltsPref(null);
    const prefix = [...stripLine.path.slice(0, i), move];
    const line = lines.find((l) => inside(l.path, prefix));
    if (line) goToMove(line, i + 1);
  };
  /**
   * The options of the next move of the strip's line, open by default when it has alternatives
   * (not in a quiz): every move of the position on the board by an arrow (one played there, or
   * tapped below the strip: its line). The chevron of a move opens its options (the board goes
   * back before it) or closes them (`altsPref`: that choice, for that move).
   */
  const [altsPref, setAltsPref] = useState<{ line: ChapterLine; i: number; open: boolean } | null>(null);
  const nextI = boardLine.length;
  const nextMove = stripLine?.path[nextI];
  const hasAlts = !!nextMove && rep.movesAt(nextMove.fromFen).length > 1;
  const wantAlts = altsPref && altsPref.line === stripLine && altsPref.i === nextI ? altsPref.open : !quiz;
  const openAlts = hasAlts && wantAlts ? nextI : null;
  const toggleAlts = (i: number | null) => {
    if (!stripLine) return;
    if (i === null) return setAltsPref({ line: stripLine, i: nextI, open: false });
    setAltsPref({ line: stripLine, i, open: true });
    if (i !== nextI) goToMove(stripLine, i);
  };
  const altMoves = openAlts !== null && stripLine ? rep.movesAt(stripLine.path[openAlts]!.fromFen) : [];
  /** A move played on the board while the options are open: one of them, its line. */
  const playAlt = (uci: string) => {
    const m = altMoves.find((x) => x.uci === uci);
    if (!m || openAlts === null) return false;
    pickAlternative(openAlts, m);
    return true;
  };

  // How often the players of my level play the opponent's move of this step (Lichess statistics).
  const { speed, range } = useSettings();
  const ex = explorerParams(me, speed, range);
  // The options of a move open: how often each is played at my level (the wider, the more played).
  const altsFen = openAlts !== null && stripLine ? stripLine.path[openAlts]!.fromFen : undefined;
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
  const last = step.line.at(-1);
  const asksStats = !!last && !rep.isMyTurn(last.fromFen) && (step.say?.kind === 'jump' || step.say?.kind === 'theirChoice');
  const stats = useQuery({
    queryKey: ['explorer', last?.fromFen, ex.speeds, ex.ratings],
    queryFn: () => api.explorer(last!.fromFen, ex.speeds, ex.ratings),
    enabled: asksStats,
    staleTime: Infinity,
    retry: false,
  });
  const share = (() => {
    const s = stats.data?.data;
    if (!asksStats || !s || !last) return undefined;
    const total = s.white + s.draws + s.black;
    const m = s.moves.find((x) => x.uci === last.uci);
    return total && m ? (m.white + m.draws + m.black) / total : undefined;
  })();
  // At the end of a line: how the players of my level do in its final position.
  const endFen = step.end && last ? last.toFen : undefined;
  const endStats = useQuery({
    queryKey: ['explorer', endFen, ex.speeds, ex.ratings],
    queryFn: () => api.explorer(endFen!, ex.speeds, ex.ratings),
    enabled: !!endFen,
    staleTime: Infinity,
    retry: false,
  });
  const practice = ((): Practice | undefined => {
    const d = endFen ? endStats.data?.data : undefined;
    if (!d) return undefined;
    const games = d.white + d.draws + d.black;
    if (!games) return undefined;
    const mine = data?.color === 'black' ? d.black : d.white;
    const theirs = data?.color === 'black' ? d.white : d.black;
    return { games, win: mine / games, draw: d.draws / games, loss: theirs / games };
  })();
  const pct = (x: number) => t(`${fmt(100 * x, { maximumFractionDigits: x < 0.1 ? 1 : 0 })} %`, `${fmt(100 * x, { maximumFractionDigits: x < 0.1 ? 1 : 0 })}%`);

  /** What the coach says at this step. */
  const words = (() => {
    const s = step.say;
    const i = step.line.length - 1;
    const X = last ? label(last, i) : '';
    const name = chapter?.name ?? '';
    const parts: string[] = [];
    switch (s?.kind) {
      case 'start':
        parts.push(
          pick(at, [
            t(`Bienvenue ! On étudie « ${name} » ensemble. D’abord la ligne principale ; je vous arrête dès qu’il y a des choix.`, `Welcome! Let’s study “${name}” together. The main line first; I’ll stop you whenever there are choices.`),
            t(`C’est parti pour « ${name} » ! On déroule la ligne principale, les variantes viendront ensuite.`, `Here we go with “${name}”! The main line first, the variations come next.`),
            t(`Installez-vous, on ouvre « ${name} ». Suivez-moi sur la ligne principale.`, `Make yourself comfortable, we’re opening “${name}”. Follow me down the main line.`),
          ]),
        );
        break;
      case 'myChoice': {
        const alts = s.alts.map((m) => label(m, i)).join(t(' ou ', ' or '));
        const weak = s.alts.find((m) => ['dubious', 'mistake', 'blunder'].includes(nagOf(m) ?? ''));
        const sharp = s.alts.find((m) => nagOf(m) === 'interesting');
        if (weak) {
          parts.push(t(`Ici, on joue ${X}. On regardera aussi ${label(weak, i)}, mais méfiance : ce n’est pas le plus précis.`, `Here we play ${X}. We’ll also look at ${label(weak, i)}, but beware: it’s not the most accurate.`));
          break;
        }
        if (sharp) {
          parts.push(t(`Ici, on joue ${X}, le choix sûr. Pour les amateurs de sensations, ${label(sharp, i)} viendra plus tard !`, `Here we play ${X}, the safe choice. For thrill-seekers, ${label(sharp, i)} comes later!`));
          break;
        }
        parts.push(
          pick(i, [
            t(`Ici, on joue ${X}. ${alts} se joue aussi : on y reviendra.`, `Here we play ${X}. ${alts} is playable too: we’ll come back to it.`),
            t(`Notre choix : ${X}. Gardez ${alts} dans un coin de la tête, on le regardera plus tard.`, `Our choice: ${X}. Keep ${alts} in mind, we’ll look at it later.`),
            t(`${X}, c’est notre coup principal. Il existe une autre idée (${alts}), patience !`, `${X} is our main move. There’s another idea (${alts}): patience!`),
          ]),
        );
        break;
      }
      case 'theirChoice': {
        const k = s.alts.length;
        const others = k === 1 ? t('l’autre réponse', 'the other reply') : t(`les ${k} autres réponses`, `the ${k} other replies`);
        parts.push(
          share !== undefined
            ? share >= 0.4
              ? t(`${X} : la réponse la plus naturelle, jouée dans ${pct(share)} des parties à votre niveau. On verra ${others} ensuite.`, `${X}: the most natural reply, played in ${pct(share)} of the games at your level. We’ll see ${others} next.`)
              : t(`Votre adversaire a le choix. On commence par ${X} (${pct(share)} des parties), puis on verra ${others}.`, `Your opponent has a choice. We start with ${X} (${pct(share)} of the games), then ${others}.`)
            : pick(i, [
                t(`L’adversaire a plusieurs options : on commence par ${X}, ${others} suivront.`, `The opponent has several options: we start with ${X}, ${others} will follow.`),
                t(`Premier embranchement côté adversaire : ${X} d’abord, ${others} plus tard.`, `A fork on the opponent’s side: ${X} first, ${others} later.`),
              ]),
        );
        break;
      }
      case 'jump': {
        const instead = label(s.instead, i);
        const kind = nagOf(last);
        const p = share !== undefined ? pct(share) : undefined;
        if (s.mine) {
          const byKind: Partial<Record<NagKind, string[]>> = {
            brilliant: [t(`Préparez-vous à un feu d’artifice : ${X} !`, `Get ready for fireworks: ${X}!`), t(`Place au chef-d’œuvre : ${X}. Ouvrez grand les yeux.`, `Here comes the masterpiece: ${X}. Eyes wide open.`)],
            good: [t(`Regardons maintenant ${X} : un coup qui mérite son point d’exclamation !`, `Now let’s look at ${X}: a move that deserves its exclamation mark!`), t(`Autre excellent choix : ${X}. Retenez-le bien.`, `Another excellent choice: ${X}. Remember it well.`)],
            interesting: [t(`Une option plus aventureuse : ${X}. Ça va piquer !`, `A more adventurous option: ${X}. This will sting!`), t(`Pour surprendre l’adversaire : ${X}, plein d’idées.`, `To surprise the opponent: ${X}, full of ideas.`)],
            dubious: [t(`On peut aussi tenter ${X}, même si ce n’est pas le plus précis.`, `We can also try ${X}, even if it’s not the most accurate.`)],
            mistake: [t(`Attention, ${X} est une erreur : voyons pourquoi il vaut mieux jouer ${instead}.`, `Careful, ${X} is a mistake: let’s see why ${instead} is better.`)],
            blunder: [t(`Pour mémoire : ${X} est une gaffe. Voyons ce qu’il ne faut surtout pas faire.`, `For the record: ${X} is a blunder. Let’s see what not to do.`)],
          };
          parts.push(
            pick(
              at,
              (kind && byKind[kind]) ?? [
                t(`Revenons en arrière : au lieu de ${instead}, on peut aussi jouer ${X}.`, `Let’s go back: instead of ${instead}, we can also play ${X}.`),
                t(`Une autre arme pour nous : ${X}, plutôt que ${instead}.`, `Another weapon for us: ${X}, rather than ${instead}.`),
                t(`Et si on jouait ${X} ? Voyons ce que ça donne.`, `What if we played ${X}? Let’s see where it goes.`),
              ],
            ),
          );
        } else if ((kind === 'mistake' || kind === 'blunder') && share !== undefined && share >= 0.15) {
          parts.push(t(`Piège classique : ${X} est une erreur, et pourtant ${p} des joueurs de votre niveau tombent dedans ! Apprenons à la punir.`, `A classic trap: ${X} is a mistake, and yet ${p} of the players of your level fall for it! Let’s learn to punish it.`));
        } else if (kind === 'blunder') {
          parts.push(pick(at, [t(`Et si l’adversaire craquait avec ${X} ? C’est une gaffe : à nous de la punir !`, `What if the opponent cracked with ${X}? It’s a blunder: our job to punish it!`), t(`${X}, la gaffe à ne pas laisser passer. Voyons comment en profiter.`, `${X}, the blunder not to let slip. Let’s see how to cash in.`)]));
        } else if (kind === 'mistake') {
          parts.push(pick(at, [t(`${X} est une erreur${p ? ` (jouée dans ${p} des parties)` : ''}. Voyons comment en profiter.`, `${X} is a mistake${p ? ` (played in ${p} of the games)` : ''}. Let’s see how to take advantage.`), t(`L’adversaire se trompe avec ${X} : soyons prêts à le sanctionner.`, `The opponent goes wrong with ${X}: let’s be ready to punish it.`)]));
        } else if (kind === 'dubious') {
          parts.push(t(`${X} est douteux, mais on le croise en partie${p ? ` (${p} des parties)` : ''}. Il faut savoir y répondre.`, `${X} is dubious, but you’ll meet it in games${p ? ` (${p} of the games)` : ''}. We must know how to answer.`));
        } else if (kind === 'interesting') {
          parts.push(t(`${X} : l’adversaire tente sa chance. Restons concentrés.`, `${X}: the opponent tries their luck. Let’s stay focused.`));
        } else if (kind === 'good' || kind === 'brilliant') {
          parts.push(t(`${X} est la réponse la plus solide de l’adversaire${p ? ` (${p} des parties)` : ''} : attention !`, `${X} is the opponent’s soundest reply${p ? ` (${p} of the games)` : ''}: watch out!`));
        } else if (share !== undefined && share >= 0.3) {
          parts.push(t(`Votre adversaire jouera sûrement ${X} : c’est le choix de ${p} des joueurs de votre niveau. À connaître par cœur !`, `Your opponent will most likely play ${X}: ${p} of the players of your level choose it. Learn it by heart!`));
        } else if (s.big) {
          parts.push(
            pick(at, [
              t(`Analysons maintenant l’autre grande variante : ${X}.`, `Now let’s analyse the other big variation: ${X}.`),
              t(`On attaque un gros morceau : ${X}. Concentration !`, `Here comes a big one: ${X}. Focus!`),
            ]),
          );
        } else if (share !== undefined && share < 0.05) {
          parts.push(t(`Plus rare (${p} des parties), mais mieux vaut être prêt : ${X}.`, `Rarer (${p} of the games), but better be ready: ${X}.`));
        } else {
          // With the statistics, always how often it is played.
          parts.push(
            pick(
              at,
              p
                ? [
                    t(`Revenons en arrière : et si l’adversaire jouait ${X} ? C’est ${p} des parties à votre niveau.`, `Let’s go back: what if the opponent played ${X}? That’s ${p} of the games at your level.`),
                    t(`Regardons maintenant ${X}, joué dans ${p} des parties.`, `Now let’s look at ${X}, played in ${p} of the games.`),
                    t(`Autre réponse possible : ${X} (${p} des parties). Voyons comment on s’en sort.`, `Another possible reply: ${X} (${p} of the games). Let’s see how we handle it.`),
                  ]
                : [
                    t(`Revenons en arrière : et si l’adversaire jouait ${X} ?`, `Let’s go back: what if the opponent played ${X}?`),
                    t(`Regardons maintenant ${X}.`, `Now let’s look at ${X}.`),
                    t(`Autre réponse possible : ${X}. Voyons comment on s’en sort.`, `Another possible reply: ${X}. Let’s see how we handle it.`),
                  ],
            ),
          );
        }
        break;
      }
      case 'transposition':
        parts.push(
          pick(at, [
            t('Tiens, cette position, on la connaît déjà : elle transpose dans une ligne vue plus tôt.', 'Look, we already know this position: it transposes into a line we saw earlier.'),
            t('Transposition ! On retombe sur une position déjà étudiée.', 'Transposition! We’re back in a position we already studied.'),
          ]),
        );
        break;
      case 'done':
        parts.push(
          pick(steps.length, [
            t('Bravo, vous avez fait le tour du chapitre ! Le meilleur moyen de le retenir : le réviser tout de suite.', 'Well done, you went through the whole chapter! The best way to remember it: review it right away.'),
            t('Chapitre terminé ! Vous connaissez maintenant toutes ses lignes… sur le papier. On passe à la pratique ?', 'Chapter done! You now know all its lines… on paper. Shall we practise?'),
          ]),
        );
        break;
    }
    // An annotated move with nothing else to say: the coach reacts to it (or adds a word after
    // the announcement of a choice).
    const kind = nagOf(last);
    if (last && kind && s?.kind !== 'jump' && s?.kind !== 'done') {
      const mine = rep.isMyTurn(last.fromFen);
      const react: Partial<Record<NagKind, string[]>> = mine
        ? {
            brilliant: [t('Un coup brillant ! Celui-là, encadrez-le.', 'A brilliant move! Frame that one.'), t('Magnifique ! C’est le genre de coup qu’on montre aux copains.', 'Magnificent! The kind of move you show your friends.')],
            good: [t('Retenez bien ce coup : c’est la clé de la position.', 'Remember this move well: it’s the key to the position.'), t('Le coup juste ! Bien joué à qui l’a trouvé.', 'The right move! Well done if you found it.'), t('Précis et efficace, notre marque de fabrique.', 'Accurate and effective, our trademark.')],
            interesting: [t('Un coup intéressant, plein d’idées.', 'An interesting move, full of ideas.'), t('On sort des sentiers battus : l’adversaire devra réfléchir.', 'Off the beaten track: the opponent will have to think.')],
            dubious: [t('Un coup un peu douteux… mais jouable.', 'A slightly dubious move… but playable.'), t('Pas le plus précis, mais il a ses arguments.', 'Not the most accurate, but it has its arguments.')],
            mistake: [t('Hmm, ce coup est une erreur : gardez-le en tête pour ne pas le jouer !', 'Hmm, this move is a mistake: keep it in mind so you don’t play it!')],
            blunder: [t('Aïe, c’est une gaffe : surtout ne pas jouer ça en partie !', 'Ouch, that’s a blunder: never play it in a game!')],
          }
        : {
            blunder: [t('Aïe, une gaffe de l’adversaire ! Voyons comment la punir.', 'Ouch, a blunder by the opponent! Let’s see how to punish it.'), t('Ça, c’est une grosse faute : on ne la laisse pas passer !', 'That’s a big mistake: we won’t let it pass!'), t('Cadeau ! L’adversaire vient de se tirer une balle dans le pied.', 'A gift! The opponent just shot themselves in the foot.')],
            mistake: [t('Une erreur de l’adversaire : à nous d’en profiter.', 'A mistake by the opponent: our turn to take advantage.'), t('L’adversaire se trompe. Ouvrez l’œil, il y a quelque chose à prendre.', 'The opponent goes wrong. Keep your eyes open, there’s something to grab.')],
            dubious: [t('Un coup douteux… il faut savoir y répondre.', 'A dubious move… we must know how to answer it.'), t('Pas très convaincant, ce coup. Montrons pourquoi.', 'Not very convincing, this move. Let’s show why.')],
            good: [t('Un bon coup de l’adversaire, attention.', 'A good move by the opponent, watch out.'), t('L’adversaire joue bien : pas de place pour l’approximation.', 'The opponent plays well: no room for sloppiness.')],
            brilliant: [t('Un coup très fort de l’adversaire : restez vigilant !', 'A very strong move by the opponent: stay alert!')],
            interesting: [t('Un coup ambitieux de l’adversaire.', 'An ambitious move by the opponent.'), t('L’adversaire tente un coup de poker.', 'The opponent goes for a gamble.')],
          };
      const list = react[kind];
      if (list) parts.push(pick(at + 1, list));
    }
    // At the end of a line, the verdict of its position annotation (=, ±, +−…).
    const said = step.end && last ? verdict(last.nags, data?.color ?? 'white') : undefined;
    const inPractice = practice ? practiceText(practice, said?.sign, pct, at) : undefined;
    if (step.end === 'main')
      parts.push(
        pick(at, [
          t('C’est la fin de la ligne principale. Regardons maintenant les variantes !', 'That’s the end of the main line. Now let’s look at the variations!'),
          t('Voilà pour la ligne principale. Place aux variantes.', 'So much for the main line. On to the variations.'),
        ]),
      );
    else if (step.end === 'line' && s?.kind !== 'done')
      parts.push(pick(at, [t('Fin de cette variante.', 'End of this variation.'), t('Et voilà pour cette ligne.', 'And that’s it for this line.'), t('Cette variante est bouclée.', 'This variation is wrapped up.')]));
    if (said) parts.push(said.text);
    if (inPractice) parts.push(inPractice);
    return parts.join(' ');
  })();

  // The repertoire's own comment of the move (PGN): said instead of the coach's words, not after them.
  // Replaying the moves shared with the chapter before: the coach says nothing.
  const comment = replay === null && step.say?.kind !== 'done' && last?.comment ? last.comment : undefined;
  const said = comment || replay !== null ? undefined : words;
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
      if (e.key === 'ArrowRight' || e.key === ' ') (e.preventDefault(), forward());
      if (e.key === 'ArrowLeft') (e.preventDefault(), back());
      if (e.key === 'q') toggleQuiz();
      if (e.key === 'Escape') navigate(exit, { replace: true });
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
    extra: [{ label: t('Recommencer depuis le début', 'Start again from the beginning'), onClick: restart }],
  });
  if (isLoading) return <div className="reading"><p className="muted">{t('Chargement…', 'Loading…')}</p></div>;
  if (error || !data) return <div className="reading"><p className="error">{t('Impossible de charger le répertoire.', 'Could not load the repertoire.')}</p></div>;

  // Asked: the position before the move to find.
  const before = asking ? steps[asking.k]!.line.slice(0, -1) : undefined;
  const fen = before ? (before.at(-1)?.toFen ?? root) : (last?.toFen ?? root);
  const boardLast = before ? before.at(-1) : last;
  const empty = steps.length <= 2;
  // The next move of the script, outlined on the board (where the reading goes).
  // The next step shown (the one Suivant goes to).
  const next = steps[nextStep()]?.line;
  const ahead = next && next.length === step.line.length + 1 && next.slice(0, -1).every((m, k) => m === step.line[k]) ? next.at(-1) : undefined;
  const arrow = (m: RepMove): DrawShape => ({ orig: m.uci.slice(0, 2) as Key, dest: m.uci.slice(2, 4) as Key, brush: 'repertoire' });
  // In a quiz: no arrow, but the answer after two mistakes.
  const answerMove = cur ? steps[cur.k]!.line.at(-1)! : undefined;
  // The options of a move open (line strip): every move of the position, by an arrow.
  const shapes: DrawShape[] =
    openAlts !== null ? altMoves.map((m) => ({ ...arrow(m), modifiers: { lineWidth: Math.max(4, Math.round(4 + 12 * altShare(m.uci))) } })) : answerMove ? (cur!.misses >= 2 ? [arrow(answerMove)] : []) : ahead && !quiz ? [arrow(ahead)] : [];
  const quizWords = cur
    ? cur.other
      ? t(`${cur.other.san} est aussi dans le répertoire, on le verra dans une autre variante. Ici, on joue un autre coup.`, `${cur.other.san} is in the repertoire too, we’ll see it in another variation. Here we play another move.`)
      : cur.misses === 0
        ? t('À vous : quel coup jouez-vous ici ?', 'Your turn: what do you play here?')
        : cur.misses === 1
          ? t('Pas tout à fait… essayez encore.', 'Not quite… try again.')
          : t('La flèche vous montre le coup : jouez-le.', 'The arrow shows you the move: play it.')
    : undefined;
  const done = step.say?.kind === 'done';
  // Share of the moves read, the repertoire's (all chapters) and each chapter's.
  const reading = readingOf(id);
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
          <ModeSwitch mode="read" edit={exit} read={`/r/${id}/read${chapter ? `?chapter=${chapter.id}` : ''}`} />
          {/* In the bar's bottom margin: the board stays where the editor's is. */}
          <div className="reading-progress" title={t(`${Math.round((100 * at) / Math.max(1, steps.length - 1))} % du chapitre`, `${Math.round((100 * at) / Math.max(1, steps.length - 1))}% of the chapter`)}>
            <span style={{ width: `${(100 * at) / Math.max(1, steps.length - 1)}%` }} />
          </div>
        </div>
        <div className="reading-board">
          <Board fen={fen} orientation={data.color} lastMove={boardLast?.uci} lastMoveNags={boardLast?.nags} shapes={shapes} onMove={openAlts !== null ? playAlt : cur ? answer : undefined} />
        </div>

        <div
          className="reading-text panel"
          onTouchStart={(e) => setTouchX(e.touches[0]!.clientX)}
          onTouchEnd={(e) => {
            if (touchX === null) return;
            const dx = e.changedTouches[0]!.clientX - touchX;
            if (dx < -50) forward();
            if (dx > 50) back();
            setTouchX(null);
          }}
        >
          {/* The line as a strip of moves: slide it to move along the line, ▾ for the alternatives. */}
          {stripLine && (
            <LineStrip
              line={stripLine.path}
              ply={boardLine.length}
              label={(m, i) => label(m, i).replace(/^(\d+[.…]) /, '$1')}
              alternatives={(i) => rep.movesAt(stripLine.path[i]!.fromFen).filter((m) => m.uci !== stripLine.path[i]!.uci)}
              moveNumber={(i) => {
                const ply = rootPly + i;
                return ply % 2 === 0 ? `${ply / 2 + 1}.` : `${(ply + 1) / 2}…`;
              }}
              onGoTo={(p) => goToMove(stripLine, p)}
              onPick={pickAlternative}
              open={openAlts}
              onOpen={toggleAlts}
              start={t('Début', 'Start')}
              hideAfter={quiz ? boardLine.length : undefined}
            />
          )}
          {/* The coach's words on the whole width (the move is highlighted on the strip above). */}
          {empty ? (
            <p className="muted">{t('Ce chapitre n’a pas encore de coups.', 'This chapter has no moves yet.')}</p>
          ) : asking ? null : (
            (said || comment) && (
              <div className="coach" key={at}>
                <div className="coach-bubble">
                  {said && <p>{said}</p>}
                  {/* The repertoire's own comment of the move, in the coach's voice. */}
                  {comment && <p className="coach-comment">{comment}</p>}
                </div>
              </div>
            )
          )}
          {/* In a quiz: the move to find (after the coach's words on the move before, if any). */}
          {quizWords && (
            <div className="coach" key={`q${cur!.k}`}>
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
          {step.end && !cur && !retried && !empty && (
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
      </div>

      <nav className="reading-nav">
        <button type="button" onClick={back} disabled={!canBack} aria-label={t('Précédent', 'Previous')}>
          <Icon name="back" size={26} />
        </button>
        {/* The whole reading as a quiz (without the arrows: my moves played on the board). */}
        <button
          type="button"
          className={`reading-skip reading-quiz${quizOn ? ' on' : ''}`}
          onClick={toggleQuiz}
          aria-pressed={quizOn}
          title={t('Mode quiz : sans les flèches, vous jouez vos coups (q)', 'Quiz mode: without the arrows, you play your moves (q)')}
        >
          <Icon name="target" size={20} />
          {t('Quiz', 'Quiz')}
        </button>
        <button
          type="button"
          className="primary"
          onClick={forward}
          disabled={(done && !nextChapter) || empty}
          aria-label={done && nextChapter ? t(`Chapitre suivant : ${nextChapter.name}`, `Next chapter: ${nextChapter.name}`) : t('Suivant', 'Next')}
          title={done && nextChapter ? t(`Chapitre suivant : ${nextChapter.name}`, `Next chapter: ${nextChapter.name}`) : undefined}
        >
          <Icon name="chevron" size={26} />
        </button>
      </nav>
    </div>
  );
}
