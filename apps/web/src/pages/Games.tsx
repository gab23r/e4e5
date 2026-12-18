import { Link } from 'react-router-dom';
import { useGamesReport } from '../useGamesReport';
import { GameSyncInline } from '../components/GameSync';
import { GamesByDate } from '../components/GamesByDate';
import { t } from '../i18n';
import { SPEED_NAMES, useSettings } from '../settings';
import { Button, EmptyState, PageHeader, plural } from '../ui';

const PERIOD: Record<number, string> = t(
  { 30: '30 derniers jours', 90: '3 derniers mois', 365: '12 derniers mois', 0: 'toutes les parties' },
  { 30: 'last 30 days', 90: 'last 3 months', 365: 'last 12 months', 0: 'all games' },
);

/** Mes parties: every game by date, where it left my preparation. */
export function Games() {
  const { gamesDays, gamesSpeeds } = useSettings();
  const report = useGamesReport();
  const r = report.data;

  return (
    <div className="games-page stack">
      <PageHeader
        title={t('Mes parties', 'My games')}
        subtitle={
          <Link to="/settings#games" title={t('Changer dans les paramètres', 'Change in the settings')} className="muted">
            {r ? `${t(plural(r.games, 'partie', 'parties'), plural(r.games, 'game', 'games'))} · ` : ''}
            {PERIOD[gamesDays] ?? t(`${gamesDays} jours`, `${gamesDays} days`)} · {gamesSpeeds.map((s) => SPEED_NAMES[s] ?? s).join(', ')}
          </Link>
        }
      />
      <GameSyncInline />

      {report.isLoading && <p className="muted">{t('Analyse de vos parties…', 'Analysing your games…')}</p>}
      {report.error && <p className="error">{String(report.error)}</p>}
      {r && r.games === 0 && (
        <EmptyState title={t('Aucune partie', 'No games')} action={<Button to="/settings#games">{t('Paramètres des parties', 'Game settings')}</Button>}>
          {t(
            'Importez vos parties Chess.com ou Lichess, ou élargissez la période et les cadences.',
            'Import your Chess.com or Lichess games, or widen the period and the speeds.',
          )}
        </EmptyState>
      )}

      {r && r.games > 0 && <GamesByDate games={r.recent} />}
    </div>
  );
}
