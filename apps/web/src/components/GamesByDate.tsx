/**
 * Mes parties › Par partie: every game of the period, the most recent first, grouped by how long
 * ago it was played ("Aujourd'hui", "Il y a 3 jours", "Le mois dernier"…). Each game: a thumbnail
 * of the position where it left my preparation, the move that left it (orange arrow) and, when I
 * am the one who left it, my prepared move (green arrow): the arrows say who left it. Two ways on:
 * the position in Explore, the game on its site.
 */
import { playSanOn, positionFromFen } from '@mansuba/core';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { GamesReport } from '../api';
import { locale, t } from '../i18n';
import { Button, Icon } from '../ui';
import { MiniBoard, type MiniArrow } from './MiniBoard';

type Game = GamesReport['recent'][number];

const RESULT = t({ win: 'Gagnée', draw: 'Nulle', loss: 'Perdue' }, { win: 'Won', draw: 'Draw', loss: 'Lost' });
/** Games drawn at first, then this many more at a time (each thumbnail is a board). */
const PAGE = 24;
const DAY = 86_400_000;

const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
const capitalize = (s: string) => s.charAt(0).toLocaleUpperCase(locale) + s.slice(1);
/**
 * How long ago a game was played, in calendar days, as a group heading: today, yesterday, 3 days
 * ago, last week, 3 weeks ago, last month, 5 months ago, last year…
 */
export function ago(iso: string, now: Date): string {
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.max(0, Math.round((startOf(now) - startOf(new Date(iso))) / DAY));
  if (days < 7) return capitalize(relative.format(-days, 'day'));
  if (days < 30) return capitalize(relative.format(-Math.floor(days / 7), 'week'));
  if (days < 365) return capitalize(relative.format(-Math.max(1, Math.floor(days / 30.44)), 'month'));
  return capitalize(relative.format(-Math.floor(days / 365.25), 'year'));
}
const fullDate = (iso: string) => new Date(iso).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

function GameCard({ game: g }: { game: Game }) {
  // The arrows: my prepared moves when I left the preparation (green), the move that left it (orange).
  const arrows: MiniArrow[] = [];
  if (g.fen && g.kind === 'my-deviation') {
    const pos = positionFromFen(g.fen);
    for (const san of g.expected) {
      const m = playSanOn(pos.clone(), san);
      if (m) arrows.push({ uci: m.uci, kind: 'repertoire' });
    }
  }
  if (g.move) arrows.push({ uci: g.move.uci, kind: 'deviation' });
  // Explore: the position before the move that left the preparation, from my side.
  const before = g.move ? g.ucis.slice(0, -1) : g.ucis;
  const explorer = `/explorer?${new URLSearchParams({ ...(before.length ? { line: before.join(',') } : {}), ...(g.color === 'black' ? { color: 'black' } : {}) })}`;
  return (
    <article className="played-game" title={fullDate(g.playedAt)}>
      <Link to={explorer} className="played-thumb" tabIndex={-1} aria-hidden="true">
        {g.fen ? <MiniBoard fen={g.fen} orientation={g.color} arrows={arrows} /> : <div className="mini-board played-empty" />}
      </Link>
      <div className="played-who">
        <span className={`result ${g.result}`}>{RESULT[g.result]}</span>
        <span className="played-opponent">
          {/* The opponent's colour. */}
          <span className={`dot inline ${g.color === 'white' ? 'black' : 'white'}`} /> {g.opponent}
          {g.opponentRating ? <span className="muted"> {g.opponentRating}</span> : null}
        </span>
      </div>
      <div className="played-links">
        <Button size="sm" variant="ghost" icon="compass" to={explorer} title={t('Voir cette position dans l’Explorer', 'See this position in Explore')}>
          {t('Explorer', 'Explore')}
        </Button>
        <a className="btn btn-sm btn-ghost" href={g.url} target="_blank" rel="noreferrer" title={t('Ouvrir la partie', 'Open the game')}>
          <Icon name="external" size={16} /> {t('Partie', 'Game')}
        </a>
      </div>
    </article>
  );
}

/** Every game, the most recent first, grouped by how long ago it was played. */
export function GamesByDate({ games }: { games: Game[] }) {
  const [shown, setShown] = useState(PAGE);
  const now = new Date();
  const groups: { label: string; games: Game[] }[] = [];
  for (const g of games.slice(0, shown)) {
    const label = ago(g.playedAt, now);
    const last = groups.at(-1);
    if (last?.label === label) last.games.push(g);
    else groups.push({ label, games: [g] });
  }
  return (
    <div className="played-games">
      {groups.map((group) => (
        <section key={group.label} className="played-group">
          <h3>{group.label}</h3>
          <div className="played-grid">
            {group.games.map((g) => (
              <GameCard key={g.id} game={g} />
            ))}
          </div>
        </section>
      ))}
      {games.length > shown && (
        <Button variant="ghost" onClick={() => setShown(shown + PAGE)}>
          {t('Voir plus', 'Show more')} ({games.length - shown})
        </Button>
      )}
    </div>
  );
}
