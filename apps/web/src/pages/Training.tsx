import { DEFAULT_COST, positionFromFen, positionValue, START_FEN } from '@mansuba/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom';
import { api, ApiError, type Grade, type Me, type RepertoireSummary, type TrainingMode } from '../api';
import { explorerParams, useSettings } from '../settings';
import { useGaps, useGapReach } from '../useGaps';
import { mo, useLocalStats } from '../useLocalStats';
import { Button, Icon, PageHeader, plural } from '../ui';
import { t } from '../i18n';
import { lineText } from '../training/common';
import { PlayMode, type PlayScore } from '../training/PlayMode';
import { ReviewMode } from '../training/ReviewMode';
import type { Pausable, PausedRow } from '../training/Progress';
import { useOpponent } from '../opponent';
import { useTrainingSources, type Source } from '../training/useTrainingSources';
import { useTrainingErrors } from './Home';
import { reachWithFloor } from '../training/reviewOrder';
import { keptOf } from '../training/graphCache';
import { useHomework } from '../homework';

type Mode = 'review' | 'play';

/**
 * Training page, for one repertoire (/r/:id/train, optionally ?chapter=<id> for one of its
 * chapters, ?from=<fen> for a subtree) or all of them (/train). The spaced-repetition review by
 * default; ?mode=test: playing lines against a fictional opponent of my level (from the home page).
 */
export function Training({ me }: { me: Me }) {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const fromParam = id ? params.get('from') : null;
  // ?chapter=<id>: only this chapter of the repertoire.
  const chapter = id ? params.get('chapter') : null;
  const from = useMemo(() => {
    if (!fromParam) return null;
    try {
      positionFromFen(fromParam);
      return fromParam;
    } catch {
      return null;
    }
  }, [fromParam]);

  const all = useQuery({ queryKey: ['repertoires'], queryFn: api.repertoires });
  // All repertoires: the active ones only (paused ones are left out).
  const ids = useMemo(() => (id ? [id] : (all.data ?? []).filter((r) => r.active).map((r) => r.id)), [id, all.data]);
  const { speed, range, goal } = useSettings();
  // Reach probabilities at the user's level (gap finder): order of the new positions (when
  // learning by frequency), branch followed to finish a line, and shortened lines.
  const gaps = useGaps(me);
  // The probabilities for the heavy computations: they change at most once a minute while
  // statistics are fetched (the report itself changes at every poll).
  const { reach, cost } = useGapReach(me);
  // Whole lines: nothing cut by frequency (a rare line simply comes last).
  const shorten = null;
  // One repertoire trained: its line can go on in the other active ones of its colour (a transposition).
  const elsewhereIds = useMemo(() => {
    const color = id && all.data?.find((r) => r.id === id)?.color;
    return color ? (all.data ?? []).filter((r) => r.active && r.color === color && r.id !== id).map((r) => r.id) : [];
  }, [id, all.data]);
  const { sources, elsewhere, loading, review } = useTrainingSources(ids, from, shorten, chapter, elsewhereIds);
  // The homework: today's session (all the active repertoires), how prepared I am and its trend.
  const homework = useHomework(me);
  const session = homework?.session;
  // What learning a position is worth to win games (core value.ts): how often it comes up at my
  // level × what I lose there if I have forgotten my move. A position the statistics do not hold
  // (too rare to be stored): the reach of the rarest one they hold, never more; a cost unknown:
  // the default one.
  const valueOf = useMemo(() => {
    if (!reach) return undefined;
    const byColor = { white: reachWithFloor(reach.white), black: reachWithFloor(reach.black) };
    return (source: Source, fen: string) => positionValue(byColor[source.color]?.(fen) ?? 0, cost?.[source.color]?.[fen] ?? DEFAULT_COST, 1);
  }, [reach, cost]);
  // How often each position comes up at my level, per colour (the rarest's floor for one not
  // stored); undefined for a colour without statistics.
  const reachOf = useMemo(() => {
    const byColor = { white: reachWithFloor(reach?.white), black: reachWithFloor(reach?.black) };
    return (source: Source) => byColor[source.color];
  }, [reach]);
  // The positions of the learning goal of each source (none: whole lines, or no statistics).
  const goalOf = useMemo(() => {
    if (!reach || goal <= 0) return undefined;
    return (source: Source) => {
      const probs = reach[source.color];
      return probs ? keptOf(source.positions, probs, goal) : undefined;
    };
  }, [reach, goal]);
  // Pausing from the rows: the repertoires (all of them shown), else the chapters of the one
  // opened. The paused ones listed under the others, to resume them.
  const qc = useQueryClient();
  const detail = useQuery({ queryKey: ['repertoire', id], queryFn: () => api.repertoire(id!), enabled: !!id && !chapter });
  const paused = useMemo((): PausedRow[] | undefined => {
    if (!id) return (all.data ?? []).filter((r) => !r.active).map((r) => ({ key: r.id, name: r.name, kind: 'repertoire', id: r.id }));
    if (chapter || !detail.data || detail.data.chapters.length < 2) return [];
    return detail.data.chapters.filter((c) => !c.active).map((c) => ({ key: c.id, name: c.name, kind: 'chapter', id: c.id }));
  }, [id, chapter, all.data, detail.data]);
  const onActive = async (p: Pausable, active: boolean) => {
    await (p.kind === 'repertoire' ? api.setRepertoireActive(p.id, active) : api.setChapterActive(p.id, active));
    await Promise.all(['repertoires', 'repertoire', 'training-summary', 'games-report', 'gaps'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
  };
  const chanceOf = useMemo(() => {
    if (!reach) return undefined;
    return (source: Source, fen: string) => reach[source.color]?.[fen];
  }, [reach]);
  const ex = explorerParams(me, speed, range);
  const repsById = useMemo(() => new Map((all.data ?? []).map((r) => [r.id, r])), [all.data]);
  // The session is kept while the page is left (explorer, other mode), per scope.
  const sessionKey = `${ids.join()}|${chapter ?? ''}|${from ?? ''}`;
  // The review, unless ?mode=test.
  const mode: Mode = params.get('mode') === 'test' ? 'play' : 'review';
  const opponent = useOpponent(me);
  const setMode = (m: Mode) => {
    const q = new URLSearchParams(params);
    q.set('mode', m === 'play' ? 'test' : 'review');
    setParams(q, { replace: true });
  };
  const [counts, setCounts] = useState({ due: 0, fresh: 0, reviewed: 0, asked: 0, firstTry: 0 });
  const onCounts = useCallback((c: typeof counts) => setCounts(c), []);
  const [playScore, setPlayScore] = useState<PlayScore>({ lines: 0, moves: 0, asked: 0, clean: 0 });
  const onReview = (as: TrainingMode) => (source: Source, fen: string, uci: string, grade: Grade, played?: string[]) => review.mutate({ source, fen, uci, grade, mode: as, played });

  if (all.isLoading || loading) return <p className="muted">{t('Chargement…', 'Loading…')}</p>;
  if (id && !sources.length) return <p className="error">{t('Impossible de charger le répertoire.', 'Could not load the repertoire.')}</p>;
  // No repertoire yet (a new user, the app opening here): the welcome is on the repertoires tab.
  if (!id && all.data?.length === 0) return <Navigate to="/repertoires" replace />;

  const fromPath = from && sources[0] ? sources[0].positions.find((p) => p.fen === from)?.path : undefined;
  const title = id ? (all.data?.find((r) => r.id === id)?.name ?? sources[0]?.name ?? '') : t('Tous les répertoires actifs', 'All active repertoires');

  return (
    <div className="training">
      <PageHeader
        // Back in the history (to the editor, the home page… where it was opened from), so that the
        // editor's own back does not come here again; the link when opened first (reload, link).
        backInHistory
        back={id ? `/r/${id}${chapter ? `?chapter=${chapter}` : ''}` : mode === 'play' ? '/play' : undefined}
        title={mode === 'review' ? t('S’entraîner', 'Train') : t(`Contre ${opponent.name} (${opponent.elo})`, `Against ${opponent.name} (${opponent.elo})`)}
        subtitle={
          mode === 'review'
            ? `${title}${
                session && session.left > 0
                  ? ` · ${t(plural(session.left, 'révision due', 'révisions dues'), plural(session.left, 'review due', 'reviews due'))}`
                  : ''
              }${
                counts.reviewed > 0
                  ? ` · ${t(plural(counts.reviewed, 'réponse', 'réponses'), plural(counts.reviewed, 'answer', 'answers'))}${counts.asked > 0 ? firstTryText(counts.firstTry, counts.asked) : ''}`
                  : ''
              }`
            : `${title}${
                playScore.moves > 0
                  ? `${playScore.lines > 0 ? ` · ${t(plural(playScore.lines, 'ligne', 'lignes'), plural(playScore.lines, 'line', 'lines'))}` : ''} · ${t(plural(playScore.moves, 'coup', 'coups'), plural(playScore.moves, 'move', 'moves'))}${playScore.asked > 0 ? firstTryText(playScore.clean, playScore.asked) : ''}`
                  : ''
              }`
        }
      />
      {from && (
        <p className="muted from">
          {t(
            <>Seulement les lignes après <strong>{fromPath ? lineText(fromPath) : 'cette position'}</strong>.</>,
            <>Only the lines after <strong>{fromPath ? lineText(fromPath) : 'this position'}</strong>.</>,
          )}{' '}
          <Button size="sm" variant="ghost" onClick={() => setParams(chapter ? { chapter } : {})}>{t('Tout entraîner', 'Train everything')}</Button>
        </p>
      )}

      {mode === 'review' ? (
        <ReviewMode
          // One per scope (all repertoires, one, a chapter, a part): its session, queue and badges its own.
          key={sessionKey}
          sources={sources}
          valueOf={valueOf}
          homework={homework}
          reachOf={reachOf}
          goalOf={goalOf}
          paused={paused}
          allRepertoires={!id}
          onActive={(p, active) => void onActive(p, active)}
          ex={ex}
          // All repertoires: the mistakes to work on again.
          extras={
            id
              ? undefined
              : {
                  // At the bottom with the other ways on: the mistakes to review (a row, its page), the bot.
                  // (The game against the bot: its own tab, Jouer.)
                  play: <MistakesRow reps={repsById} />,
                }
          }
          elsewhere={elsewhere}
          onReview={onReview('review')}
          onCounts={onCounts}
          onTest={() => setMode('play')}
          chanceOf={chanceOf}
          sessionKey={`review|${sessionKey}`}
        />
      ) : (
        <PlayMode
          key={`${ids.join()}-${chapter ?? ''}-${from ?? ''}`}
          sources={sources}
          root={from ?? sources[0]?.root ?? START_FEN}
          speeds={ex.speeds}
          ratings={opponent.ratings}
          onReview={onReview('test')}
          onScore={setPlayScore}
          sessionKey={`play|${sessionKey}`}
          bot={{
            name: opponent.name,
            intro: t(
              `Sur ce que tu as appris, sans aide, comme en partie : je joue les coups les plus fréquents des joueurs ${opponent.chosen ? `autour de ${opponent.elo}` : 'de ton niveau'}. Deux erreurs sur un coup et je gagne !`,
              `On what you have learnt, without help, as in a game: I play the most frequent moves of players ${opponent.chosen ? `around ${opponent.elo}` : 'of your level'}. Two mistakes on a move and I win!`,
            ),
          }}
        />
      )}
      {/* Under the board: during a first session it must not push the board's buttons off the screen. */}
      {sources.length > 0 && <StatsNotice me={me} gaps={gaps} />}
    </div>
  );
}

/** " (62 % du premier coup)" / " (62% first try)". */
const firstTryText = (n: number, asked: number) => {
  const pct = Math.round((100 * n) / asked);
  return t(` (${pct} % du premier coup)`, ` (${pct}% first try)`);
};

/**
 * Statistics not on the device (every new user): their download offered here (they order the new
 * lines by how often they come up, and give the games of a position learnt).
 */
function StatsNotice({ me, gaps }: { me: Me; gaps: ReturnType<typeof useGaps> }) {
  if (gaps.error instanceof ApiError && gaps.error.status === 404) return <StatsOffer me={me} />;
  return null;
}

/** The statistics of my rating ranges, downloaded in one tap; "Not now" hides it. */
function StatsOffer({ me }: { me: Me }) {
  const { speed, range, goal } = useSettings();
  const { ratings } = explorerParams(me, speed, range);
  const stats = useLocalStats(ratings);
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(STATS_OFFER_KEY) === '1');
  const progress = Object.values(stats.busy)[0];
  if (dismissed || !stats.index || (!stats.missing.length && !progress)) return null;
  // "1400–1799": from the lowest range of the settings to the end of the highest.
  const lo = Math.min(...ratings);
  const after = stats.offered.find((f) => f.bucket > Math.max(...ratings))?.bucket;
  const players = after ? `${lo}–${after - 1}` : t(`${lo} et plus`, `${lo} and up`);
  const bytes = stats.missing.reduce((n, f) => n + f.bytes, 0);
  return (
    <div className="notice stats-offer small-text">
      <p>
        {t(
          `Apprenez d’abord ce que jouent vraiment les joueurs Lichess classés ${players} : téléchargez leurs statistiques.`,
          `Learn first what Lichess players rated ${players} actually play: download their statistics.`,
        )}
        {stats.error && <span className="error"> {stats.error}</span>}
      </p>
      <div className="row">
        <Button size="sm" variant="primary" onClick={() => void stats.downloadMissing()} disabled={!!progress}>
          {progress ? t(`Téléchargement… ${progress}`, `Downloading… ${progress}`) : t(`Télécharger (${mo(bytes)})`, `Download (${mo(bytes)})`)}
        </Button>
        {!progress && (
          <Button size="sm" variant="ghost" onClick={() => (localStorage.setItem(STATS_OFFER_KEY, '1'), setDismissed(true))}>
            {t('Plus tard', 'Not now')}
          </Button>
        )}
        {bytes > 20e6 && <span className="muted">{t('Wi-Fi conseillé · aussi dans Paramètres', 'Wi-Fi recommended · also in Settings')}</span>}
      </div>
    </div>
  );
}
const STATS_OFFER_KEY = 'statsOfferDismissed';

/** "Revoir vos erreurs": a row with their number (only when there are some), their page on a tap. */
function MistakesRow({ reps }: { reps: Map<string, RepertoireSummary> }) {
  const { errors } = useTrainingErrors(reps);
  if (!errors.length) return null;
  return (
    <Link to="/mistakes" className="mistakes-row">
      <span className="mistakes-icon" aria-hidden="true">
        <Icon name="target" size={20} />
      </span>
      <span className="mistakes-text">
        <strong>{t('Revoir vos erreurs', 'Review your mistakes')}</strong>
        <span className="muted small-text">{t('ces 7 derniers jours', 'in the last 7 days')}</span>
      </span>
      <span className="row-badge mistakes" aria-label={t(`${errors.length} erreurs`, `${errors.length} mistakes`)}>{errors.length > 99 ? '99+' : errors.length}</span>
      <Icon name="chevron" size={18} />
    </Link>
  );
}
