/**
 * Synchronisation Lichess: every repertoire with its Lichess study, what is up to date and what
 * changed since the last sync, on each side (on Lichess: to pull; here: to push), and the pull and
 * push themselves (StudySyncDialog, PushDialog). The studies are read one after the other.
 */
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { api, ApiError, type Me, type RepertoireSummary, type StudySyncStatus } from '../api';
import { PushDialog } from '../components/PushDialog';
import { StudySyncDialog } from '../components/StudySyncDialog';
import { locale, t } from '../i18n';
import { Button, EmptyState, Icon, PageHeader, plural } from '../ui';
import { useLocation } from 'react-router-dom';

type StatusData = Awaited<ReturnType<typeof api.studySyncStatus>>;
const statusKey = (id: string) => ['lichess-sync', id];

const moves = (n: number) => t(plural(n, 'coup', 'coups'), plural(n, 'move', 'moves'));

/** The differences, as counts both ways. */
function tally(s: StudySyncStatus) {
  const sum = (f: (m: StudySyncStatus['matched'][number]) => number) => s.matched.reduce((n, m) => n + f(m), 0);
  // To pull: what Lichess has that the app has not (moves, annotations, chapters added or deleted there).
  const pull = sum((m) => m.pullAdded + m.pullRemoved + m.annotated) + s.fresh.length + s.gone.length;
  // To push: what changed here (moves, annotations, chapters only here).
  const push = sum((m) => m.pushAdded + m.pushRemoved + m.pushAnnotated) + s.onlyHere.length;
  return { pull, push };
}

/** Each chapter that differs, in words. */
function details(s: StudySyncStatus): { name: string; text: string; loss?: boolean }[] {
  const out: { name: string; text: string; loss?: boolean }[] = [];
  for (const m of s.matched) {
    const parts = [
      m.pullAdded > 0 && t(`${moves(m.pullAdded)} ajoutés sur Lichess`, `${moves(m.pullAdded)} added on Lichess`),
      m.pullRemoved > 0 && t(`${moves(m.pullRemoved)} retirés sur Lichess`, `${moves(m.pullRemoved)} removed on Lichess`),
      m.annotated > 0 && t(`${moves(m.annotated)} annotés autrement sur Lichess`, `${moves(m.annotated)} annotated differently on Lichess`),
      m.pushAdded > 0 && t(`${moves(m.pushAdded)} ajoutés ici`, `${moves(m.pushAdded)} added here`),
      m.pushRemoved > 0 && t(`${moves(m.pushRemoved)} supprimés ici`, `${moves(m.pushRemoved)} deleted here`),
      m.pushAnnotated > 0 && t(`${moves(m.pushAnnotated)} annotés autrement ici`, `${moves(m.pushAnnotated)} annotated differently here`),
    ].filter(Boolean) as string[];
    if (parts.length) out.push({ name: m.name, text: parts.join(' · ') });
  }
  for (const c of s.fresh) out.push({ name: c.name, text: t('nouveau chapitre sur Lichess', 'new chapter on Lichess') });
  for (const c of s.gone) out.push({ name: c.name, text: t('supprimé sur Lichess', 'deleted on Lichess'), loss: true });
  for (const c of s.onlyHere) out.push({ name: c.name, text: t('chapitre seulement ici', 'chapter only here') });
  return out;
}

export function LichessSync({ me }: { me: Me }) {
  const qc = useQueryClient();
  const reps = useQuery({ queryKey: ['repertoires'], queryFn: api.repertoires });
  // Opened from a repertoire's menu (#rep-id): that repertoire, once the list is there.
  const { hash } = useLocation();
  const focused = hash.startsWith('#rep-') ? hash.slice(5) : null;
  useEffect(() => {
    if (focused && reps.data) document.getElementById(`rep-${focused}`)?.scrollIntoView({ block: 'center' });
  }, [focused, !!reps.data]);
  const list = [...(reps.data ?? [])].sort((a, b) => a.name.localeCompare(b.name, locale, { sensitivity: 'base', numeric: true }));
  const linked = list.filter((r) => r.lichessStudyId);
  // One study read at a time (Lichess's rate limits): each waits for the one before.
  const statuses = useQueries({
    queries: linked.map((r, i) => {
      const before = i > 0 ? qc.getQueryState(statusKey(linked[i - 1]!.id)) : undefined;
      return {
        queryKey: statusKey(r.id),
        queryFn: () => api.studySyncStatus(r.id),
        enabled: i === 0 || (!!before && before.status !== 'pending'),
        retry: false,
        staleTime: 60_000,
      };
    }),
  });
  const byId = new Map(linked.map((r, i) => [r.id, statuses[i]!]));
  const checking = statuses.some((s) => s.isFetching);
  const [dialog, setDialog] = useState<{ kind: 'pull' | 'push'; rep: RepertoireSummary } | null>(null);
  const closeDialog = () => {
    if (dialog) void qc.invalidateQueries({ queryKey: statusKey(dialog.rep.id) });
    setDialog(null);
  };

  return (
    <div className="narrow-page stack">
      <PageHeader
        title={t('Synchronisation Lichess', 'Lichess sync')}
        subtitle={t('Vos répertoires et leurs études Lichess : ce qui est à jour, à récupérer ou à pousser.', 'Your repertoires and their Lichess studies: what is up to date, to pull or to push.')}
        back="/settings"
        actions={
          linked.length > 0 && (
            <Button variant="ghost" icon="sync" disabled={checking} onClick={() => void qc.invalidateQueries({ queryKey: ['lichess-sync'] })}>
              {checking ? t('Vérification…', 'Checking…') : t('Vérifier', 'Check')}
            </Button>
          )
        }
      />

      {!me.lichess && (
        <p className="notice small-text">
          {t('Liez votre compte Lichess pour lire vos études privées et y pousser vos répertoires. ', 'Link your Lichess account to read your private studies and push your repertoires to them. ')}
          <Button size="sm" to="/account">{t('Lier Lichess', 'Link Lichess')}</Button>
        </p>
      )}

      {reps.isLoading && <p className="muted">{t('Chargement…', 'Loading…')}</p>}
      {!reps.isLoading && list.length === 0 && (
        <EmptyState title={t('Aucun répertoire', 'No repertoire')} action={<Button variant="primary" icon="plus" to="/repertoires/new">{t('Créer un répertoire', 'Create a repertoire')}</Button>}>
          {t('Créez un répertoire, ou importez une étude Lichess, pour le synchroniser ici.', 'Create a repertoire, or import a Lichess study, to sync it here.')}
        </EmptyState>
      )}

      {list.length > 0 && (
        <ul className="lsync-list">
          {list.map((r) => {
            const q = byId.get(r.id);
            return (
              <li key={r.id} id={`rep-${r.id}`} className={`card lsync-rep${r.id === focused ? ' focused' : ''}`}>
                <SyncRow
                  rep={r}
                  data={q?.data}
                  loading={!!q && (q.isPending || q.isFetching)}
                  error={q?.error ?? null}
                  onPull={() => setDialog({ kind: 'pull', rep: r })}
                  onPush={() => setDialog({ kind: 'push', rep: r })}
                />
              </li>
            );
          })}
        </ul>
      )}

      {dialog?.kind === 'pull' && <StudySyncDialog repertoire={dialog.rep} onClose={closeDialog} />}
      {dialog?.kind === 'push' && <PushDialog repertoire={dialog.rep} onClose={closeDialog} />}
    </div>
  );
}

function SyncRow({
  rep,
  data,
  loading,
  error,
  onPull,
  onPush,
}: {
  rep: RepertoireSummary;
  data: StatusData | undefined;
  loading: boolean;
  error: Error | null;
  onPull: () => void;
  onPush: () => void;
}) {
  const qc = useQueryClient();
  // Its study deleted on Lichess: the repertoire was unlinked (the list updated).
  const unlinked = !!rep.lichessStudyId && data === null;
  useEffect(() => {
    if (unlinked) void qc.invalidateQueries({ queryKey: ['repertoires'] });
  }, [unlinked]);
  const side = rep.color === 'white' ? t('Blancs', 'White') : t('Noirs', 'Black');
  const head = (badge: ReactNode, study: ReactNode) => (
    <div className="lsync-head">
      <div className="lsync-what">
        <strong>{rep.name}</strong>
        <span className="muted small-text">
          {side} · {study}
        </span>
      </div>
      {badge}
    </div>
  );

  if (!rep.lichessStudyId || unlinked) {
    return (
      <>
        {head(
          <span className="badge">{t('Pas sur Lichess', 'Not on Lichess')}</span>,
          unlinked ? t('l’étude liée n’existe plus sur Lichess', 'the linked study no longer exists on Lichess') : t('aucune étude liée', 'no study linked'),
        )}
        <div className="row lsync-actions">
          <Button size="sm" variant="primary" icon="plus" onClick={onPush}>{t('Créer l’étude sur Lichess', 'Create the study on Lichess')}</Button>
          <Button size="sm" onClick={onPull}>{t('Lier à une étude…', 'Link to a study…')}</Button>
        </div>
      </>
    );
  }

  const studyLink = (
    <a href={`https://lichess.org/study/${rep.lichessStudyId}`} target="_blank" rel="noreferrer">
      {data?.study.name ?? t('étude Lichess', 'Lichess study')} <Icon name="external" size={12} />
    </a>
  );
  if (error) {
    const auth = error instanceof ApiError && (error.status === 401 || error.status === 403);
    return (
      <>
        {head(<span className="badge danger">{t('Erreur', 'Error')}</span>, studyLink)}
        <p className="error small-text">
          {auth ? t('Lichess refuse l’accès à cette étude : liez votre compte Lichess.', 'Lichess refuses access to this study: link your Lichess account.') : error.message}
        </p>
        <div className="row lsync-actions">
          <Button size="sm" onClick={onPull}>{t('Récupérer depuis Lichess', 'Pull from Lichess')}</Button>
          <Button size="sm" onClick={onPush}>{t('Pousser sur Lichess', 'Push to Lichess')}</Button>
        </div>
      </>
    );
  }
  if (!data) return head(<span className="badge">{loading ? t('Vérification…', 'Checking…') : t('En attente', 'Waiting')}</span>, studyLink);

  const { pull, push } = tally(data.status);
  const lines = details(data.status);
  const badge =
    pull === 0 && push === 0 ? (
      <span className="badge accent"><Icon name="check" size={14} /> {t('À jour', 'Up to date')}</span>
    ) : pull > 0 && push > 0 ? (
      <span className="badge danger">{t('Modifié des deux côtés', 'Changed on both sides')}</span>
    ) : pull > 0 ? (
      <span className="badge warn">{t('À récupérer', 'To pull')}</span>
    ) : (
      <span className="badge warn">{t('À pousser', 'To push')}</span>
    );
  return (
    <>
      {head(badge, studyLink)}
      {lines.length > 0 && (
        <ul className="lsync-details small-text">
          {lines.map((l) => (
            <li key={l.name + l.text}>
              <span className="sync-name">{l.name}</span> <span className={l.loss ? 'sync-loss' : 'muted'}>{l.text}</span>
            </li>
          ))}
        </ul>
      )}
      {lines.length > 0 && data.status.matched.some((m) => !m.exact) && (
        <p className="muted small-text">
          {t(
            'Estimation : ce répertoire n’a pas été synchronisé depuis que Mansuba retient l’état de l’étude. Ce sera exact après la prochaine récupération ou le prochain envoi.',
            'Estimated: this repertoire has not been synced since Mansuba keeps the state of the study. It will be exact after the next pull or push.',
          )}
        </p>
      )}
      {pull > 0 && push > 0 && (
        <p className="muted small-text">
          {t(
            'Récupérez d’abord : les coups ajoutés ici sont gardés, puis poussez pour envoyer le tout sur Lichess. Pousser d’abord remplacerait les chapitres sur Lichess.',
            'Pull first: the moves added here are kept; then push to send it all to Lichess. Pushing first would replace the chapters on Lichess.',
          )}
        </p>
      )}
      <div className="row lsync-actions">
        <Button size="sm" variant={pull > 0 ? 'primary' : 'secondary'} onClick={onPull}>{t('Récupérer depuis Lichess', 'Pull from Lichess')}</Button>
        <Button size="sm" variant={push > 0 && pull === 0 ? 'primary' : 'secondary'} onClick={onPush}>{t('Pousser sur Lichess', 'Push to Lichess')}</Button>
      </div>
    </>
  );
}
