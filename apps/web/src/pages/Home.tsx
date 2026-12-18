/**
 * Accueil: what to do today at a glance. The day's training (series of days, what is left), the
 * repertoires to review, my training mistakes to review (one at a time), the missing move of the day, and my
 * activity over the last weeks. Without any repertoire: what the app does and how to start.
 */
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api, type Gap, type Me, type RepertoireSummary, type ReviewError, type TrainingSummary } from '../api';
import { BotAvatar, botColor } from '../components/BotAvatar';
import { MiniBoard } from '../components/MiniBoard';
import { Board } from '../components/Board';
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import { San } from '../components/Nag';
import { SwipeRow } from '../components/SwipeRow';
import { ProgressChart } from '../components/ProgressChart';
import { cardsQuery } from '../offline/reviews';
import { chapterForPosition, chapterRoot, playLine } from '../chapters';
import { lastReading, readingOf } from '../readingProgress';
import { lineMoves, lineProgress, linesInOrder, linesToStudy, nextUnread, todaysLines, type ChosenLine, type StudyLine } from '../newLine';
import { GOALS, pathTo, playUci, Repertoire, START_FEN } from '@mansuba/core';
import { goalName } from '../training/GoalPanel';
import { moveText } from '../chessText';
import { fmt, lang, t } from '../i18n';
import { trainingToDo, useTrainingSummary } from '../useTrainingSummary';
import { useGaps } from '../useGaps';
import { BOTS, useOpponent } from '../opponent';
import { useSettings } from '../settings';
import { Button, Icon, plural } from '../ui';
import { DAY, dayOf, streakOf, useAnswers, WEEKS } from '../activity';


export function Home({ me }: { me: Me }) {
  const reps = useQuery({ queryKey: ['repertoires'], queryFn: api.repertoires });
  const summary = useTrainingSummary(me);
  const gaps = useGaps(me, (reps.data?.length ?? 0) > 0);
  const { since, answers } = useAnswers();

  if (reps.isLoading) return <p className="muted">{t('Chargement…', 'Loading…')}</p>;
  if (!reps.data?.length) return <Welcome />;

  const active = (summary.data ?? []).filter((s) => s.active);
  const due = active.reduce((n, s) => n + s.due, 0);
  // New moves of the goal to learn.
  const fresh = trainingToDo(active) - due;
  const byId = new Map(reps.data.map((r) => [r.id, r]));
  const missing = [...(gaps.data?.white?.gaps ?? []), ...(gaps.data?.black?.gaps ?? [])].filter((g) => g.repertoireId && g.move).sort((a, b) => b.prob - a.prob);

  return (
    <div className="home stack">
      <Progress due={due} fresh={fresh} answers={answers.data} loading={!summary.data} />
      <NewLine reps={reps.data} gaps={gaps.data} />
      <PlayCard me={me} />
      <ToReview reps={reps.data} summary={summary.data} />
      <div className="home-grid">
        <ErrorDeck reps={byId} />
        {missing.length > 0 && <GapDeck gaps={missing} reps={byId} />}
      </div>
      {answers.data && <Activity answers={answers.data} since={since} />}
    </div>
  );
}

/**
 * "Lignes à étudier aujourd'hui": the three lines not read yet (Apprendre) met most often in
 * practice at my level, in different chapters (newLine.ts: the opponent's move's frequency, from
 * the gap report: my Elo, my speeds); one tapped opens the reading just before its first move not
 * read. Statistics not there yet: "Continuer de lire".
 */
function NewLine({ reps, gaps }: { reps: RepertoireSummary[]; gaps: Awaited<ReturnType<typeof api.gaps>> | undefined }) {
  const active = reps.filter((r) => r.active);
  const details = useQueries({ queries: active.map((r) => ({ queryKey: ['repertoire', r.id], queryFn: () => api.repertoire(r.id) })) });
  const version = details.map((q) => q.dataUpdatedAt).join();
  /** Lines put aside (×): their moves (to the end of the line), never offered again; the variations from them still are. */
  const [ignored, setIgnored] = useState<number[]>(() => savedJson<number[]>(STUDY_IGNORED_KEY) ?? []);
  const today = dayOf(Date.now());
  // The order of the lines (Paramètres): most played at my level (needs the statistics), or the PGN's.
  const { learnOrder } = useSettings();
  const ready = (learnOrder === 'repertoire' || !!gaps) && details.every((q) => q.data);
  const lines = useMemo(() => {
    const ds = details.flatMap((q) => (q.data ? [q.data] : []));
    const skip = new Set(ignored);
    const reach = (color: 'white' | 'black') => gaps?.[color]?.reach;
    const read = (id: string) => readingOf(id).read;
    const candidates = learnOrder === 'repertoire' ? linesInOrder(ds, reach, read, skip) : linesToStudy(ds, reach, read, Infinity, skip);
    // Today's choice, kept for the day (made again when the order changes).
    const kept = savedJson<{ day: number; order?: string; lines: ChosenLine[] }>(STUDY_TODAY_KEY);
    const keptLines = kept && kept.order === learnOrder ? { ...kept, lines: kept.lines.filter((l) => !skip.has(l.moveId)) } : null;
    const result = todaysLines(ds, keptLines, today, candidates);
    // Kept once everything is known (not an empty choice while the statistics load).
    if (ready) localStorage.setItem(STUDY_TODAY_KEY, JSON.stringify({ day: today, order: learnOrder, lines: result.chosen }));
    return result.lines;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, gaps, ignored, today, ready, learnOrder]);
  // The lines most played first: they follow the opponent's most frequent moves (else the PGN's main ones).
  const probsOf = (color: 'white' | 'black') => (learnOrder === 'frequency' ? gaps?.[color]?.reach : undefined);
  const putAside = (l: StudyLine) => {
    const next = [...ignored, ...lineMoves(l.rep, l.move, l.reply, probsOf(l.rep.color)).map((m) => m.id)].slice(-2000);
    localStorage.setItem(STUDY_IGNORED_KEY, JSON.stringify(next));
    setIgnored(next);
  };
  if (!lines.length) return <ContinueReading reps={reps} />;
  return (
    <section className="stack">
      <h3 className="home-head-title">{t('Lignes à étudier aujourd’hui', 'Lines to study today')}</h3>
      <div className="study-lines">
        {lines.map((l) => (
          <StudyLineRow key={l.move.id} line={l} probs={probsOf(l.rep.color)} onIgnore={() => putAside(l)} />
        ))}
      </div>
    </section>
  );
}

/** localStorage: today's lines to study (kept until the next day), and the lines put aside. */
// (v5: lines along the opponent's most frequent moves; the choice made before is made again.)
const STUDY_TODAY_KEY = 'studyLinesToday5';
const STUDY_IGNORED_KEY = 'studyLinesIgnored';
function savedJson<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null;
  } catch {
    return null;
  }
}

/** One line to study: the position before its first move not read (arrow), its chapter and repertoire, how often it comes up (its moves on hover). */
/** `probs` (the lines most played first): the line follows the opponent's most frequent moves. */
function StudyLineRow({ line: { rep, move, reply, p }, probs, onIgnore }: { line: StudyLine; probs?: Record<string, number>; onIgnore: () => void }) {
  const chapter = rep.chapters.find((c) => c.id === move.chapterId)!;
  const root = chapterRoot(chapter);
  const graph = new Repertoire(rep.color, rep.moves.filter((m) => m.chapterId === chapter.id));
  // The line up to the move to study, and the opponent's reply giving its frequency (after a move of mine).
  const line = [...(pathTo(graph, move.fromFen, root) ?? []), move, ...(reply ? [reply] : [])];
  // Move numbers from the chapter's start (a chapter may start later in the game).
  const f = chapter.startFen?.split(' ');
  const firstPly = f ? 2 * ((Number(f[5]) || 1) - 1) + (f[1] === 'b' ? 1 : 0) : 0;
  const text = line
    .map((m, i) => {
      const ply = firstPly + i;
      return ply % 2 === 0 ? `${ply / 2 + 1}.${m.san}` : i === 0 ? `${(ply + 1) / 2}…${m.san}` : m.san;
    })
    .join(' ');
  const pct = 100 * p >= 1 ? `${Math.round(100 * p)}` : (100 * p).toFixed(1).replace('.', lang === 'fr' ? ',' : '.');
  // How far the line is studied (its moves read, to its end); opened on its next move not read.
  const readIds = readingOf(rep.id).read;
  const progress = lineProgress(rep, move, readIds, reply, probs);
  const next = nextUnread(rep, move, readIds, reply, probs);
  const done = progress >= 1;
  // Opened on its next move not read, the reading following this line (through the frequent reply,
  // not the PGN's main move there): ?line= up to it, ?via= the whole line.
  const before = pathTo(graph, move.fromFen, root) ?? [];
  const whole = [...before, ...lineMoves(rep, move, reply, probs)];
  const upTo = whole.slice(0, Math.max(0, whole.indexOf(next)));
  const ucisOf = (ms: { uci: string }[]) => ms.map((m) => m.uci).join(',');
  return (
    <Link
      to={`/r/${rep.id}?${new URLSearchParams({ chapter: chapter.id, fen: root, line: ucisOf(upTo), via: ucisOf(whole) })}`}
      className={`card study-line${done ? ' done' : ''}`}
      title={done ? t('Ligne étudiée : la relire', 'Line studied: read it again') : t('Étudier cette ligne', 'Study this line')}
    >
      <MiniBoard fen={move.fromFen} orientation={rep.color} arrows={[{ uci: move.uci, kind: 'repertoire' }]} />
      <span className="study-line-text">
        {/* The chapter, the repertoire below it (smaller, greyed; once when they have the same name). */}
        <strong title={text}>{chapter.name}</strong>
        {chapter.name !== rep.name && <span className="study-line-rep">{rep.name}</span>}
        {/* How often it comes up (unknown without statistics: not said). */}
        {p > 0 && (
          <span className="muted small-text">
            {rep.color === 'white'
              ? t(`Dans ${pct} % de vos parties avec les Blancs`, `In ${pct}% of your games with White`)
              : t(`Dans ${pct} % de vos parties avec les Noirs`, `In ${pct}% of your games with Black`)}
          </span>
        )}
        {/* Its progress: the button filled in green as far as it is read (as in Répertoires). */}
        <span className="btn btn-sm rep-read study-line-go" style={{ '--read': `${100 * progress}%` } as CSSProperties}>
          {done ? <Icon name="check" size={16} /> : <Icon name="nextUnread" size={18} />}
          {done ? t('Étudiée', 'Studied') : progress > 0 ? t(`Étudier · ${Math.floor(100 * progress)} %`, `Study · ${Math.floor(100 * progress)}%`) : t('Étudier', 'Study')}
        </span>
      </span>
      {/* Put aside: another line comes instead. */}
      <button
        type="button"
        className="study-line-ignore"
        title={t('Ignorer cette ligne', 'Ignore this line')}
        aria-label={t('Ignorer cette ligne', 'Ignore this line')}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onIgnore();
        }}
      >
        <Icon name="close" size={16} />
      </button>
    </Link>
  );
}

/**
 * "Continuer de lire": the repertoire read last (not finished), on the position where the reading
 * stopped (its thumbnail), opened there (the reading goes on with the last line read in its chapter).
 */
function ContinueReading({ reps }: { reps: RepertoireSummary[] }) {
  const last = lastReading();
  const rep = last && reps.find((r) => r.id === last.repertoireId);
  const chapter = rep?.chapters?.find((c) => c.id === last!.chapterId);
  if (!last || !rep || !chapter) return null;
  const root = chapterRoot(chapter);
  const line = playLine(root, last.line);
  const fen = line.at(-1)?.toFen ?? root;
  const moveNumber = (i: number) => (i % 2 === 0 ? `${i / 2 + 1}.` : `${(i + 1) / 2}…`);
  // The last move read (numbered from the chapter's start: a chapter starting later counts from it).
  const lastMove = line.length ? `${moveNumber(line.length - 1)} ${line.at(-1)!.san}` : t('Position de départ', 'Starting position');
  const several = (rep.chapters?.length ?? 0) > 1;
  return (
    <section className="stack">
      <h3 className="home-head-title">{t('Continuer de lire', 'Keep reading')}</h3>
      <Link to={`/r/${rep.id}?chapter=${chapter.id}`} className="card continue-reading" title={t('Reprendre la lecture là où vous l’avez laissée', 'Go on with the reading where you left it')}>
        <MiniBoard fen={fen} orientation={rep.color} arrows={line.length ? [{ uci: line.at(-1)!.uci, kind: 'repertoire' }] : []} />
        <span className="continue-reading-text">
          <strong>{rep.name}</strong>
          {several && <span className="muted small-text">{chapter.name}</span>}
          <span className="small-text">{t(`Arrêté après ${lastMove}`, `Stopped after ${lastMove}`)}</span>
          <span className="continue-reading-bar" title={t(`${Math.max(1, Math.floor(100 * last.share))} % lu`, `${Math.max(1, Math.floor(100 * last.share))}% read`)}>
            <span style={{ width: `${100 * last.share}%` }} />
          </span>
          <span className="btn btn-sm btn-primary continue-reading-go">
            <Icon name="play" size={15} /> {t('Reprendre', 'Go on')}
          </span>
        </span>
      </Link>
    </section>
  );
}

/**
 * What is left to do, the zero counts left out: "3 coups à revoir et 2 nouveaux coups
 * aujourd'hui." (long) or "3 à revoir · 2 nouveaux" (short). `fresh`: new moves left to learn today.
 */
export function todo(due: number, fresh: number, form: 'long' | 'short'): string {
  const long = form === 'long';
  const parts = [
    due > 0 && (long ? t(`${plural(due, 'coup', 'coups')} à revoir`, `${plural(due, 'move', 'moves')} to review`) : t(`${fmt(due)} à revoir`, `${fmt(due)} due`)),
    fresh > 0 &&
      (long
        ? t(plural(fresh, 'nouveau coup', 'nouveaux coups'), plural(fresh, 'new move', 'new moves'))
        : t(plural(fresh, 'nouveau', 'nouveaux'), `${fmt(fresh)} new`)),
  ].filter(Boolean);
  return long ? `${parts.join(t(' et ', ' and '))}${t(' aujourd’hui.', ' today.')}` : parts.join(' · ');
}

/**
 * The progress that keeps going up: the moves learnt (one at least answered once), what this
 * week added, their curve over the last weeks; the days in a row and today's answers; the button
 * to go on training.
 */
function Progress({ due, fresh, answers, loading }: { due: number; fresh: number; answers?: { at: number; ok: boolean }[]; loading: boolean }) {
  const cards = useQuery(cardsQuery);
  const today = dayOf(Date.now());
  const learnt = (cards.data ?? []).map((c) => Date.parse(c.createdAt)).filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  const total = learnt.length;
  const thisWeek = learnt.filter((x) => x >= today - 6 * DAY).length;
  const doneToday = (answers ?? []).filter((a) => a.at >= today).length;
  const streak = streakOf(answers ?? []);
  const left = due + fresh;
  const review = loading || left > 0;
  // The curve: moves learnt at the end of each of the last 56 days.
  const points = useMemo(() => {
    const out: { day: number; value: number }[] = [];
    let i = 0;
    for (let d = today - 55 * DAY; d <= today; d = dayOf(d + DAY * 1.5)) {
      while (i < learnt.length && learnt[i]! < d + DAY) i++;
      out.push({ day: d, value: i });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards.data, today]);
  return (
    <section className="home-progress">
      <div className="home-progress-head">
        <span className="home-progress-label">{t('Coups appris', 'Moves learnt')}</span>
        <span className="home-progress-value">{cards.data ? fmt(total) : '…'}</span>
        {thisWeek > 0 && <span className="home-progress-delta">{t(`+${fmt(thisWeek)} cette semaine`, `+${fmt(thisWeek)} this week`)}</span>}
      </div>
      {cards.data && total > 0 && <ProgressChart points={points} label={t('Coups appris', 'Moves learnt')} />}
      {/* Today: the new moves left to learn (daily limit), and the moves due. */}
      {!loading && (
        <div className="home-today-counts">
          <div className={`home-count${fresh > 0 ? ' on' : ''}`}>
            <strong>{fmt(fresh)}</strong>
            <span>{t(fresh > 1 ? 'nouveaux coups à apprendre' : 'nouveau coup à apprendre', fresh === 1 ? 'new move to learn' : 'new moves to learn')}</span>
          </div>
          <div className={`home-count${due > 0 ? ' on' : ''}`}>
            <strong>{fmt(due)}</strong>
            <span>{t(due > 1 ? 'coups à revoir' : 'coup à revoir', due === 1 ? 'move to review' : 'moves to review')}</span>
          </div>
        </div>
      )}
      <div className="home-progress-foot">
        <div className="home-progress-stats">
          <span className={`home-progress-stat ${streak > 0 ? 'on' : ''}`}>
            <strong>{fmt(streak)}</strong> {t(streak > 1 ? 'jours d’affilée' : 'jour d’affilée', streak === 1 ? 'day in a row' : 'days in a row')}
          </span>
          <span className="home-progress-stat">
            <strong>{fmt(doneToday)}</strong> {t(doneToday > 1 ? 'réponses aujourd’hui' : 'réponse aujourd’hui', doneToday === 1 ? 'answer today' : 'answers today')}
          </span>
        </div>
        {/* The target trains (review), the triangle plays a game against a bot. */}
        <Button variant="primary" icon={review ? 'target' : 'play'} to={review ? '/train' : '/train?mode=test'}>
          {review ? (left > 0 ? t(`S’entraîner · ${plural(left, 'coup', 'coups')}`, `Train · ${plural(left, 'move', 'moves')}`) : t('S’entraîner', 'Train')) : t('Jouer une partie', 'Play a game')}
        </Button>
      </div>
    </section>
  );
}

/**
 * "Se tester" as a game: against a fictional player (of my level, or the one chosen), who plays
 * the most frequent moves of its level, on what I have learnt, without help. A tap on the player
 * opens the others, to choose one (or the one of my level again).
 */
export function PlayCard({ me, compact = false, to = '/train?mode=test' }: { me: Me; compact?: boolean; /** Where Défier goes (a repertoire chosen: its game). */ to?: string }) {
  const { name, elo, chosen } = useOpponent(me);
  const { setBot } = useSettings();
  const [picking, setPicking] = useState(false);
  const pick = (bot: string | null) => {
    setBot(bot);
    setPicking(false);
  };
  return (
    // Compact (the training's screen): one row, the avatar smaller, "Défier" on the right.
    <div className={`play-card${compact ? ' compact' : ''}`} style={{ '--bot': botColor(name) } as CSSProperties}>
      <div className="play-card-main">
        <button type="button" className="play-card-who" onClick={() => setPicking(!picking)} aria-expanded={picking} title={t('Changer d’adversaire', 'Change opponent')}>
          <BotAvatar name={name} size={compact ? 44 : 72} />
          <span className="play-card-text">
            <strong className="play-card-name">
              {name} <span className="opponent-elo">{elo}</span>
              <span className={`play-card-switch ${picking ? 'open' : ''}`}><Icon name="chevron" size={16} /></span>
            </strong>
            <span className="play-card-sub">{chosen ? t('Choisi par vous', 'Your pick') : t('À votre niveau', 'At your level')}</span>
          </span>
        </button>
        <Link to={to} className="btn btn-primary btn-lg play-card-cta">
          <Icon name="play" size={18} />
          {compact ? t('Défier', 'Play') : t(`Défier ${name}`, `Challenge ${name}`)}
        </Link>
      </div>
      {picking && (
        <div
          className="bot-picker"
          // Opened: the current opponent in view (the row scrolls sideways on phones).
          ref={(el) => el?.querySelector('.bot-option.on')?.scrollIntoView({ inline: 'center', block: 'nearest' })}
          role="listbox" aria-label={t('Adversaires', 'Opponents')}>
          <button type="button" role="option" aria-selected={!chosen} className={`bot-option auto ${!chosen ? 'on' : ''}`} onClick={() => pick(null)}>
            <span className="bot-auto-mark">A</span>
            <span className="bot-option-name">{t('Auto', 'Auto')}</span>
            <span className="bot-option-elo">{t('votre niveau', 'your level')}</span>
          </button>
          {BOTS.map((b) => (
            <button
              key={b.name}
              type="button"
              role="option"
              aria-selected={chosen && b.name === name}
              className={`bot-option ${chosen && b.name === name ? 'on' : ''}`}
              style={{ '--bot': botColor(b.name) } as CSSProperties}
              onClick={() => pick(b.name)}
            >
              <BotAvatar name={b.name} size={52} />
              <span className="bot-option-name">{b.name}</span>
              <span className="bot-option-elo">{b.elo}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** The active repertoires with something to train today, the most first; the others after. */
function ToReview({ reps, summary }: { reps: RepertoireSummary[]; summary: TrainingSummary[] | undefined }) {
  const counts = new Map((summary ?? []).map((s) => [s.repertoireId, s]));
  const list = reps
    .filter((r) => r.active)
    .sort((a, b) => (counts.get(b.id)?.toDo ?? 0) - (counts.get(a.id)?.toDo ?? 0) || a.name.localeCompare(b.name, lang));
  if (!list.length) return null;
  return (
    <section className="stack">
      <div className="home-head">
        <h3>{t('À réviser', 'To review')}</h3>
      </div>
      <div className="home-carousel">
        {list.map((r) => {
          const c = counts.get(r.id);
          const arrows = (r.branches ?? []).map((uci) => ({ uci, kind: 'repertoire' as const }));
          return (
            <Link key={r.id} to={`/r/${r.id}/train`} className="home-rep">
              <MiniBoard fen={r.trunkFen ?? START_FEN} orientation={r.color} arrows={arrows} />
              <strong className="home-rep-name">
                <span className={`dot inline ${r.color}`} /> {r.name}
              </strong>
              <span className="small-text">
                {!c ? (
                  <span className="muted">…</span>
                ) : c.toDo > 0 ? (
                  <span className="badge warn">{todo(c.due, c.newMoves, 'short')}</span>
                ) : (
                  <span className="muted">{t(`À jour · vu à ${Math.round(100 * c.seen)} %`, `Up to date · ${Math.round(100 * c.seen)}% seen`)}</span>
                )}
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

/** Items put off ("plus tard") until the app is closed, per deck. */
const laterSaved = (key: string): string[] => {
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? '[]') as string[];
  } catch {
    return [];
  }
};

/**
 * A deck of cards shown one at a time, in the given order. Swiped to the `dismiss` side, the item
 * is dismissed (`onIgnore`); with a `laterKey`, to the other side, put off until later (this
 * session); then the next one comes.
 */
function Deck<T>({
  title,
  aside,
  items,
  id,
  laterKey,
  onIgnore,
  dismiss = { label: t('Ignorer', 'Ignore'), side: 'right' },
  render,
  empty,
  below,
}: {
  title: string;
  /** Shown when there is nothing at all (none put off either). */
  empty?: ReactNode;
  aside?: ReactNode;
  items: T[];
  id: (item: T) => string;
  /** sessionStorage key of the items put off; none: no "later". */
  laterKey?: string;
  onIgnore: (item: T) => Promise<unknown>;
  /** The dismissing action: its label and the side it is swiped to. */
  dismiss?: { label: string; side: 'left' | 'right' };
  /** `dismiss`: the item done with (as swiped to the dismissing side). */
  render: (item: T, dismiss: () => void) => ReactNode;
  /** Under the card shown and its buttons (e.g. the analysis of its position). */
  below?: (item: T) => ReactNode;
}) {
  const [later, setLater] = useState<string[]>(() => (laterKey ? laterSaved(laterKey) : []));
  /** Ignored here, hidden at once (until the list is computed again). */
  const [ignored, setIgnored] = useState<Set<string>>(new Set());
  const left = items.filter((x) => !ignored.has(id(x)));
  const item = left.find((x) => !later.includes(id(x)));
  const putOff = (x: T) => {
    if (!laterKey) return;
    const next = [...later.filter((k) => k !== id(x)), id(x)];
    sessionStorage.setItem(laterKey, JSON.stringify(next));
    setLater(next);
  };
  const ignore = async (x: T) => {
    setIgnored((s) => new Set(s).add(id(x)));
    await onIgnore(x);
  };
  const putOffCount = left.filter((x) => later.includes(id(x))).length;
  const dismissSide = (x: T) => ({ label: dismiss.label, action: () => ignore(x) });
  const laterSide = (x: T) => ({ label: t('Plus tard', 'Later'), action: () => putOff(x) });
  return (
    <section className="stack">
      <div className="home-head">
        <h3>{title}</h3>
        {aside}
      </div>
      {item ? (
        <>
          <SwipeRow key={id(item)} {...{ [dismiss.side]: dismissSide(item), ...(laterKey ? { [dismiss.side === 'left' ? 'right' : 'left']: laterSide(item) } : {}) }}>
            {render(item, () => void ignore(item))}
          </SwipeRow>
          <div className="gap-deck-foot">
            <span className="muted small-text gap-deck-hint">
              {laterKey
                ? dismiss.side === 'right'
                  ? t(`Glissez à gauche : plus tard · à droite : ${dismiss.label.toLowerCase()}`, `Swipe left: later · right: ${dismiss.label.toLowerCase()}`)
                  : t(`Glissez à gauche : ${dismiss.label.toLowerCase()} · à droite : plus tard`, `Swipe left: ${dismiss.label.toLowerCase()} · right: later`)
                : dismiss.side === 'left'
                  ? t(`Glissez à gauche : ${dismiss.label.toLowerCase()}`, `Swipe left: ${dismiss.label.toLowerCase()}`)
                  : t(`Glissez à droite : ${dismiss.label.toLowerCase()}`, `Swipe right: ${dismiss.label.toLowerCase()}`)}
            </span>
            <span className="gap-deck-buttons">
              {laterKey && <Button size="sm" variant="ghost" onClick={() => putOff(item)}>{t('Plus tard', 'Later')}</Button>}
              <Button size="sm" variant="ghost" onClick={() => void ignore(item)}>{dismiss.label}</Button>
            </span>
          </div>
          {below?.(item)}
        </>
      ) : !left.length && empty ? (
        empty
      ) : (
        <p className="muted">
          {t('Plus de position pour l’instant.', 'No more position for now.')}{' '}
          {putOffCount > 0 && (
            <button type="button" className="link" onClick={() => (laterKey && sessionStorage.removeItem(laterKey), setLater([]))}>
              {t(`Revoir ${plural(putOffCount, 'la position remise', 'les positions remises')} à plus tard`, `See the ${plural(putOffCount, 'position', 'positions')} put off again`)}
            </button>
          )}
        </p>
      )}
    </section>
  );
}

/** A probability as a percentage: one decimal under 10 %, "< 0,1 %" under that. */
const pctOf = (p: number) => {
  const v = 100 * p;
  if (v < 0.1) return t('< 0,1 %', '< 0.1%');
  return t(`${fmt(v, { maximumFractionDigits: v < 10 ? 1 : 0 })} %`, `${fmt(v, { maximumFractionDigits: v < 10 ? 1 : 0 })}%`);
};

/** Key of a missing move (its position and the opponent move). */
const gapId = (g: Gap) => `${g.fen}|${g.move!.uci}`;

/**
 * "Agrandissez votre répertoire !": the missing moves one at a time, most frequent first. Ignored,
 * the move is not worth preparing. A tap opens it in the editor to prepare the reply.
 */
export function GapDeck({ gaps, reps, title, below }: { gaps: Gap[]; reps: Map<string, RepertoireSummary>; title?: string; below?: (g: Gap) => ReactNode }) {
  const qc = useQueryClient();
  return (
    <Deck
      title={title ?? t('Agrandissez votre répertoire !', 'Grow your repertoire!')}
      items={gaps}
      id={gapId}
      laterKey="e4e5.gapsLater"
      onIgnore={async (g) => {
        await api.ignoreGap(g.fen, g.move!.uci);
        void qc.invalidateQueries({ queryKey: ['gaps'] });
      }}
      render={(g) => <GapCard gap={g} rep={reps.get(g.repertoireId!)} />}
      below={below}
    />
  );
}

/** Training mistakes of the last days only. */
const TRAINING_DAYS = 7;
/** Training mistakes ignored (key with their time: a new mistake there comes back). */
const IGNORED_KEY = 'e4e5.trainingErrorsIgnored';
const ignoredSaved = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(IGNORED_KEY) ?? '[]') as string[];
  } catch {
    return [];
  }
};
export const errorId = (e: ReviewError) => `${e.fen}|${e.uci}|${e.reviewedAt}`;
/** A training mistake put right (or put aside): not listed again (until missed again). */
export function putAsideError(e: ReviewError) {
  localStorage.setItem(IGNORED_KEY, JSON.stringify([...ignoredSaved(), errorId(e)].slice(-500)));
}

/**
 * "Revoir vos erreurs": my training mistakes (Réviser and Se tester) of the last days not
 * answered right since, active repertoires, the latest first, one at a time. Ignored, a mistake
 * is forgotten (it comes back if missed again). A tap trains the position again.
 */
/**
 * My training mistakes of the last days to review again (not put aside, active repertoires): the
 * list ErrorDeck shows; `loaded` once known.
 */
export function useTrainingErrors(reps: Map<string, RepertoireSummary>) {
  // From midnight TRAINING_DAYS days ago (a stable query key through the day).
  const since = dayOf(Date.now()) - TRAINING_DAYS * DAY;
  const training = useQuery({ queryKey: ['training-errors', since], queryFn: () => api.trainingErrors(since), staleTime: 0 });
  const errors = useMemo(() => {
    const ignored = new Set(ignoredSaved());
    // Only a wrong move actually played (not a hint, the solution or time up alone: nothing to put right).
    return (training.data ?? []).filter(
      (e) => e.played.some((u) => u !== e.uci) && reps.get(e.repertoireId)?.active !== false && !ignored.has(errorId(e)),
    );
  }, [training.data, reps]);
  return { errors, loaded: !!training.data };
}

export function ErrorDeck({ reps, compact = false }: { reps: Map<string, RepertoireSummary>; compact?: boolean }) {
  const { errors, loaded } = useTrainingErrors(reps);
  // "Tout afficher": every mistake as a list, instead of one card at a time.
  const [all, setAll] = useState(false);
  /** Done with (the right move played, or "C'est compris"): kept aside, hidden at once. */
  const [done, setDone] = useState<string[]>([]);
  const putAside = (e: ReviewError) => {
    localStorage.setItem(IGNORED_KEY, JSON.stringify([...ignoredSaved(), errorId(e)].slice(-500)));
    setDone((d) => [...d, errorId(e)]);
  };
  if (!loaded) return null;
  const toggle = errors.length > 1 && (
    <button type="button" className="home-head-more" onClick={() => setAll(!all)}>
      {all ? t('Réduire', 'Show less') : t('Tout afficher', 'Show all')}
    </button>
  );
  if (all && errors.length > 1) {
    return (
      <section className="stack">
        <div className="home-head">
          <h3>{t('Revoir vos erreurs', 'Review your mistakes')}</h3>
          {toggle}
        </div>
        <div className="home-list">
          {errors.filter((e) => !done.includes(errorId(e))).map((e) => (
            <TrainingErrorCard key={errorId(e)} error={e} rep={reps.get(e.repertoireId)} compact onSolved={() => putAside(e)} />
          ))}
        </div>
      </section>
    );
  }
  return (
    <Deck
      title={t('Revoir vos erreurs', 'Review your mistakes')}
      aside={toggle}
      items={errors}
      id={errorId}
      dismiss={{ label: t('C’est compris', 'Got it'), side: 'left' }}
      onIgnore={async (e) => localStorage.setItem(IGNORED_KEY, JSON.stringify([...ignoredSaved(), errorId(e)].slice(-500)))}
      empty={
        <div className="card home-empty">
          <span className="mode-icon"><Icon name="target" size={22} /></span>
          <span className="home-empty-text">
            <strong>{t('Aucune erreur à revoir', 'No mistake to review')}</strong>
            <span className="muted small-text">{t('Les coups manqués en révision ou en test viendront ici.', 'The moves you miss in review or in a test will come here.')}</span>
          </span>
          <Button size="sm" to="/train?mode=test">{t('Jouer une partie', 'Play a game')}</Button>
        </div>
      }
      render={(e, dismiss) => <TrainingErrorCard error={e} rep={reps.get(e.repertoireId)} compact={compact} onSolved={dismiss} />}
    />
  );
}

/** An arrow on the board (chessground), with one of the app's brushes (components/arrows.ts). */
const arrowShape = (uci: string, brush: string): DrawShape => ({ orig: uci.slice(0, 2) as Key, dest: uci.slice(2, 4) as Key, brush });

/** "aujourd'hui", "hier", else the date. */
export const whenText = (at: number) => {
  const diff = Math.round((dayOf(Date.now()) - dayOf(at)) / DAY);
  return diff === 0 ? t('aujourd’hui', 'today') : diff === 1 ? t('hier', 'yesterday') : new Date(at).toLocaleDateString(lang, { weekday: 'long', day: 'numeric', month: 'long' });
};

/**
 * A mistake of my training, to put right on the board: the position and the moves I played instead
 * (orange); the move expected is to find, given (green arrow, green in the text) only after a wrong
 * move here. The right move played on the board, the card goes (as "C'est compris"); another one
 * is refused. The book: the position in Apprendre, to look at it closely.
 */
function TrainingErrorCard({ error, rep, compact, onSolved }: { error: ReviewError; rep: RepertoireSummary | undefined; compact?: boolean; onSolved?: () => void }) {
  const [solved, setSolved] = useState(false);
  /** A wrong move played on this card: the answer is shown. */
  const [missed, setMissed] = useState(false);
  const move = error.uci ? playUci(error.fen, error.uci) : null;
  const wrong = [...new Set(error.played)].filter((u) => u !== error.uci).flatMap((u) => {
    const m = playUci(error.fen, u);
    return m ? [{ uci: u, san: m.san }] : [];
  });
  const shapes: DrawShape[] = [
    ...wrong.map((w) => arrowShape(w.uci, 'played')),
    ...(missed && error.uci ? [arrowShape(error.uci, 'repertoire')] : []),
  ];
  const mode = error.mode === 'test' ? t('en test', 'in a test') : t('en révision', 'in review');
  const good = move && <strong className="good-move"><San san={move.san} /></strong>;
  const play = (uci: string) => {
    if (!error.uci || uci !== error.uci) {
      setMissed(true);
      return false;
    }
    setSolved(true);
    setTimeout(() => onSolved?.(), 900);
    return true;
  };
  return (
    <div className={`card home-gap home-error ${compact ? 'compact' : ''}`}>
      {/* Not the card's swipe: the pieces are moved here. */}
      <div className="home-error-board no-swipe">
        <Board
          fen={solved && move ? move.toFen : error.fen}
          orientation={error.color}
          lastMove={solved ? error.uci ?? undefined : undefined}
          shapes={solved ? undefined : shapes}
          onMove={solved || !error.uci ? undefined : play}
        />
      </div>
      <span className="home-gap-text">
        {solved ? (
          t(<>✓ {good}, bien joué !</>, <>✓ {good}, well played!</>)
        ) : (
          <>
            {wrong.length > 0 && (
              <>
                {t('Vous avez joué ', 'You played ')}
                {wrong.map((w, i) => (
                  <span key={w.uci}>
                    {i > 0 && (i === wrong.length - 1 ? t(' puis ', ' then ') : ', ')}
                    <strong className="hole-move"><San san={w.san} /></strong>
                  </span>
                ))}
                {' · '}
              </>
            )}
            {wrong.length > 0
              ? t(<>manqué {mode} {whenText(error.reviewedAt)}.</>, <>missed {mode} {whenText(error.reviewedAt)}.</>)
              : t(<>Manqué {mode} {whenText(error.reviewedAt)}.</>, <>Missed {mode} {whenText(error.reviewedAt)}.</>)}{' '}
            {missed
              ? t(<>Le coup attendu était {good ?? '?'} : jouez-le.</>, <>The expected move was {good ?? '?'}: play it.</>)
              : t('Retrouvez le bon coup.', 'Find the right move.')}
          </>
        )}
        {rep && <span className="muted small-text"> · {rep.name}</span>}
        <Link
          to={`/r/${error.repertoireId}?${new URLSearchParams({ fen: error.fen })}`}
          className="btn btn-sm btn-ghost btn-icon home-error-open"
          title={t('Analyser dans le répertoire', 'Look at it in the repertoire')}
          aria-label={t('Analyser dans le répertoire', 'Look at it in the repertoire')}
        >
          <Icon name="book" size={18} />
        </Link>
      </span>
    </div>
  );
}

/**
 * A missing move: the position (the move in orange) and the chapter it comes up in (the first one,
 * when several reach it); a tap opens it in the editor to prepare the reply.
 */
function GapCard({ gap, rep }: { gap: Gap; rep: RepertoireSummary | undefined }) {
  // The repertoire on the position where it is played (its orange arrow there), in edit mode: the
  // reply is added there.
  const to = `/r/${gap.repertoireId}?${new URLSearchParams({ fen: gap.fen, edit: '1' })}`;
  const detail = useQuery({ queryKey: ['repertoire', gap.repertoireId], queryFn: () => api.repertoire(gap.repertoireId!), enabled: !!gap.repertoireId });
  const d = detail.data;
  const chapter = d ? chapterForPosition(d.color, d.chapters, d.moves, gap.fen)?.chapter.name : undefined;
  const where = chapter ?? rep?.name;
  const move = moveText(gap.line, gap.move!.san, true);
  return (
    <Link to={to} className="card home-gap" draggable={false}>
      <MiniBoard fen={gap.fen} orientation={rep?.color ?? 'white'} arrows={[{ uci: gap.move!.uci, kind: 'popular' }]} />
      <span className="home-gap-text">
        {where
          ? t(<>Dans <strong>{where}</strong>, préparez votre réponse contre <strong className="hole-move">{move}</strong></>, <>In <strong>{where}</strong>, prepare your reply to <strong className="hole-move">{move}</strong></>)
          : t(<>Préparez votre réponse contre <strong className="hole-move">{move}</strong></>, <>Prepare your reply to <strong className="hole-move">{move}</strong></>)}
        {/* How often it comes up (in all my games, and here), and what it means for me. */}
        <span className="gap-facts">
          <span>{t(`dans ${pctOf(gap.prob)} de vos parties`, `in ${pctOf(gap.prob)} of your games`)}</span>
          {gap.share != null && <span>{t(`${pctOf(gap.share)} ici`, `${pctOf(gap.share)} here`)}</span>}
          {gap.score != null && (
            <span className={gap.score < 0.45 ? 'gap-danger' : gap.score > 0.6 ? 'gap-weak' : ''}>
              {t(`vous marquez ${Math.round(100 * gap.score)} %`, `you score ${Math.round(100 * gap.score)}%`)}
              {gap.score < 0.45 ? t(' · dangereux', ' · dangerous') : gap.score > 0.6 ? t(' · faible pour l’adversaire', ' · weak for the opponent') : ''}
            </span>
          )}
        </span>
      </span>
    </Link>
  );
}

/** Answers per day over the last weeks (one column per week, Monday on top), and this week. */
export function Activity({ answers, since }: { answers: { at: number; ok: boolean }[]; since: number }) {
  const [hover, setHover] = useState<string | null>(null);
  const perDay = new Map<number, { n: number; ok: number }>();
  for (const a of answers) {
    const d = dayOf(a.at);
    const x = perDay.get(d) ?? { n: 0, ok: 0 };
    x.n++;
    if (a.ok) x.ok++;
    perDay.set(d, x);
  }
  const max = Math.max(1, ...[...perDay.values()].map((x) => x.n));
  const today = dayOf(Date.now());
  const weekStart = today - ((new Date(today).getDay() + 6) % 7) * DAY;
  const week = answers.filter((a) => a.at >= weekStart);
  const weekOk = week.filter((a) => a.ok).length;
  const level = (n: number) => (n === 0 ? 0 : Math.min(4, Math.ceil((4 * n) / max)));
  const cols = Array.from({ length: WEEKS }, (_, w) => Array.from({ length: 7 }, (_, d) => since + (w * 7 + d) * DAY));
  return (
    <section className="stack">
      <div className="home-head">
        <h3>{t('Activité', 'Activity')}</h3>
        <span className="muted small-text">
          {t(`Cette semaine : ${plural(week.length, 'réponse', 'réponses')}`, `This week: ${plural(week.length, 'answer', 'answers')}`)}
          {week.length > 0 && t(` · ${Math.round((100 * weekOk) / week.length)} % justes`, ` · ${Math.round((100 * weekOk) / week.length)}% right`)}
        </span>
      </div>
      <div className="card home-activity">
        <div className="heatmap" onMouseLeave={() => setHover(null)}>
          {cols.map((days, w) => (
            <div key={w} className="heatmap-col">
              {days.map((d) => {
                const x = perDay.get(d);
                const label = `${new Date(d).toLocaleDateString(lang, { weekday: 'short', day: 'numeric', month: 'short' })} · ${t(plural(x?.n ?? 0, 'réponse', 'réponses'), plural(x?.n ?? 0, 'answer', 'answers'))}`;
                return <span key={d} className={`heat l${level(x?.n ?? 0)} ${d > today ? 'future' : ''}`} title={label} onMouseEnter={() => setHover(label)} />;
              })}
            </div>
          ))}
        </div>
        <p className="muted small-text heatmap-legend">{hover ?? t('Chaque case : un jour (lundi en haut).', 'Each square: one day (Monday on top).')}</p>
      </div>
    </section>
  );
}

/**
 * An example line and how often each of its positions comes up (share of the games, at a club
 * level): what a learning goal cuts. Illustrative figures, in the order of the Lichess database's.
 */
const DEPTH_EXAMPLE: { moves: string; reach: number }[] = [
  { moves: '1. e4 c5', reach: 1 / 4 },
  { moves: '2. Nf3 d6', reach: 1 / 12 },
  { moves: '3. d4 cxd4 4. Nxd4 Nf6', reach: 1 / 17 },
  { moves: '5. Nc3 a6', reach: 1 / 40 },
  { moves: '6. Be3 e5', reach: 1 / 170 },
  { moves: '7. Nb3 Be6', reach: 1 / 260 },
  { moves: '8. f3 Be7', reach: 1 / 700 },
  { moves: '9. Qd2 O-O', reach: 1 / 1100 },
];
const DEPTH_CUT = GOALS[0];

/** How deep to learn a line: an example line, its positions' frequency, and the goal's cut. */
function DepthExample() {
  // A log scale, from 1 in 2,000 (empty) to every game (full).
  const width = (r: number) => `${Math.max(4, (100 * (Math.log(r) - Math.log(1 / 2000))) / -Math.log(1 / 2000))}%`;
  const cut = DEPTH_EXAMPLE.findIndex((x) => x.reach < DEPTH_CUT);
  return (
    <ol className="depth-example" aria-label={t('Exemple : une ligne de la Sicilienne Najdorf', 'Example: a Sicilian Najdorf line')}>
      {DEPTH_EXAMPLE.map((x, i) => (
        <li key={x.moves} className={i >= cut ? 'beyond' : undefined}>
          {i === cut && (
            <span className="depth-cut">
              {t(`Objectif « ${goalName(DEPTH_CUT)} » : 1 partie sur ${fmt(1 / DEPTH_CUT)}`, `Goal “${goalName(DEPTH_CUT)}”: 1 game in ${fmt(1 / DEPTH_CUT)}`)}
            </span>
          )}
          <span className="depth-moves">{x.moves}</span>
          <span className="depth-bar"><span style={{ width: width(x.reach), '--i': i } as CSSProperties} /></span>
          <span className="depth-reach muted">{t(`1 sur ${fmt(Math.round(1 / x.reach))}`, `1 in ${fmt(Math.round(1 / x.reach))}`)}</span>
        </li>
      ))}
    </ol>
  );
}

// The welcome's illustrations: positions of real openings, figures for the example (said so).
const TWO_KNIGHTS = 'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
const NAJDORF_6 = 'rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N5/PPP2PPP/R1BQKB1R w KQkq - 0 6';
const SICILIAN_2D6 = 'rnbqkbnr/pp2pppp/3p4/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3';

/** 1. The search at my level: the moves scoring best against players of my rating. */
function LevelDemo() {
  const rows = [
    { san: '4. Ng5', score: 0.58, tag: t('piégeux', 'tricky') },
    { san: '4. d3', score: 0.54, tag: t('solide', 'solid') },
    { san: '4. Nc3', score: 0.51 },
  ];
  return (
    <div className="welcome-demo">
      <MiniBoard fen={TWO_KNIGHTS} orientation="white" arrows={[{ uci: 'f3g5', kind: 'level' }, { uci: 'd2d3', kind: 'repertoire' }]} className="welcome-board" />
      <div className="welcome-demo-side">
        <ul className="level-demo">
          {rows.map((r, i) => (
            <li key={r.san} className={i === 0 ? 'best' : undefined}>
              <span className="level-demo-san">{r.san}</span>
              <span className="level-demo-bar"><span style={{ width: `${(r.score - 0.4) * 400}%` }} /></span>
              <span className="level-demo-pct">{t(`${Math.round(r.score * 100)} %`, `${Math.round(r.score * 100)}%`)}</span>
              {r.tag ? <span className={`badge ${i === 0 ? 'level' : 'accent'}`}>{r.tag}</span> : <span className="level-demo-none" />}
            </li>
          ))}
        </ul>
        <p className="welcome-caption">{t('Score espéré contre les joueurs Lichess de votre classement · exemple', 'Expected score against Lichess players of your rating · example')}</p>
      </div>
    </div>
  );
}

/** 2. Learning by goal, then a bot playing like my opponents. */
function LearnDemo() {
  return (
    <div className="welcome-demo column">
      <DepthExample />
      <div className="welcome-bot">
        <BotAvatar name="Victor" size={40} />
        <span>
          <strong>{t('Testez-vous contre Victor', 'Test yourself against Victor')}</strong>
          <span className="muted small-text">{t('Il joue comme les joueurs Lichess de 1600 à 1799', 'He plays like Lichess players rated 1600–1799')}</span>
        </span>
      </div>
    </div>
  );
}

/** 3. A game read back: where it left my preparation. */
function GamesDemo() {
  return (
    <div className="welcome-demo">
      <MiniBoard fen={NAJDORF_6} orientation="white" arrows={[{ uci: 'c1e3', kind: 'repertoire' }, { uci: 'c1g5', kind: 'mistake' }]} className="welcome-board" />
      <div className="welcome-demo-side">
        <span className="welcome-game-head">
          <span className="result loss">{t('Perdue', 'Lost')}</span>
          <span className="muted"> · {t('Lichess, blitz', 'Lichess, blitz')}</span>
        </span>
        <p>
          {t('Coup 6 : vous avez joué ', 'Move 6: you played ')}
          <strong className="welcome-off">Bg5</strong>
          {t(', votre répertoire dit ', ', your repertoire says ')}
          <strong className="welcome-on">Be3</strong>.
        </p>
        <p className="welcome-caption">{t('Exemple', 'Example')}</p>
      </div>
    </div>
  );
}

/** 4. A hole: an opponent move often played at my level, not prepared. */
function GapDemo() {
  return (
    <div className="welcome-demo">
      <MiniBoard fen={SICILIAN_2D6} orientation="black" arrows={[{ uci: 'f1b5', kind: 'popular' }]} className="welcome-board" />
      <div className="welcome-demo-side">
        <p>
          <strong>3. Bb5+</strong>
          <span className="muted"> · {t('1 partie sur 25 à votre niveau', '1 game in 25 at your level')}</span>
        </p>
        <p className="welcome-gap">{t('Pas encore préparé', 'Not prepared yet')}</p>
        <span className="btn btn-sm btn-primary welcome-fake-btn">{t('Préparer', 'Prepare')}</span>
        <p className="welcome-caption">{t('Exemple', 'Example')}</p>
      </div>
    </div>
  );
}

/** 5. The repertoires and their Lichess studies. */
function SyncDemo() {
  const rows = [
    { name: t('Sicilienne', 'Sicilian'), side: t('Noirs', 'Black'), badge: <span className="badge accent"><Icon name="check" size={14} /> {t('À jour', 'Up to date')}</span> },
    { name: t('Italienne', 'Italian'), side: t('Blancs', 'White'), badge: <span className="badge warn">{t('À pousser', 'To push')}</span> },
    { name: t('Londres', 'London'), side: t('Blancs', 'White'), badge: <span className="badge warn">{t('À récupérer', 'To pull')}</span> },
  ];
  return (
    <div className="welcome-demo column">
      <ul className="sync-demo">
        {rows.map((r) => (
          <li key={r.name}>
            <span className="sync-demo-what">
              <strong>{r.name}</strong>
              <span className="muted small-text">{r.side} · {t('étude Lichess', 'Lichess study')}</span>
            </span>
            {r.badge}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * No repertoire yet: what the app does, and how to start. Its strengths one by one, each with an
 * illustration made of the app's own pieces (boards, arrows, bars, badges), so that they are
 * recognised later: build at my level, learn by goal, my games, the holes, Lichess.
 */
export function Welcome() {
  const points: { title: string; text: ReactNode; demo: ReactNode }[] = [
    {
      title: t('Des lignes solides, et piégeuses', 'Solid lines, and tricky ones'),
      text: t(
        'Le calcul profond ne cherche pas le coup parfait de Stockfish : il suit les réponses que jouent vraiment les joueurs de votre classement, plusieurs coups plus loin, et trouve les coups qui vous rapportent le plus de points. Souvent, ceux où l’adversaire se trompe.',
        'The deep search does not look for Stockfish’s perfect move: it follows the replies players of your rating actually play, several moves ahead, and finds the moves that score you the most points. Often, the ones where your opponent goes wrong.',
      ),
      demo: <LevelDemo />,
    },
    {
      title: t('Apprenez ce que vous jouerez vraiment', 'Learn what you will actually play'),
      text: (
        <>
          <p>
            {t(
              `Votre répertoire est découpé par objectif : d’abord les coups qui reviennent dans au moins 1 partie sur ${fmt(1 / GOALS[0])}, puis de plus en plus loin. Inutile d’apprendre le 15e coup d’une variante que personne ne joue.`,
              `Your repertoire is split by goal: first the moves that come up in at least 1 game in ${fmt(1 / GOALS[0])}, then further and further. No point learning move 15 of a line nobody plays.`,
            )}
          </p>
          <p>
            {t(
              'Un programme d’entraînement personnalisé vous fait revoir chaque coup juste avant de l’oublier. Puis testez-vous en jouant vos lignes comme en partie.',
              'A personal training plan has you review each move just before you would forget it. Then test yourself by playing your lines as in a real game.',
            )}
          </p>
        </>
      ),
      demo: <LearnDemo />,
    },
    {
      title: t('Avez-vous suivi votre préparation ?', 'Did you follow your preparation?'),
      text: t(
        'Mansuba relit vos parties Lichess et Chess.com et vous montre où elles ont quitté votre répertoire : un coup oublié, ou une réponse que vous n’aviez pas prévue.',
        'Mansuba reads back your Lichess and Chess.com games and shows you where they left your repertoire: a move forgotten, or a reply you had not prepared.',
      ),
      demo: <GamesDemo />,
    },
    {
      title: t('Un répertoire sans trou', 'A repertoire with no holes'),
      text: t(
        'Mansuba repère les coups adverses fréquents à votre niveau que vous n’avez pas encore préparés, les plus coûteux d’abord, et vous aide à les combler un par un.',
        'Mansuba spots the opponent moves often played at your level that you have not prepared yet, the costliest first, and helps you fill them one by one.',
      ),
      demo: <GapDemo />,
    },
    {
      title: t('Sauvegardé et partagé sur Lichess', 'Saved and shared on Lichess'),
      text: t(
        'Importez une étude Lichess, poussez-y vos répertoires, récupérez les changements faits là-bas. Mansuba vous dit toujours ce qui est à jour, et de quel côté.',
        'Import a Lichess study, push your repertoires to it, pull the changes made there. Mansuba always tells you what is up to date, and on which side.',
      ),
      demo: <SyncDemo />,
    },
  ];
  return (
    <div className="home-welcome stack">
      <div className="home-welcome-hero">
        <img src={`${import.meta.env.BASE_URL}icons/icon.svg`} alt="" className="home-welcome-logo" />
        <h2>{t('Un répertoire à votre niveau.', 'A repertoire at your level.')}</h2>
        <p className="muted">
          {t(
            'Mansuba s’appuie sur des millions de parties Lichess de joueurs de votre classement pour vous aider à construire, apprendre et jouer vos ouvertures.',
            'Mansuba draws on millions of Lichess games between players of your rating to help you build, learn and play your openings.',
          )}
        </p>
        <div className="row" style={{ justifyContent: 'center' }}>
          <Button variant="primary" icon="plus" to="/repertoires/new">{t('Créer un répertoire', 'Create a repertoire')}</Button>
          <Button to="/account">{t('Lier Lichess ou Chess.com', 'Link Lichess or Chess.com')}</Button>
        </div>
      </div>

      <div className="welcome-points">
        {points.map((p) => (
          <section key={p.title} className="welcome-point">
            <div className="welcome-point-text">
              <h3>{p.title}</h3>
              {typeof p.text === 'string' ? <p>{p.text}</p> : p.text}
            </div>
            {p.demo}
          </section>
        ))}
      </div>

      <div className="welcome-end">
        <p>{t('Gratuit, sans compte : tout reste sur votre appareil.', 'Free, no account: everything stays on your device.')}</p>
        <Button variant="primary" icon="plus" to="/repertoires/new">{t('Créer mon premier répertoire', 'Create my first repertoire')}</Button>
      </div>
    </div>
  );
}
