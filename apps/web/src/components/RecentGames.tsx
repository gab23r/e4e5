/**
 * My last games, one card each in a row that scrolls sideways: a thumbnail of the position where
 * the game left my preparation, the move that left it (orange arrow) and, when I am the one who
 * left it, my prepared move (green arrow), with who left it and at which move. The thumbnail opens
 * the position in Explore (to prepare it); the opponent's line opens the game on its site.
 */
import { playSanOn, positionFromFen } from '@mansuba/core';
import { Link } from 'react-router-dom';
import type { GamesReport, RepertoireSummary } from '../api';
import { locale, t } from '../i18n';
import { Icon } from '../ui';
import { MiniBoard, type MiniArrow } from './MiniBoard';

type RecentGame = GamesReport['recent'][number];

const RESULT = t({ win: 'Gagnée', draw: 'Nulle', loss: 'Perdue' }, { win: 'Won', draw: 'Draw', loss: 'Lost' });
const day = (iso: string) => new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short' });
/** The move of ply `ply` (0 = White's first), numbered: "7. Bc4", "7… a6". */
const numbered = (ply: number, san: string) => `${Math.floor(ply / 2) + 1}${ply % 2 === 0 ? '.' : '…'} ${san}`;
/** The move number of ply `ply`. */
const moveNo = (ply: number) => Math.floor(ply / 2) + 1;

/** What happened in the game, said in a few words, and the moves to colour (the arrows' legend). */
function story(g: RecentGame): { title: string; detail: React.ReactNode } {
  const played = g.move && <span className="recent-played">{numbered(g.ply, g.move.san)}</span>;
  const expected = g.expected.length > 0 && (
    <span className="recent-expected">{g.expected.join(t(' ou ', ' or '))}</span>
  );
  switch (g.kind) {
    case 'my-deviation':
      return {
        title: t(`Vous avez dévié au coup ${moveNo(g.ply)}`, `You deviated at move ${moveNo(g.ply)}`),
        detail: t(<>{played} au lieu de {expected}</>, <>{played} instead of {expected}</>),
      };
    case 'opponent-novelty':
      return {
        title: t(`Votre adversaire a dévié au coup ${moveNo(g.ply)}`, `Your opponent deviated at move ${moveNo(g.ply)}`),
        detail: t(<>{played}, absent de votre répertoire</>, <>{played}, not in your repertoire</>),
      };
    case 'end-of-prep':
      return {
        title: t(`Fin de votre préparation au coup ${moveNo(g.ply)}`, `End of your preparation at move ${moveNo(g.ply)}`),
        detail: played ? t(<>Puis {played}</>, <>Then {played}</>) : t('La partie s’arrête là.', 'The game ends there.'),
      };
    case 'in-book':
      return { title: t('Toute la partie dans votre répertoire', 'The whole game in your repertoire'), detail: t('Aucun écart.', 'No deviation.') };
    default:
      return {
        title: t('Hors de vos répertoires', 'Outside your repertoires'),
        detail: played ? t(<>Dès {played}</>, <>From {played}</>) : null,
      };
  }
}

function RecentGameCard({ game: g, rep }: { game: RecentGame; rep: RepertoireSummary | undefined }) {
  // The arrows: the move that left the preparation (orange), my prepared moves when I left it (green).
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
  const { title, detail } = story(g);
  return (
    <article className={`recent-game ${g.kind}`}>
      <Link to={explorer} className="recent-thumb" title={t('Voir cette position dans l’Explorer', 'See this position in Explore')}>
        {g.fen ? <MiniBoard fen={g.fen} orientation={g.color} arrows={arrows} /> : <div className="mini-board recent-empty" />}
      </Link>
      <div className="recent-body">
        <strong className="recent-title">{title}</strong>
        {detail && <span className="recent-detail">{detail}</span>}
        {rep && <span className="recent-rep muted">{rep.name}</span>}
      </div>
      <a className="recent-meta" href={g.url} target="_blank" rel="noreferrer" title={t('Ouvrir la partie', 'Open the game')}>
        <span className={`result ${g.result}`}>{RESULT[g.result]}</span>
        <span className="recent-opponent">
          {/* The opponent's colour. */}
          <span className={`dot inline ${g.color === 'white' ? 'black' : 'white'}`} /> {g.opponent}
          {g.opponentRating ? <span className="muted"> {g.opponentRating}</span> : null}
        </span>
        <span className="muted recent-day">
          {day(g.playedAt)} <Icon name="external" size={13} />
        </span>
      </a>
    </article>
  );
}

/** The last games, the most recent first. */
export function RecentGames({ games, reps }: { games: RecentGame[]; reps: Map<string, RepertoireSummary> }) {
  if (!games.length) return null;
  return (
    <section className="stack">
      <h3>{t('Dernières parties', 'Last games')}</h3>
      <div className="home-carousel recent-games">
        {games.map((g) => (
          <RecentGameCard key={g.id} game={g} rep={g.repertoireId ? reps.get(g.repertoireId) : undefined} />
        ))}
      </div>
    </section>
  );
}
