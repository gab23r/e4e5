/**
 * "Étendre mon répertoire": the opponent moves my repertoires do not prepare, one at a time, most
 * worth preparing first (how often they come up times what I lose there unprepared, core gaps /
 * data gapsAnalysis), without a threshold: as far as the statistics go. One at a time on a board
 * that stays, its facts and the analysis of the position under it; at the bottom, always in the
 * same place: ignore it, later, or prepare it (the repertoire opens with the move played, in edit
 * mode). ?rep=: one repertoire.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import { Board } from '../components/Board';
import { chapterForPosition } from '../chapters';
import { moveText } from '../chessText';
import type { Color } from '@e4e5/core';
import { api, ApiError, type Gap, type Me } from '../api';
import { LEVEL_STEPS, useBestMoves, useLevelDepth } from '../components/BestMoves';
import { ExplorerPanel } from '../components/ExplorerPanel';
import { listedMoves } from '../components/LevelTable';
import { useTableEngine } from '../engine/useEngine';
import { explorerParams, rangeLabel, useSettings } from '../settings';
import { fmt, t } from '../i18n';
import { Button, Icon, PageHeader, plural } from '../ui';
import { useGaps } from '../useGaps';

const value = (g: { prob: number; score?: number | null }) => g.prob * (1 - (g.score ?? 0.5));

/**
 * The position of a missing move (the opponent to play): the moves played there at my level (how
 * often, my score after each) and Stockfish's evaluation, as in the repertoire's reading; the
 * missing move in orange, the replies already prepared in green. Is it worth preparing?
 */
function GapAnalysis({ gap, color, me }: { gap: Gap; color: Color; me: Me }) {
  const { speed, range } = useSettings();
  // The replies already prepared there (its repertoire's moves at the position).
  const detail = useQuery({ queryKey: ['repertoire', gap.repertoireId], queryFn: () => api.repertoire(gap.repertoireId!), enabled: !!gap.repertoireId });
  const prepared = (uci: string) => !!detail.data?.moves.some((m) => m.fromFen === gap.fen && m.uci === uci);
  const ex = explorerParams(me, speed, range);
  const fen = gap.fen;
  const stats = useQuery({ queryKey: ['explorer', fen, ex.speeds, ex.ratings], queryFn: () => api.explorer(fen, ex.speeds, ex.ratings), staleTime: Infinity, retry: false });
  const engine = useTableEngine(fen, true);
  const [depth, onDepth] = useLevelDepth();
  const listed = listedMoves(stats.data?.data, fen, color, prepared);
  const level = useBestMoves(fen, ex.speeds, ex.ratings, depth > 0 && !!stats.data, depth, color, listed);
  return (
    <div className="extend-analysis">
      <h4>{t('Les coups de l’adversaire ici', 'The opponent’s moves here')}</h4>
      <ExplorerPanel
        fen={fen}
        color={color}
        inRep={prepared}
        stats={stats.data}
        error={stats.error}
        loading={stats.isLoading}
        onPick={() => {}}
        isMissing={(uci) => uci === gap.move?.uci}
        firstMoveNumber={gap.line.length}
        onPlay={() => {}}
        level={{
          data: level.data,
          loading: level.isLoading,
          error: level.error,
          depth,
          maxDepth: LEVEL_STEPS,
          onDepth,
          myTurn: false,
          range: rangeLabel(ex.ratings),
          engineBest: engine.lines[0]?.pv[0]?.uci,
        }}
        engine={{ byMove: engine.byMove, onShown: engine.onShown }}
      />
    </div>
  );
}

/** Missing moves put off ("Plus tard") in this session: after the others. */
const LATER_KEY = 'e4e5.extendLater';
const laterSaved = (): string[] => {
  try {
    return JSON.parse(sessionStorage.getItem(LATER_KEY) ?? '[]') as string[];
  } catch {
    return [];
  }
};
const gapKey = (g: Gap) => `${g.fen}|${g.move!.uci}`;
/** A probability as a percentage: one decimal under 10 %, "< 0,1 %" under that. */
const pctOf = (p: number) => {
  const v = 100 * p;
  if (v < 0.1) return t('< 0,1 %', '< 0.1%');
  return t(`${fmt(v, { maximumFractionDigits: v < 10 ? 1 : 0 })} %`, `${fmt(v, { maximumFractionDigits: v < 10 ? 1 : 0 })}%`);
};

export function Extend({ me }: { me: Me }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const repId = params.get('rep');
  const reps = useQuery({ queryKey: ['repertoires'], queryFn: api.repertoires });
  const gaps = useGaps(me, (reps.data?.length ?? 0) > 0);
  const byId = useMemo(() => new Map((reps.data ?? []).map((r) => [r.id, r])), [reps.data]);
  const rep = repId ? byId.get(repId) : undefined;
  // Both colours together, most worth preparing first.
  const list = useMemo(
    () =>
      [...(gaps.data?.white?.gaps ?? []), ...(gaps.data?.black?.gaps ?? [])]
        .filter((g) => g.kind === 'missing-reply' && g.move && g.repertoireId && (!repId || g.repertoireId === repId))
        .sort((a, b) => value(b) - value(a)),
    [gaps.data, repId],
  );
  const [later, setLater] = useState<string[]>(laterSaved);
  /** Ignored here: gone at once (until the report is computed again without them). */
  const [ignored, setIgnored] = useState<ReadonlySet<string>>(new Set());
  const open = list.filter((g) => !ignored.has(gapKey(g)));
  const pending = open.filter((g) => !later.includes(gapKey(g)));
  const gap = pending[0];
  const putOffCount = open.length - pending.length;
  const noStats = gaps.error instanceof ApiError && gaps.error.status === 404;
  const color = gap ? (byId.get(gap.repertoireId!)?.color ?? 'white') : 'white';

  /** Plus tard: after the others (this session). */
  const putOff = () => {
    if (!gap) return;
    const next = [...later.filter((k) => k !== gapKey(gap)), gapKey(gap)];
    sessionStorage.setItem(LATER_KEY, JSON.stringify(next));
    setLater(next);
  };
  /** Ignorer: not worth preparing, never offered again. */
  const ignore = async () => {
    if (!gap) return;
    setIgnored((x) => new Set(x).add(gapKey(gap)));
    await api.ignoreGap(gap.fen, gap.move!.uci);
    void qc.invalidateQueries({ queryKey: ['gaps'] });
  };
  /** Préparer: the repertoire with the opponent's move played, in edit mode: my reply to add. */
  const prepare = () => {
    if (!gap) return;
    navigate(`/r/${gap.repertoireId}?${new URLSearchParams({ line: [...gap.ucis, gap.move!.uci].join(','), edit: '1' })}`);
  };

  // Its chapter (the repertoire's, reaching the position), for the header.
  const detail = useQuery({ queryKey: ['repertoire', gap?.repertoireId], queryFn: () => api.repertoire(gap!.repertoireId!), enabled: !!gap?.repertoireId });
  const chapter = gap && detail.data ? chapterForPosition(detail.data.color, detail.data.chapters, detail.data.moves, gap.fen)?.chapter.name : undefined;
  const where = gap ? [byId.get(gap.repertoireId!)?.name, chapter].filter(Boolean).join(' › ') : undefined;
  // The missing move in orange, the opponent's moves already prepared there in green.
  const arrow = (uci: string, brush: string): DrawShape => ({ orig: uci.slice(0, 2) as Key, dest: uci.slice(2, 4) as Key, brush });
  const prepared = gap && detail.data ? [...new Set(detail.data.moves.filter((m) => m.fromFen === gap.fen).map((m) => m.uci))] : [];
  const shapes: DrawShape[] = gap ? [...prepared.map((u) => arrow(u, 'repertoire')), arrow(gap.move!.uci, 'popular')] : [];

  return (
    <div className="extend-page">
      <PageHeader
        back={repId ? `/r/${repId}` : '/repertoires'}
        backInHistory
        title={t('Étendre mon répertoire', 'Extend my repertoire')}
        subtitle={
          gap
            ? t(`${pending.length} coups à préparer${rep ? ` · ${rep.name}` : ''}`, `${pending.length} moves to prepare${rep ? ` · ${rep.name}` : ''}`)
            : rep
              ? rep.name
              : t('Tous les répertoires', 'All repertoires')
        }
      />
      {gaps.isLoading || reps.isLoading ? (
        <p className="muted">{t('Calcul…', 'Computing…')}</p>
      ) : noStats ? (
        <p className="muted">{t('Téléchargez d’abord les statistiques de votre niveau (Paramètres › Statistiques).', 'First download the statistics of your level (Settings › Statistics).')}</p>
      ) : !gap ? (
        <div className="extend-empty">
          <p>{t('Plus rien à préparer pour l’instant.', 'Nothing more to prepare for now.')}</p>
          {putOffCount > 0 && (
            <Button onClick={() => (sessionStorage.removeItem(LATER_KEY), setLater([]))}>
              {t(`Revoir ${plural(putOffCount, 'le coup remis', 'les coups remis')} à plus tard`, `See the ${plural(putOffCount, 'move', 'moves')} put off again`)}
            </Button>
          )}
        </div>
      ) : (
        <>
          {/* One decision at a time: the board stays, its position changes. */}
          <div className="extend-board">
            {where && <div className="board-rep">{where}</div>}
            <Board fen={gap.fen} orientation={color} shapes={shapes} />
          </div>
          <p className="extend-facts">
            <strong className="hole-move">{moveText(gap.line, gap.move!.san, true)}</strong>
            <span>{t(`dans ${pctOf(gap.prob)} de vos parties`, `in ${pctOf(gap.prob)} of your games`)}</span>
            {gap.share != null && <span>{t(`${pctOf(gap.share)} ici`, `${pctOf(gap.share)} here`)}</span>}
            {gap.score != null && (
              <span className={gap.score < 0.45 ? 'gap-danger' : gap.score > 0.6 ? 'gap-weak' : ''}>
                {t(`vous marquez ${Math.round(100 * gap.score)} %`, `you score ${Math.round(100 * gap.score)}%`)}
                {gap.score < 0.45 ? t(' · dangereux', ' · dangerous') : gap.score > 0.6 ? t(' · faible pour l’adversaire', ' · weak for the opponent') : ''}
              </span>
            )}
          </p>
          <GapAnalysis key={gapKey(gap)} gap={gap} color={color} me={me} />
          {/* Always in the same place, under the thumb: Ignorer, Plus tard, Préparer. */}
          <div className="extend-actions">
            <button type="button" onClick={() => void ignore()} title={t('Ce coup ne vaut pas d’être préparé : ne plus le proposer', 'Not worth preparing: never offer it again')}>
              <Icon name="close" size={22} />
              {t('Ignorer', 'Ignore')}
            </button>
            <button type="button" onClick={putOff} title={t('Le revoir après les autres', 'See it after the others')}>
              <Icon name="skip" size={22} />
              {t('Plus tard', 'Later')}
            </button>
            <button type="button" className="go" onClick={prepare} title={t('Ouvrir le répertoire avec ce coup joué, pour ajouter votre réponse', 'Open the repertoire with this move played, to add your reply')}>
              <Icon name="pencil" size={22} />
              {t('Préparer', 'Prepare')}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
