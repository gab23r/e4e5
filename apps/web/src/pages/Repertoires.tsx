import { START_FEN, type Color } from '@mansuba/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { readingOf } from '../readingProgress';
import { api, type Me, type RepertoireSummary, type TrainingSummary } from '../api';
import { locale, t } from '../i18n';
import { useTrainingSummary } from '../useTrainingSummary';
import { Button, EmptyState, Icon, Menu, PageHeader, Switch, Tabs, plural } from '../ui';
import { useGaps } from '../useGaps';

import { lineText } from '../chessText';
import { useLongPress } from '../components/useLongPress';
import { MiniBoard } from '../components/MiniBoard';

const COLORS: { color: Color; label: string }[] = [
  { color: 'white', label: t('Avec les Blancs', 'With White') },
  { color: 'black', label: t('Avec les Noirs', 'With Black') },
];

type ColorFilter = 'all' | Color;

/** Lower case without accents, for the search. */
const norm = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const oneOf = <T extends string>(v: string | null, ids: readonly T[], def: T): T => (ids.includes(v as T) ? (v as T) : def);

export function Repertoires({ me }: { me: Me }) {
  const reps = useQuery({ queryKey: ['repertoires'], queryFn: api.repertoires });
  const summary = useTrainingSummary(me);
  const counts = new Map((summary.data ?? []).map((s) => [s.repertoireId, s]));
  const gaps = useGaps(me, (reps.data?.length ?? 0) > 0);
  // Missing moves of each repertoire: frequent opponent moves it does not answer (gap finder).
  // The gaps come most frequent first: the first one of a repertoire is the one its badge opens.
  const missing = new Map<string, number>();
  const firstGap = new Map<string, string>();
  for (const g of [...(gaps.data?.white?.gaps ?? []), ...(gaps.data?.black?.gaps ?? [])]) {
    // (As many as its queue "Étendre" holds.)
    if (!g.repertoireId) continue;
    missing.set(g.repertoireId, (missing.get(g.repertoireId) ?? 0) + 1);
    if (!firstGap.has(g.repertoireId)) firstGap.set(g.repertoireId, g.fen);
  }

  // Filters live in the URL: they survive opening a repertoire and coming back.
  const [params, setParams] = useSearchParams();
  const query = params.get('q') ?? '';
  const colorFilter = oneOf<ColorFilter>(params.get('color'), ['all', 'white', 'black'], 'all');
  // The paused repertoires shown or not (?paused=0: hidden).
  const showPaused = params.get('paused') !== '0';
  const setParam = (key: string, value: string, def: string) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (value === def) next.delete(key);
        else next.set(key, value);
        return next;
      },
      { replace: true },
    );

  const list = reps.data ?? [];
  const byColor = (c: Color) => list.filter((r) => r.color === c).length;
  const q = norm(query.trim());
  const matches = (r: RepertoireSummary) => {
    if (q && !norm(r.name).includes(q) && !r.chapters?.some((c) => norm(c.name).includes(q))) return false;
    if (colorFilter !== 'all' && r.color !== colorFilter) return false;
    return showPaused || r.active;
  };
  const byName = (a: RepertoireSummary, b: RepertoireSummary) => a.name.localeCompare(b.name, locale, { sensitivity: 'base', numeric: true });
  // The most recent first.
  const compare = (a: RepertoireSummary, b: RepertoireSummary) => b.createdAt.localeCompare(a.createdAt) || byName(a, b);
  const shown = list.filter(matches).sort(compare);
  const filtered = q !== '' || colorFilter !== 'all' || !showPaused;
  const pausedCount = list.filter((r) => !r.active).length;

  return (
    <div className="narrow-page">
      <PageHeader
        title={t('Répertoires', 'Repertoires')}
        subtitle={list.length ? t(plural(list.length, 'répertoire', 'répertoires'), plural(list.length, 'repertoire', 'repertoires')) : undefined}
        actions={
          list.length > 0 && (
            <>
              {/* The opponent moves not prepared, one at a time (all repertoires). */}
              <Button variant="ghost" icon="compass" to="/extend" title={t('Étendre mon répertoire : les coups adverses non préparés, un par un', 'Extend my repertoire: the opponent moves not prepared, one at a time')}>
                {t('Étendre', 'Extend')}
              </Button>
              <Button variant="primary" icon="plus" to="/repertoires/new">{t('Nouveau', 'New')}</Button>
            </>
          )
        }
      />

      {reps.isLoading && <p className="muted">{t('Chargement…', 'Loading…')}</p>}
      {!reps.isLoading && list.length === 0 && (
        <EmptyState
          title={t('Aucun répertoire', 'No repertoire')}
          action={<Button variant="primary" icon="plus" to="/repertoires/new">{t('Créer un répertoire', 'Create a repertoire')}</Button>}
        >
          {t(
            'Un répertoire regroupe vos coups pour une couleur (par exemple « 1.e4 avec les Blancs »). Partez de zéro, ou d’une étude Lichess populaire.',
            'A repertoire groups your moves for one colour (for example “1.e4 with White”). Start from scratch, or from a popular Lichess study.',
          )}
        </EmptyState>
      )}

      {list.length > 0 && (
        <div className="rep-toolbar">
          <label className="rep-search">
            <Icon name="search" size={18} />
            <input
              type="search"
              placeholder={t('Rechercher un répertoire', 'Search repertoires')}
              aria-label={t('Rechercher un répertoire', 'Search repertoires')}
              value={query}
              onChange={(e) => setParam('q', e.target.value, '')}
            />
          </label>
          <Tabs
            value={colorFilter}
            onChange={(v) => setParam('color', v, 'all')}
            tabs={[
              { id: 'all', label: <>{t('Tous', 'All')} <span className="count">{list.length}</span></> },
              { id: 'white', label: <><span className="dot white" /> {t('Blancs', 'White')} <span className="count">{byColor('white')}</span></> },
              { id: 'black', label: <><span className="dot black" /> {t('Noirs', 'Black')} <span className="count">{byColor('black')}</span></> },
            ]}
          />
          {pausedCount > 0 && (
            // Compact (switch, pause mark, count) to stay on the row of the colour tabs.
            <label className="rep-paused-filter" title={t(`Afficher les répertoires en pause (${pausedCount})`, `Show the paused repertoires (${pausedCount})`)}>
              <Switch on={showPaused} onChange={() => setParam('paused', showPaused ? '0' : '1', '1')} label={t('Afficher les répertoires en pause', 'Show the paused repertoires')} />
              <Icon name="pause" size={14} />
              <span className="count">{pausedCount}</span>
            </label>
          )}
        </div>
      )}

      {list.length > 0 && filtered && (
        <div className="rep-results muted">
          {shown.length ? t(`${shown.length} sur ${list.length}`, `${shown.length} of ${list.length}`) : t('Aucun répertoire ne correspond', 'No repertoire matches')}
          <button type="button" className="link" onClick={() => setParams({}, { replace: true })}>{t('Effacer les filtres', 'Clear filters')}</button>
        </div>
      )}

      {/* Grouped by colour when both are shown, a single list otherwise. */}
      {(colorFilter === 'all' ? COLORS : COLORS.filter((c) => c.color === colorFilter)).map(({ color: c, label }) => {
        const own = shown.filter((r) => r.color === c);
        if (!own.length) return null;
        return (
          <section key={c}>
            {colorFilter === 'all' && <h4 className="section-title">{label} <span className="count">{own.length}</span></h4>}
            <div className="rep-list">
              {own.map((r) => (
                <RepertoireRow
                  key={r.id}
                  rep={r}
                  counts={counts.get(r.id)}
                  missing={gaps.data ? missing.get(r.id) ?? 0 : undefined}
                  firstGap={firstGap.get(r.id)}
                />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function RepertoireRow({ rep, counts, missing, firstGap }: {
  rep: RepertoireSummary;
  counts?: TrainingSummary;
  missing?: number;
  /** Position (FEN) of the most frequent missing move: Apprendre opens there, its orange arrow on the board. */
  firstGap?: string;
}) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  // The reading with the coach: the share read (kept on the device by the reading).
  const read = readingOf(rep.id).share ?? 0;
  // Begun: at least 1 % (not "0 %" after a few moves).
  const pctRead = read > 0 ? Math.max(1, Math.floor(100 * read)) : 0;
  const toggle = useMutation({
    mutationFn: () => api.setRepertoireActive(rep.id, !rep.active),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ['repertoires'] }), qc.invalidateQueries({ queryKey: ['training-summary'] }), qc.invalidateQueries({ queryKey: ['games-report'] })]),
  });
  const remove = useMutation({
    mutationFn: () => api.deleteRepertoire(rep.id),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ['repertoires'] }), qc.invalidateQueries({ queryKey: ['training-summary'] }), qc.invalidateQueries({ queryKey: ['games-report'] })]),
  });
  const askDelete = () => {
    if (confirm(t(`Supprimer le répertoire « ${rep.name} », ses chapitres et tous leurs coups ?`, `Delete the repertoire “${rep.name}”, its chapters and all their moves?`))) remove.mutate();
  };
  // Long press (touch) or right click (mouse) offers to delete the repertoire.
  const longPress = useLongPress();
  const arrows = (rep.branches ?? []).map((uci) => ({ uci, kind: 'repertoire' as const }));
  // The whole row opens the repertoire; the switch stops the click.
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  const go = (to: string) => (e: React.MouseEvent) => {
    e.stopPropagation();
    navigate(to);
  };
  // The repertoire's screen (reading, editing and training its chapters in one place).
  const open = `/r/${rep.id}`;
  return (
    <div
      className={`rep-row ${rep.active ? '' : 'paused'}`}
      onClick={() => navigate(open)}
      {...longPress(askDelete)}
    >
      <div className="rep-thumb" title={rep.trunk?.length ? lineText(rep.trunk) : t('Position initiale', 'Starting position')}>
        <MiniBoard fen={rep.trunkFen ?? START_FEN} orientation={rep.color} arrows={arrows} />
        {/* Paused: marked on the thumbnail (without the mark, it is trained). */}
        {!rep.active && (
          <span className="rep-paused-mark" title={t('En pause : pas entraîné', 'Paused: not trained')}>
            <Icon name="pause" size={22} />
          </span>
        )}
      </div>
      <div className="info">
        {/* Its other actions, out of the way: pause / resume the training, delete. */}
        <div className="rep-menu" onClick={stop}>
          <Menu
            title={t(`Actions sur ${rep.name}`, `Actions on ${rep.name}`)}
            items={[
              {
                label: rep.active ? t('Mettre en pause', 'Pause') : t('Reprendre l’entraînement', 'Resume training'),
                onClick: () => toggle.mutate(),
              },
              { label: t('Supprimer le répertoire', 'Delete the repertoire'), danger: true, onClick: askDelete },
            ]}
          />
        </div>
        <Link className="name" to={open} onClick={stop}>{rep.name}</Link>
        <div className="meta">
          {(rep.chapters?.length ?? 0) !== 1 && `${t(plural(rep.chapters?.length ?? 0, 'chapitre', 'chapitres'), plural(rep.chapters?.length ?? 0, 'chapter', 'chapters'))} · `}
          {counts ? t(plural(counts.totalLines, 'ligne', 'lignes'), plural(counts.totalLines, 'line', 'lines')) : '…'}
        </div>
        {/* Clickable: open the repertoire on its most frequent missing move (lines due and new ones: on the home page). */}
        <div className="badges">
          {!!missing && (
            <button
              type="button"
              className="badge hole"
              title={t('Coups adverses fréquents que ce répertoire ne prévoit pas encore : ouvrir le plus fréquent', 'Frequent opponent moves this repertoire does not cover yet: open the most frequent')}
              onClick={go(`/extend?rep=${rep.id}`)}
            >
              {t(plural(missing, 'coup manquant', 'coups manquants'), plural(missing, 'missing move', 'missing moves'))}
            </button>
          )}
        </div>
        {/* One action: the reading, where it was left (the button filled as far as it is read). */}
        <div className="rep-actions" onClick={stop}>
          <button
            type="button"
            className="btn btn-sm rep-read"
            // Started: on the next move not read yet.
            onClick={() => navigate(read > 0 && read < 1 ? `/r/${rep.id}?unread=1` : `/r/${rep.id}`)}
            title={
              read >= 1
                ? t('Tout est lu (100 %) : relire le répertoire', 'Everything is read (100%): read the repertoire again')
                : read > 0
                  ? t(`Reprendre au prochain coup non lu (${pctRead} % lu)`, `Go on at the next move not read yet (${pctRead}% read)`)
                  : t('Commencer la lecture (0 % lu)', 'Start reading (0% read)')
            }
            style={{ '--read': `${100 * read}%` } as React.CSSProperties}
          >
            <Icon name="nextUnread" size={18} />
            {read >= 1 ? t('Relire', 'Read again') : read > 0 ? t('Continuer la lecture', 'Go on reading') : t('Commencer la lecture', 'Start reading')}
          </button>
        </div>
      </div>
    </div>
  );
}
