/**
 * Jouer (its own tab): my repertoire played as a game. The bot only plays moves of my repertoire
 * (as often as Lichess players of its level play them), I must answer with mine, to the end of each
 * line (PlayMode). A face-à-face: the opponent across the top (in the colour of their clothes, the
 * roster of the eight below them to change), me below with the repertoire I play, Défier under the thumb.
 */
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { api, type Me, type RepertoireSummary } from '../api';
import { BotAvatar, botColor } from '../components/BotAvatar';
import { t } from '../i18n';
import { BOTS, useOpponent } from '../opponent';
import { rangeLabel, ratingFor, useSettings } from '../settings';
import { Icon, PageHeader } from '../ui';

const CHOICE_KEY = 'e4e5.playRepertoire';

export function Play({ me }: { me: Me }) {
  const reps = useQuery({ queryKey: ['repertoires'], queryFn: api.repertoires });
  const active = (reps.data ?? []).filter((r) => r.active);
  // The repertoire played (kept on this device); none or gone: all of them.
  const [choice, setChoice] = useState<string | null>(() => localStorage.getItem(CHOICE_KEY));
  const chosen = active.find((r) => r.id === choice);
  const pick = (id: string | null) => {
    if (id) localStorage.setItem(CHOICE_KEY, id);
    else localStorage.removeItem(CHOICE_KEY);
    setChoice(id);
  };
  const to = chosen ? `/r/${chosen.id}/train?mode=test` : '/train?mode=test';
  const playable = !reps.isLoading && active.length > 0;

  const opponent = useOpponent(me);
  const { speed, setBot } = useSettings();
  const mine = ratingFor(me, speed);
  const range = rangeLabel(opponent.ratings);

  // The current opponent in view when the roster scrolls sideways (very narrow screens): its row only, never the page.
  const roster = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = roster.current;
    const on = row?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (row && on && row.scrollWidth > row.clientWidth) row.scrollLeft = on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2;
  }, [opponent.name, opponent.chosen]);

  return (
    <div className="narrow-page play-page">
      <PageHeader
        title={t('Jouer', 'Play')}
        subtitle={t('Votre répertoire contre un bot qui s’y tient', 'Your repertoire vs a bot that sticks to it')}
      />
      <section className="versus" style={{ '--bot': botColor(opponent.name) } as CSSProperties} aria-label={t('Votre prochaine partie', 'Your next game')}>
        {/* The opponent: big, in their colour; the roster below them to change. */}
        <div className="versus-them">
          <div className="versus-who" key={opponent.name}>
            <BotAvatar name={opponent.name} size={112} />
            <h3 className="versus-name">{opponent.name}</h3>
            <p className="versus-level">
              <span className="versus-elo">{opponent.elo}</span>
              {opponent.chosen ? t('Choisi par vous', 'Your pick') : t('À votre niveau', 'At your level')}
            </p>
            <p className="versus-plays">
              {t(`Joue vos lignes, choisies comme les joueurs Lichess ${range}`, `Plays your lines, picked like Lichess players rated ${range}`)}
            </p>
          </div>
          <div className="versus-roster" role="radiogroup" aria-label={t('Adversaire', 'Opponent')} ref={roster}>
            <button type="button" role="radio" aria-checked={!opponent.chosen} className="roster-option auto" onClick={() => setBot(null)}
              title={t('Auto : l’adversaire de votre niveau', 'Auto: the opponent at your level')}>
              <span className="roster-auto">{t('Auto', 'Auto')}</span>
              <span className="roster-elo">{t('vous', 'you')}</span>
            </button>
            {BOTS.map((b) => {
              const on = opponent.chosen && b.name === opponent.name;
              // Auto: the opponent it stands for, marked more quietly.
              const resolved = !opponent.chosen && b.name === opponent.name;
              return (
                <button key={b.name} type="button" role="radio" aria-checked={on} className={`roster-option${resolved ? ' resolved' : ''}`} onClick={() => setBot(b.name)}
                  style={{ '--bot': botColor(b.name) } as CSSProperties} title={`${b.name} · ${b.elo}`}>
                  <BotAvatar name={b.name} size={40} />
                  <span className="roster-elo">{b.elo}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="versus-seam" aria-hidden="true"><span>VS</span></div>

        {/* Me: the repertoire I play (the heart of the game), how it goes, then Défier. */}
        <div className="versus-you">
          <div className="versus-me">
            <span className="versus-me-mark" aria-hidden="true">{me.username.slice(0, 1).toUpperCase()}</span>
            <strong>{t('Vous jouez', 'You play')}</strong>
            <span className="versus-me-rating">
              {mine.source ? `${mine.source} ${Math.round(mine.rating)}` : t('sans compte lié', 'no account linked')}
            </span>
          </div>
          <RepertoirePlayed active={active} loading={reps.isLoading} chosen={chosen} onPick={pick} />
          {playable && (
            <p className="versus-rule">
              {t('Répondez par les coups de votre répertoire, jusqu’au bout de chaque ligne. Deux erreurs sur un même coup : partie perdue.', 'Answer with your repertoire’s moves, to the end of each line. Two misses on the same move: game lost.')}
            </p>
          )}
          {playable ? (
            <Link to={to} className="btn btn-primary btn-lg versus-cta">
              <Icon name="play" size={20} />
              {t(`Défier ${opponent.name}`, `Challenge ${opponent.name}`)}
            </Link>
          ) : (
            <span className="btn btn-primary btn-lg versus-cta" aria-disabled="true">
              <Icon name="play" size={20} />
              {t(`Défier ${opponent.name}`, `Challenge ${opponent.name}`)}
            </span>
          )}
        </div>
      </section>
    </div>
  );
}

/** The repertoire played: one list by colour (two or more), its name (one), or how to get one (none). */
function RepertoirePlayed({ active, loading, chosen, onPick }: { active: RepertoireSummary[]; loading: boolean; chosen: RepertoireSummary | undefined; onPick: (id: string | null) => void }) {
  const dot = (c: 'white' | 'black' | 'both') => <span className={`side-dot ${c}`} aria-hidden="true" />;
  if (loading) return <div className="versus-rep-static muted" aria-busy="true">…</div>;
  if (!active.length)
    return (
      <p className="versus-rep-static empty">
        {t('Il faut un répertoire actif pour jouer. ', 'You need an active repertoire to play. ')}
        <Link to="/repertoires">{t('Créer ou activer un répertoire', 'Create or turn on a repertoire')}</Link>
      </p>
    );
  if (active.length === 1) {
    const r = active[0]!;
    return (
      <div className="versus-rep-static">
        {dot(r.color)}
        <span className="versus-rep-name">{r.name}</span>
        <span className="versus-rep-side">{r.color === 'white' ? t('Blancs', 'White') : t('Noirs', 'Black')}</span>
      </div>
    );
  }
  return (
    <span className="versus-rep-select">
      {dot(chosen?.color ?? 'both')}
      <select value={chosen?.id ?? ''} onChange={(e) => onPick(e.target.value || null)} aria-label={t('Répertoire joué', 'Repertoire played')}>
        <option value="">{t('Tous mes répertoires', 'All my repertoires')}</option>
        {(['white', 'black'] as const).map((c) => {
          const list = active.filter((r) => r.color === c);
          return list.length ? (
            <optgroup key={c} label={c === 'white' ? t('Avec les Blancs', 'With White') : t('Avec les Noirs', 'With Black')}>
              {list.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </optgroup>
          ) : null;
        })}
      </select>
      <Icon name="chevronDown" size={20} />
    </span>
  );
}
