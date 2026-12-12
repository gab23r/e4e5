import { useIsRestoring, useQuery, useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Link, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { api } from './api';
import { startReviewSync } from './offline/reviews';
import { InstallPrompt } from './components/InstallPrompt';
import { useTrainingSummary } from './useTrainingSummary';
import { streakOf, useAnswers } from './activity';
import type { Me } from './api';
import { Reading } from './pages/Reading';
import { useGamesReport } from './useGamesReport';
import { useSettings } from './settings';
import { Extend } from './pages/Extend';
import { Mistakes } from './pages/Mistakes';
import { Play } from './pages/Play';
import { useLearntToday } from './training/learntToday';

// The other pages load on first visit (Home and Reading are the usual landings), and in the
// background once the app is idle, so that opening a tab never waits.
const pages = {
  Explorer: () => import('./pages/Explorer').then((m) => ({ default: m.Explorer })),
  Games: () => import('./pages/Games').then((m) => ({ default: m.Games })),
  LichessCallback: () => import('./pages/LichessCallback').then((m) => ({ default: m.LichessCallback })),
  Repertoires: () => import('./pages/Repertoires').then((m) => ({ default: m.Repertoires })),
  NewRepertoire: () => import('./pages/NewRepertoire').then((m) => ({ default: m.NewRepertoire })),
  Account: () => import('./pages/Account').then((m) => ({ default: m.Account })),
  Settings: () => import('./pages/Settings').then((m) => ({ default: m.Settings })),
  Training: () => import('./pages/Training').then((m) => ({ default: m.Training })),
};
const Explorer = lazy(pages.Explorer);
const Games = lazy(pages.Games);
const LichessCallback = lazy(pages.LichessCallback);
const Repertoires = lazy(pages.Repertoires);
const NewRepertoire = lazy(pages.NewRepertoire);
const Account = lazy(pages.Account);
const Settings = lazy(pages.Settings);
const Training = lazy(pages.Training);
function prefetchPages() {
  const idle = window.requestIdleCallback ?? ((f: () => void) => setTimeout(f, 2000));
  idle(() => Object.values(pages).forEach((load) => void load().catch(() => {})));
}
import { t } from './i18n';
import { AppbarSlot, Button, Icon, Menu, plural, type IconName } from './ui';

/**
 * The five sections: build, train (the app opens there: learn, review, the mistakes), play (a
 * game against the bot), explore, and what the games show.
 */
const SECTIONS: { to: string; label: string; icon: IconName; active: (path: string) => boolean }[] = [
  { to: '/repertoires', label: t('Répertoires', 'Repertoires'), icon: 'book', active: (p) => p.startsWith('/repertoires') || p === '/extend' || (p.startsWith('/r/') && !p.endsWith('/train')) },
  { to: '/train', label: t('Entraîner', 'Train'), icon: 'target', active: (p) => p.endsWith('/train') || p === '/mistakes' },
  { to: '/play', label: t('Jouer', 'Play'), icon: 'play', active: (p) => p === '/play' },
  { to: '/explorer', label: t('Explorer', 'Explore'), icon: 'compass', active: (p) => p.startsWith('/explorer') },
  { to: '/games', label: t('Mes parties', 'My games'), icon: 'games', active: (p) => p.startsWith('/games') },
];

/** /r/:id/read (Apprendre, before it absorbed the editor): the repertoire, same parameters. */
function RedirectRead() {
  const { id } = useParams();
  const { search } = useLocation();
  return <Navigate to={`/r/${id}${search}`} replace />;
}

/** Old addresses, kept working. */
function Redirect({ to }: { to: string }) {
  const { search } = useLocation();
  return <Navigate to={to + search} replace />;
}

/** The database of this device could not be opened; the app asks again every 30 s. */
function Unreachable({ retry, retrying, error }: { retry: () => void; retrying: boolean; error: unknown }) {
  return (
    <div className="page narrow stack">
      <p className="notice error">{localProblem(error)}</p>
      <div>
        <Button onClick={retry} disabled={retrying}>
          {t('Réessayer', 'Try again')}
        </Button>
      </div>
    </div>
  );
}

/**
 * The database of this device could not be opened: most often
 * mansuba is open in another tab (the browser lets one tab at a time hold it). The app asks again
 * every 30 s, so closing the other tab is enough.
 */
function localProblem(error: unknown): string {
  const why = error instanceof Error ? error.message : String(error);
  // The worker's message (local/sqlite.worker.ts) is always in French.
  return why.includes('autre onglet')
    ? t('mansuba est déjà ouvert dans un autre onglet : fermez-le, cette page reprend d’elle-même (ou rechargez-la).', 'mansuba is already open in another tab: close it, this page resumes by itself (or reload it).')
    : t(`Les données de cet appareil n’ont pas pu être ouvertes (${why}). Rechargez la page.`, `The data of this device could not be opened (${why}). Reload the page.`);
}

/**
 * Everything is on the device: only its database failing to open is said. Being offline is not
 * (it matters only for Lichess and Chess.com, whose screens say when they cannot be reached).
 */
function DatabaseBanner({ error }: { error: unknown }) {
  return error ? <p className="notice error offline-banner" role="status">{localProblem(error)}</p> : null;
}

function Badge({ n, label, blue = false }: { n: number; label: string; blue?: boolean }) {
  if (n <= 0) return null;
  return (
    <span className={`tab-badge${blue ? ' learn' : ''}`} aria-label={label} title={label}>
      {n > 99 ? '99+' : n}
    </span>
  );
}

/** Mes parties: the errors of my games (moves played instead of the prepared ones), not ignored. */
function GamesBadge() {
  const n = useGamesReport({ names: false }).data?.inbox.errorCount ?? 0;
  return <Badge n={n} label={t(`${plural(n, 'erreur', 'erreurs')} dans vos parties`, `${plural(n, 'error', 'errors')} in your games`)} />;
}

export function App() {
  const qc = useQueryClient();
  const { pathname, search } = useLocation();
  const restoring = useIsRestoring();
  // Asked again every 30 s while the database cannot be opened (mansuba open in another tab).
  const me = useQuery({ queryKey: ['me'], queryFn: api.me, retry: false, refetchInterval: (q) => (q.state.error ? 30_000 : false) });
  const userId = me.data?.id;
  // Training answers waiting in the queue are recorded from here.
  useEffect(() => (userId ? startReviewSync(qc, userId) : undefined), [qc, userId]);
  useEffect(prefetchPages, []);
  // Badge of the Entraîner tab: lines to review today, plus the lines studied in Apprendre not
  // reviewed yet (no daily quota).
  const summary = useTrainingSummary(me.data);
  // Home page: my series of days in a row, in the app bar.
  // A repertoire and play mode: no tab bar on a phone, left with the back button.
  const editing = /^\/r\/[^/]+\/?$/.test(pathname);
  const playing = pathname.endsWith('/train') && new URLSearchParams(search).get('mode') === 'test';
  const noTabbar = editing || playing;
  // The streak, in the app bar: on the home page and the training's screen.
  const withStreak = pathname === '/train';
  const streak = streakOf(useAnswers(withStreak && !!me.data).answers.data);
  // Where the page header goes on a phone (ui.tsx PageHeader).
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const active = (summary.data ?? []).filter((s) => s.active);
  const toTrain =
    active.reduce((n, s) => n + s.dueLines, 0) +
    active.reduce((n, s) => n + s.availableLines, 0);
  // Blue: new lines left to learn today (as on Réviser › Apprendre), the daily number counting down.
  const learntToday = useLearntToday();
  const { newPerDay } = useSettings();
  const toLearn = Math.max(0, Math.min(newPerDay - learntToday, active.reduce((n, s) => n + s.learnableLines, 0)));
  const badge = (to: string) =>
    to === '/train' ? (
      <span className="tab-badges">
        <Badge n={toLearn} blue label={t(`${toLearn} nouvelles lignes à apprendre aujourd’hui`, `${toLearn} new lines to learn today`)} />
        <Badge n={toTrain} label={t(`${toTrain} lignes à revoir aujourd’hui`, `${toTrain} lines to review today`)} />
      </span>
    ) : to === '/games' ? (
      <GamesBadge />
    ) : null;

  if (restoring || me.isLoading) return null;
  if (!me.data) return <Unreachable retry={() => void me.refetch()} retrying={me.isFetching} error={me.error} />;
  return (
    <div className={noTabbar ? 'shell no-tabbar' : 'shell'}>
      <header className="appbar">
        <Link to="/train" className="brand" title="mansuba">
          <img className="brand-mark" src={`${import.meta.env.BASE_URL}icons/icon.svg`} alt="mansuba" />
        </Link>
        {/* Phone: the page's header (back, title, actions), instead of the app's name. */}
        <div className="appbar-slot" ref={setSlot} />
        {/* Laptop: the sections down a rail on the left (icon and label, as the phone's tab bar). */}
        <nav className="appnav">
          {SECTIONS.map((s) => (
            <Link key={s.to} to={s.to} className={s.active(pathname) ? 'active' : ''} aria-current={s.active(pathname) ? 'page' : undefined}>
              <Icon name={s.icon} size={22} />
              <span className="appnav-label">{s.label}</span>
              {badge(s.to)}
            </Link>
          ))}
        </nav>
        <div className="spacer" />
        {withStreak && streak > 0 && (
          <span className="appbar-streak" title={t(plural(streak, 'jour d’affilée d’entraînement', 'jours d’affilée d’entraînement'), `${plural(streak, 'day', 'days')} of training in a row`)}>
            🔥 {streak}
          </span>
        )}
        {/* Laptop rail: the settings at its foot, beside the account. */}
        <Link to="/settings" className={`appbar-settings${pathname === '/settings' ? ' active' : ''}`} title={t('Paramètres', 'Settings')} aria-label={t('Paramètres', 'Settings')}>
          <Icon name="settings" size={20} />
          <span className="appnav-label">{t('Paramètres', 'Settings')}</span>
        </Link>
        <Menu
          trigger={me.data.username.slice(0, 1).toUpperCase()}
          title={t('Compte', 'Account')}
          label={me.data.username}
          items={[
            { label: t('Mon compte', 'My account'), to: '/account' },
            { label: t('Paramètres', 'Settings'), to: '/settings' },
          ]}
        />
      </header>

      <DatabaseBanner error={me.error} />

      <AppbarSlot.Provider value={slot}>
      <main className="page">
        <Suspense fallback={null}>
        <Routes>
          {/* The home page is the training's screen now (old links kept working). */}
          <Route path="/" element={<Redirect to="/train" />} />
          <Route path="/games" element={<Games />} />
          <Route path="/repertoires" element={<Repertoires me={me.data} />} />
          <Route path="/repertoires/new" element={<NewRepertoire me={me.data} />} />
          <Route path="/r/:id" element={<Reading me={me.data} />} />
          {/* Formerly Apprendre, beside an editor now merged into it. */}
          <Route path="/r/:id/read" element={<RedirectRead />} />
          <Route path="/r/:id/train" element={<Training me={me.data} />} />
          <Route path="/train" element={<Training me={me.data} />} />
          <Route path="/extend" element={<Extend me={me.data} />} />
          <Route path="/mistakes" element={<Mistakes />} />
          <Route path="/play" element={<Play me={me.data} />} />
          <Route path="/explorer" element={<Explorer me={me.data} />} />
          <Route path="/gaps" element={<Redirect to="/games" />} />
          <Route path="/settings" element={<Settings me={me.data} />} />
          <Route path="/account" element={<Account me={me.data} />} />
          <Route path="/lichess-callback" element={<LichessCallback />} />
          {/* Former French addresses. */}
          <Route path="/parties" element={<Redirect to="/games" />} />
          <Route path="/lacunes" element={<Redirect to="/games" />} />
          <Route path="/compte" element={<Redirect to="/account" />} />
          <Route path="/repertoires/nouveau" element={<Redirect to="/repertoires/new" />} />
          <Route path="/bilan/*" element={<Redirect to="/games" />} />
          <Route path="/stats" element={<Redirect to="/games" />} />
          <Route path="*" element={<Redirect to="/train" />} />
        </Routes>
        </Suspense>
      </main>
      </AppbarSlot.Provider>

      <InstallPrompt />

      {!noTabbar && (
      <nav className="tabbar">
        {SECTIONS.map((s) => (
          <Link key={s.to} to={s.to} className={s.active(pathname) ? 'active' : ''}>
            <Icon name={s.icon} size={22} />
            {s.label}
            {badge(s.to)}
          </Link>
        ))}
      </nav>
      )}
    </div>
  );
}
