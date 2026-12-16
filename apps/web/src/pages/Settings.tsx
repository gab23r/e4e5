import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import type { Me } from '../api';
import { RatingRange } from '../components/RatingRange';
import { explorerParams, SPEED_CHOICES, SPEED_NAMES, useSettings, type LearnOrder, type SpeedChoice } from '../settings';
import { lang, setLang, t, type Lang } from '../i18n';
import { Button, PageHeader, plural, Tabs } from '../ui';
import { bucketLabel, mo, useLocalStats } from '../useLocalStats';
import { useQueryClient } from '@tanstack/react-query';
import { downloadBackup, parseBackup, restoreBackup } from '../local/backup';
import { persister } from '../offline/persist';

const PERIODS = [
  { days: 30, label: t('30 derniers jours', 'Last 30 days') },
  { days: 90, label: t('3 derniers mois', 'Last 3 months') },
  { days: 365, label: t('12 derniers mois', 'Last 12 months') },
  { days: 0, label: t('Toutes les parties', 'All games') },
];
const GAME_SPEEDS = ['bullet', 'blitz', 'rapid', 'classical', 'daily'];

/** Paramètres: the app's settings (games analysed, statistics, training, board). Accounts: Account page. */
export function Settings({ me }: { me: Me }) {
  const settings = useSettings();
  /** Today's lines to study chosen again (Réinitialiser): said once done. */
  const [linesReset, setLinesReset] = useState(false);
  const ex = explorerParams(me, settings.speed, settings.range);
  useScrollToHash();

  const toggleSpeed = (s: string) =>
    settings.setGamesSpeeds(settings.gamesSpeeds.includes(s) ? settings.gamesSpeeds.filter((x) => x !== s) : [...settings.gamesSpeeds, s]);

  return (
    <div className="narrow-page stack">
      <PageHeader
        title={t('Paramètres', 'Settings')}
        subtitle={t(
          <>Comptes Lichess et Chess.com, mot de passe : <Link to="/account">Mon compte</Link></>,
          <>Lichess and Chess.com accounts, password: <Link to="/account">My account</Link></>,
        )}
      />

      <section className="card" id="language">
        <div className="setting">
          <div className="what"><strong>Langue / Language</strong></div>
          <Tabs<Lang>
            tabs={[
              { id: 'fr', label: 'Français' },
              { id: 'en', label: 'English' },
            ]}
            value={lang}
            onChange={setLang}
          />
        </div>
      </section>

      <section className="card" id="games">
        <h3>{t('Parties analysées', 'Games analysed')}</h3>
        <div className="setting">
          <div className="what">
            <strong>{t('Période', 'Period')}</strong>
            <div className="hint">{t('Les parties prises en compte dans Mes parties.', 'The games taken into account in My games.')}</div>
          </div>
          <select value={settings.gamesDays} onChange={(e) => settings.setGamesDays(Number(e.target.value))}>
            {PERIODS.map((p) => (
              <option key={p.days} value={p.days}>{p.label}</option>
            ))}
          </select>
        </div>
        <div className="setting">
          <div className="what"><strong>{t('Cadences', 'Speeds')}</strong></div>
          <div className="row">
            {GAME_SPEEDS.map((s) => (
              <label key={s} className="check">
                <input type="checkbox" checked={settings.gamesSpeeds.includes(s)} onChange={() => toggleSpeed(s)} /> {SPEED_NAMES[s]}
              </label>
            ))}
          </div>
        </div>
      </section>

      <section className="card" id="statistics">
        <h3>{t('Statistiques d’ouvertures', 'Opening statistics')}</h3>
        <p className="muted small-text">
          {t(
            'Les coups joués par les joueurs Lichess de votre niveau : flèches, tableaux, coups manquants, adversaire de l’entraînement.',
            'The moves played by Lichess players of your level: arrows, tables, missing moves, training opponent.',
          )}
        </p>
        <div className="setting">
          <div className="what"><strong>{t('Cadence', 'Speed')}</strong></div>
          <select value={settings.speed} onChange={(e) => settings.setSpeed(e.target.value as SpeedChoice)}>
            {(Object.keys(SPEED_CHOICES) as SpeedChoice[]).map((s) => (
              <option key={s} value={s}>{SPEED_CHOICES[s]}</option>
            ))}
          </select>
        </div>
        <div className="setting">
          <div className="what">
            <strong>{t('Niveau des joueurs', 'Players’ level')}</strong>
            <div className="hint">
              {ex.source
                ? t(`Automatique : autour de votre classement ${ex.source} (${ex.rating}).`, `Automatic: around your ${ex.source} rating (${ex.rating}).`)
                : t('Automatique : autour de 1500 (aucun classement connu).', 'Automatic: around 1500 (no known rating).')}{' '}
              {t(
                'Les classements Chess.com sont en général plus bas que ceux de Lichess à force égale : ajustez la tranche à vos adversaires.',
                'Chess.com ratings are usually lower than Lichess ones for the same strength: adjust the range to your opponents.',
              )}
            </div>
          </div>
          <div style={{ minWidth: 240, flex: 1 }}>
            <RatingRange current={ex.ratings} />
          </div>
        </div>
      </section>

      <section className="card" id="board">
        <h3>{t('Échiquier', 'Board')}</h3>
        <div className="setting">
          <div className="what">
            <strong>{t('Sons des coups', 'Move sounds')}</strong>
            <div className="hint">{t('Un son à chaque coup joué et à chaque prise (sons de Lichess).', 'A sound for every move played and every capture (Lichess sounds).')}</div>
          </div>
          <label className="check">
            <input type="checkbox" checked={settings.sound} onChange={(e) => settings.setSound(e.target.checked)} /> {t('Activés', 'On')}
          </label>
        </div>
        <div className="setting">
          <div className="what">
            <strong>{t('Vibration sur erreur', 'Vibrate on mistakes')}</strong>
            <div className="hint">{t('Sur téléphone, le coup qui n’est pas dans votre répertoire fait vibrer.', 'On phones, a move that is not in your repertoire makes the phone vibrate.')}</div>
          </div>
          <label className="check">
            <input type="checkbox" checked={settings.haptics} onChange={(e) => settings.setHaptics(e.target.checked)} /> {t('Activée', 'On')}
          </label>
        </div>
      </section>

      <section className="card" id="training">
        <h3>{t('Entraînement et préparation', 'Training and preparation')}</h3>
        <div className="setting">
          <div className="what">
            <strong>{t('Ordre des coups adverses', 'Order of the opponent’s moves')}</strong>
            <div className="hint">
              {settings.learnOrder === 'frequency'
                ? t(
                    'Les coups de l’adversaire les plus joués à votre niveau d’abord (statistiques Lichess), vos coups dans l’ordre du PGN. Pour la lecture des chapitres (Répertoires) et les lignes à étudier (Accueil).',
                    'The opponent’s moves most played at your level first (Lichess statistics), your moves in the PGN’s order. For reading the chapters (Repertoires) and the lines to study (Home).',
                  )
                : t(
                    'L’ordre du répertoire (PGN) partout : la ligne principale d’abord, puis les variantes. Pour la lecture des chapitres (Répertoires) et les lignes à étudier (Accueil).',
                    'The repertoire’s order (PGN) everywhere: the main line first, then the variations. For reading the chapters (Repertoires) and the lines to study (Home).',
                  )}
            </div>
          </div>
          <select value={settings.learnOrder} onChange={(e) => settings.setLearnOrder(e.target.value as LearnOrder)} aria-label={t('Ordre des coups adverses', 'Order of the opponent’s moves')}>
            <option value="frequency">{t('Les plus joués à mon niveau', 'Most played at my level')}</option>
            <option value="repertoire">{t('Ordre du répertoire (PGN)', 'Repertoire order (PGN)')}</option>
          </select>
        </div>
        {/* Today's lines are kept until the next day, the lines put aside (×) for good: chosen again. */}
        <div className="setting">
          <div className="what">
            <strong>{t('Lignes à étudier aujourd’hui', 'Lines to study today')}</strong>
            <div className="hint">
              {t(
                'Choisies une fois par jour, et celles écartées (×) ne reviennent plus. Les choisir à nouveau, celles écartées comprises.',
                'Chosen once a day, and the ones put aside (×) never come back. Choose them again, the ones put aside included.',
              )}
            </div>
          </div>
          <Button
            size="sm"
            onClick={() => {
              localStorage.removeItem('studyLinesToday5');
              localStorage.removeItem('studyLinesIgnored');
              setLinesReset(true);
            }}
            disabled={linesReset}
          >
            {linesReset ? t('Réinitialisées ✓', 'Reset ✓') : t('Réinitialiser', 'Reset')}
          </Button>
        </div>
        <div className="setting">
          <div className="what">
            <strong>{t('Séance du jour', 'Daily session')}</strong>
            <div className="hint">
              {t(
                'Le nombre de coups à travailler chaque jour, révisions et nouveaux coups mêlés. La séance finie, vous pouvez continuer.',
                'How many moves to work on each day, reviews and new moves together. Once the session is over, you can go on.',
              )}
            </div>
          </div>
          <select value={settings.sessionSize} onChange={(e) => settings.setSessionSize(Number(e.target.value))} aria-label={t('Séance du jour', 'Daily session')}>
            {[10, 20, 30, 40, 60, 80, 100].map((n) => (
              <option key={n} value={n}>{t(`${n} coups`, `${n} moves`)}</option>
            ))}
          </select>
        </div>
        <div className="setting">
          <div className="what">
            <strong>{t('Nouveaux coups par jour', 'New moves a day')}</strong>
            <div className="hint">
              {t(
                'L’entraînement mêle révisions et nouveaux coups, les plus utiles pour gagner vos parties d’abord. Chaque coup appris revient en révision pendant des mois : cette limite garde la charge raisonnable. Vous pouvez continuer au-delà (en avance).',
                'The training mixes reviews and new moves, the most useful to win your games first. Each move learnt comes back in reviews for months: this limit keeps the load reasonable. You can go on past it (ahead).',
              )}
            </div>
          </div>
          <select value={settings.newPerDay} onChange={(e) => settings.setNewPerDay(Number(e.target.value))} aria-label={t('Nouveaux coups par jour', 'New moves a day')}>
            {[0, 5, 10, 20, 30, 50].map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
        </div>
        <div className="setting">
          <div className="what">
            <strong>{t('Temps pour répondre', 'Time to answer')}</strong>
            <div className="hint">
              {t(
                'En partie contre l’adversaire (Accueil › Jouer contre…), pour chaque coup à jouer (pas en révision). Temps écoulé : compté comme une erreur, la réponse est montrée.',
                'In a game against the opponent (Home › Play against…), for each move to play (not in review). Time up: counted as a mistake, the answer is shown.',
              )}
            </div>
          </div>
          <select value={settings.answerSeconds} onChange={(e) => settings.setAnswerSeconds(Number(e.target.value))}>
            {[5, 10, 15, 20, 30, 0].map((n) => (
              <option key={n} value={n}>{n === 0 ? t('Sans limite', 'No limit') : `${n} s`}</option>
            ))}
          </select>
        </div>
      </section>

      <LocalModeSetting ratings={ex.ratings} />

      <BackupSetting />

      {/* Absolute address: in the mobile app, it opens in the system browser. */}
      <p className="muted small-text">
        <a href="https://mansuba.app/privacy.html" target="_blank" rel="noreferrer">
          {t('Politique de confidentialité', 'Privacy policy')}
        </a>
      </p>
    </div>
  );
}

/**
 * Sauvegarde: everything on this device in one file (local/backup.ts), and back. The browser keeps
 * the data per address and per device: this is how it moves to another one.
 */
function BackupSetting() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState<'export' | 'restore' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy('export');
    setError(null);
    try {
      await downloadBackup();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };
  const restore = async (file: File) => {
    setError(null);
    try {
      const backup = parseBackup(await file.text());
      const when = new Date(backup.exportedAt).toLocaleString();
      if (!confirm(t(`Remplacer toutes les données de cet appareil par la sauvegarde du ${when} ?`, `Replace all the data on this device with the backup of ${when}?`))) return;
      setBusy('restore');
      await restoreBackup(backup);
      // The cached answers describe the data replaced: dropped, the app reopened on the backup.
      qc.clear();
      await persister.removeClient();
      location.assign(`${import.meta.env.BASE_URL}repertoires`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(null);
    }
  };
  return (
    <section className="card" id="backup">
      <h3>{t('Sauvegarde', 'Backup')}</h3>
      <div className="setting setting-block">
        <div className="what">
          <strong>{t('Vos données dans un fichier', 'Your data in a file')}</strong>
          <div className="hint">
            {t(
              'Répertoires, progression d’entraînement, parties et réglages restent sur cet appareil. Exportez-les pour les retrouver sur un autre appareil ou un autre navigateur (les statistiques se téléchargent à nouveau).',
              'Repertoires, training progress, games and settings stay on this device. Export them to find them on another device or browser (the statistics are downloaded again).',
            )}
          </div>
          {error && <div className="hint error">{error}</div>}
        </div>
        <div className="row">
          <Button size="sm" variant="primary" onClick={() => void save()} disabled={busy !== null}>
            {busy === 'export' ? t('Export…', 'Exporting…') : t('Exporter mes données', 'Export my data')}
          </Button>
          <label className={`btn btn-sm${busy !== null ? ' disabled' : ''}`} aria-disabled={busy !== null}>
            {busy === 'restore' ? t('Restauration…', 'Restoring…') : t('Restaurer une sauvegarde', 'Restore a backup')}
            <input
              type="file"
              accept="application/json,.json"
              hidden
              disabled={busy !== null}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void restore(file);
              }}
            />
          </label>
        </div>
      </div>
    </section>
  );
}

/** The statistics files, downloaded on this device. */
function LocalModeSetting({ ratings }: { ratings: number[] }) {
  return (
    <section className="card" id="local">
      <h3>{t('Statistiques', 'Statistics')}</h3>
      <LocalStatsSetting ratings={ratings} />
    </section>
  );
}

/**
 * Statistics on the device: the files per rating bucket of the Lichess game database,
 * downloaded here (local/stats.ts). The buckets of the
 * settings are marked: with all of them here, the explorer, the search at my level and the
 * missing moves are computed on the device.
 */
function LocalStatsSetting({ ratings }: { ratings: number[] }) {
  const { index, offered, here, missing, busy, error, download, remove, downloadMissing: downloadMine } = useLocalStats(ratings);
  return (
    <div className="setting setting-block">
      <div className="what">
        <strong>{t('Statistiques sur cet appareil', 'Statistics on this device')}</strong>
        <div className="hint">
          {t('Les parties de la base Lichess', 'The games of the Lichess database')}
          {index ? ` (${index.period.since === index.period.until ? index.period.since : `${index.period.since}${t(' à ', ' to ')}${index.period.until}`})` : ''}
          {t(
            ', une tranche Elo par fichier. Avec toutes les tranches de vos réglages (marquées ●), l’explorateur, la recherche à votre niveau et les coups manquants sont calculés sur l’appareil ; sans elles, pas de statistiques.',
            ', one Elo range per file. With all the ranges of your settings (marked ●), the explorer, the search at your level and the missing moves are computed on the device; without them, no statistics.',
          )}
        </div>
        {error && <div className="hint error">{error}</div>}
      </div>
      {offered.length > 0 && (
        <table className="stats-files">
          <tbody>
            {offered.map((f, i) => (
              <tr key={f.bucket}>
                <td>
                  {ratings.includes(f.bucket) ? '● ' : ''}
                  {bucketLabel(f.bucket, offered[i + 1]?.bucket)}
                </td>
                <td className="muted">{plural(f.positions, 'position', 'positions')}</td>
                <td className="muted">{mo(f.bytes)}</td>
                <td>
                  {busy[f.bucket] ? (
                    <span className="muted">{busy[f.bucket]}</span>
                  ) : here.has(f.bucket) ? (
                    <button className="link" onClick={() => remove(f.bucket)}>
                      {t('Supprimer', 'Delete')}
                    </button>
                  ) : (
                    <button onClick={() => download(f)}>{t('Télécharger', 'Download')}</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {missing.length > 0 && !Object.keys(busy).length && (
        <button onClick={downloadMine}>
          {t('Télécharger les tranches de mes réglages', 'Download the ranges of my settings')} ({mo(missing.reduce((n, f) => n + f.bytes, 0))})
        </button>
      )}
    </div>
  );
}

/** /settings#statistics, /account#accounts: open on that section. */
export function useScrollToHash() {
  const { hash } = useLocation();
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' });
  }, [hash]);
}
