/**
 * Lecture (/r/:id/read, ?chapter=<id>): a chapter read move by move with a coach, full screen. The
 * coach goes through the main line, then back to each variation (training/readingScript.ts), and
 * says what is going on: where there are choices, which variation comes next and how often the
 * players of my level play it (Lichess statistics), transpositions, the end of the chapter. The
 * repertoire's own comment of each move is shown under its words.
 */
import { Repertoire, START_FEN, type RepMove } from '@e4e5/core';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import { api, type Me, type StoredMove } from '../api';
import { markRead, readingOf, shareRead } from '../readingProgress';
import { chapterRoot } from '../chapters';
import { Board } from '../components/Board';
import { BotAvatar, COACH_FACE } from '../components/BotAvatar';
import { moveNag } from '../components/Nag';
import { fmt, t } from '../i18n';
import { explorerParams, useSettings } from '../settings';
import { readingScript, type Step } from '../training/readingScript';
import { Button, Icon, ModeSwitch, PageHeader, plural } from '../ui';
import { useRepertoireMenu } from '../components/RepertoireMenu';
import { useGaps } from '../useGaps';

/** The coach: the portrait of the master (BotAvatar), a name of its own. */
const COACH = { face: COACH_FACE };

/** One of the phrasings, the same for a step every time it is shown. */
const pick = <T,>(seed: number, list: T[]): T => list[seed % list.length]!;

type NagKind = 'brilliant' | 'good' | 'interesting' | 'dubious' | 'mistake' | 'blunder';
/** The annotation of a move (!!, !, !?, ?!, ?, ??), by kind. */
const nagOf = (m: RepMove | undefined) => moveNag(m?.nags)?.kind as NagKind | undefined;

/**
 * The verdict of a position annotation at the end of a line (=, ∞, ±, +−…: PGN NAGs 10-19),
 * from my side: its words, and who it favours (1: me, -1: the opponent, 0: nobody).
 */
function verdict(nags: readonly number[] | null | undefined, color: 'white' | 'black'): { text: string; sign: number } | undefined {
  const n = nags?.find((x) => x >= 10 && x <= 19);
  if (n === undefined) return undefined;
  if (n === 10 || n === 11 || n === 12) return { text: t('Bilan : position égale sur le papier.', 'Verdict: an equal position on paper.'), sign: 0 };
  if (n === 13) return { text: t('Bilan : position floue, tout reste à jouer.', 'Verdict: an unclear position, everything is still to play for.'), sign: 0 };
  const white = n % 2 === 0; // 14, 16, 18: White better; 15, 17, 19: Black better
  const ours = white === (color === 'white');
  const level = n <= 15 ? 0 : n <= 17 ? 1 : 2;
  const text = ours
    ? [t('Bilan : on est légèrement mieux.', 'Verdict: we are slightly better.'), t('Bilan : on est nettement mieux !', 'Verdict: we are clearly better!'), t('Bilan : position gagnante pour nous !', 'Verdict: a winning position for us!')][level]!
    : [t('Bilan : l’adversaire est un peu mieux, restez prudent.', 'Verdict: the opponent is slightly better, stay careful.'), t('Bilan : l’adversaire est nettement mieux, à retravailler.', 'Verdict: the opponent is clearly better, worth working on.'), t('Bilan : position perdue pour nous… à éviter !', 'Verdict: a lost position for us… to avoid!')][level]!;
  return { text, sign: ours ? 1 : -1 };
}

/** Results of the players of my level in a position: games, wins, draws, losses, from my side. */
interface Practice {
  games: number;
  win: number;
  draw: number;
  loss: number;
}

/**
 * How it goes in practice at my level (Lichess statistics of the position), from my side; after
 * a verdict, said against it when the games say otherwise ("Mais en pratique…").
 */
function practiceText(p: Practice, sign: number | undefined, pct: (x: number) => string, seed: number): string | undefined {
  if (p.games < 20) return undefined;
  const score = p.win + p.draw / 2;
  const tilt = score >= 0.56 ? 1 : score <= 0.44 ? -1 : 0;
  const details = t(`${pct(p.win)} de victoires, ${pct(p.draw)} de nulles`, `${pct(p.win)} wins, ${pct(p.draw)} draws`);
  const against = sign !== undefined && sign !== tilt;
  const lead = against ? t('Mais en pratique', 'But in practice') : t('En pratique', 'In practice');
  if (tilt > 0)
    return pick(seed, [
      t(`${lead}, ça vous sourit : à votre niveau, vous marquez ${pct(score)} des points ici (${details}).`, `${lead}, it smiles on you: at your level you score ${pct(score)} of the points here (${details}).`),
      t(`${lead}, les joueurs de votre niveau s’en sortent très bien avec votre camp : ${pct(score)} des points (${details}).`, `${lead}, players of your level do very well with your side: ${pct(score)} of the points (${details}).`),
    ]);
  if (tilt < 0)
    return pick(seed, [
      t(`${lead}, c’est plus dur : à votre niveau, votre camp ne marque que ${pct(score)} des points (${details}).`, `${lead}, it’s harder: at your level your side only scores ${pct(score)} of the points (${details}).`),
      t(`${lead}, l’adversaire a souvent le dessus : ${pct(score)} des points seulement pour vous (${details}).`, `${lead}, the opponent often comes out on top: only ${pct(score)} of the points for you (${details}).`),
    ]);
  return t(`${lead}, c’est équilibré : ${pct(score)} des points pour vous à votre niveau (${details}).`, `${lead}, it’s balanced: ${pct(score)} of the points for you at your level (${details}).`);
}

export function Reading({ me }: { me: Me }) {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { data, isLoading, error } = useQuery({ queryKey: ['repertoire', id], queryFn: () => api.repertoire(id) });
  const chapters = data?.chapters ?? [];
  // The chapter asked, else the one where the reading was left, else the first.
  const chapter = chapters.find((c) => c.id === params.get('chapter')) ?? chapters.find((c) => c.id === readingOf(id).chapter) ?? chapters[0];
  const index = chapters.findIndex((c) => c.id === chapter?.id);
  const nextChapter = chapters[index + 1];
  const root = chapter ? chapterRoot(chapter) : START_FEN;
  const rep = useMemo(() => new Repertoire(data?.color ?? 'white', (data?.moves ?? []).filter((m) => m.chapterId === chapter?.id)), [data, chapter?.id]);
  const steps = useMemo(() => readingScript(rep, root), [rep, root]);
  const [at, setAt] = useState(0);
  /** The moves skipped ("Passer"): the steps of their subtrees are jumped over, wherever they come. */
  const [skipped, setSkipped] = useState<RepMove[][]>([]);
  const restart = () => (setAt(0), setSkipped([]));
  // A chapter opened: the reading goes on where it was left in it (the same line), unless a
  // position is asked (?fen=, below).
  useEffect(() => {
    restart();
    if (!chapter || params.get('fen')) return;
    const saved = readingOf(id).lines[chapter.id];
    if (!saved) return;
    const k = steps.findIndex((s) => s.line.map((m) => m.uci).join(',') === saved);
    if (k > 0) setAt(k);
  }, [chapter?.id]);
  // ?fen= (from the editor's Lire): the reading starts on the first step showing that position.
  const startFen = params.get('fen');
  useEffect(() => {
    if (!startFen || !data) return;
    const k = steps.findIndex((s) => (s.line.at(-1)?.toFen ?? root) === startFen);
    if (k > 0) setAt(k);
    setParams(chapter ? { chapter: chapter.id } : {}, { replace: true });
  }, [startFen, steps, data]);
  const step: Step = steps[Math.min(at, steps.length - 1)]!;
  // Each step shown: its moves are read, and the reading goes on from it next time.
  const [, setProgressed] = useState(0);
  useEffect(() => {
    if (!data || !chapter) return;
    markRead(id, data.moves, chapter.id, step.line as StoredMove[]);
    setProgressed((n) => n + 1);
  }, [step, chapter?.id, data]);
  /** `l` goes through the line `prefix` (the same moves first). */
  const inside = (l: RepMove[], prefix: RepMove[]) => l.length >= prefix.length && prefix.every((m, k) => l[k]!.fromFen === m.fromFen && l[k]!.uci === m.uci);
  const hidden = (k: number, also: RepMove[][] = skipped) => steps[k]!.say?.kind !== 'done' && also.some((p) => inside(steps[k]!.line, p));
  /** The next step not skipped (the last one, the end of the chapter, always comes). */
  const nextFrom = (i: number, also = skipped) => {
    for (let k = i + 1; k < steps.length; k++) if (!hidden(k, also)) return k;
    return i;
  };
  const forward = () => setAt((i) => nextFrom(i));
  const back = () =>
    setAt((i) => {
      for (let k = i - 1; k >= 0; k--) if (!hidden(k)) return k;
      return i;
    });
  /**
   * "Passer": the move on the board and everything after it are skipped, here and wherever the
   * reading would come back to them (their variations are read later), until "Relire".
   */
  const canSkip = step.line.length > 0 && step.say?.kind !== 'done';
  /**
   * "Revenir", the other way: the start of the line being read (the step announcing its variation,
   * or the chapter's start); from that start, the start of the line before. Skipped ones are jumped over.
   */
  const rewindTo = (() => {
    for (let k = at - 1; k >= 0; k--) {
      const kind = steps[k]!.say?.kind;
      if ((kind === 'jump' || kind === 'start') && !hidden(k)) return k;
    }
    return undefined;
  })();
  const rewind = () => rewindTo !== undefined && setAt(rewindTo);
  const skip = () => {
    if (!canSkip) return;
    const also = [...skipped, step.line];
    setSkipped(also);
    setAt(nextFrom(at, also));
  };

  // Move numbers from the chapter's start (a chapter may start later in the game).
  const rootPly = useMemo(() => {
    const f = chapter?.startFen?.split(' ');
    if (!f) return 0;
    return 2 * ((Number(f[5]) || 1) - 1) + (f[1] === 'b' ? 1 : 0);
  }, [chapter?.startFen]);
  /** "3… Nc6!" for the move at `i` of the line. */
  const label = (m: RepMove, i: number) => {
    const ply = rootPly + i;
    return `${ply % 2 === 0 ? `${ply / 2 + 1}.` : `${(ply + 1) / 2}…`} ${m.san}${moveNag(m.nags)?.symbol ?? ''}`;
  };

  // How often the players of my level play the opponent's move of this step (Lichess statistics).
  const { speed, range } = useSettings();
  const ex = explorerParams(me, speed, range);
  const last = step.line.at(-1);
  const asksStats = !!last && !rep.isMyTurn(last.fromFen) && (step.say?.kind === 'jump' || step.say?.kind === 'theirChoice');
  const stats = useQuery({
    queryKey: ['explorer', last?.fromFen, ex.speeds, ex.ratings],
    queryFn: () => api.explorer(last!.fromFen, ex.speeds, ex.ratings),
    enabled: asksStats,
    staleTime: Infinity,
    retry: false,
  });
  const share = (() => {
    const s = stats.data?.data;
    if (!asksStats || !s || !last) return undefined;
    const total = s.white + s.draws + s.black;
    const m = s.moves.find((x) => x.uci === last.uci);
    return total && m ? (m.white + m.draws + m.black) / total : undefined;
  })();
  // At the end of a line: how the players of my level do in its final position.
  const endFen = step.end && last ? last.toFen : undefined;
  const endStats = useQuery({
    queryKey: ['explorer', endFen, ex.speeds, ex.ratings],
    queryFn: () => api.explorer(endFen!, ex.speeds, ex.ratings),
    enabled: !!endFen,
    staleTime: Infinity,
    retry: false,
  });
  const practice = ((): Practice | undefined => {
    const d = endFen ? endStats.data?.data : undefined;
    if (!d) return undefined;
    const games = d.white + d.draws + d.black;
    if (!games) return undefined;
    const mine = data?.color === 'black' ? d.black : d.white;
    const theirs = data?.color === 'black' ? d.white : d.black;
    return { games, win: mine / games, draw: d.draws / games, loss: theirs / games };
  })();
  const pct = (x: number) => t(`${fmt(100 * x, { maximumFractionDigits: x < 0.1 ? 1 : 0 })} %`, `${fmt(100 * x, { maximumFractionDigits: x < 0.1 ? 1 : 0 })}%`);

  /** What the coach says at this step. */
  const words = (() => {
    const s = step.say;
    const i = step.line.length - 1;
    const X = last ? label(last, i) : '';
    const name = chapter?.name ?? '';
    const parts: string[] = [];
    switch (s?.kind) {
      case 'start':
        parts.push(
          pick(at, [
            t(`Bienvenue ! On étudie « ${name} » ensemble. D’abord la ligne principale ; je vous arrête dès qu’il y a des choix.`, `Welcome! Let’s study “${name}” together. The main line first; I’ll stop you whenever there are choices.`),
            t(`C’est parti pour « ${name} » ! On déroule la ligne principale, les variantes viendront ensuite.`, `Here we go with “${name}”! The main line first, the variations come next.`),
            t(`Installez-vous, on ouvre « ${name} ». Suivez-moi sur la ligne principale.`, `Make yourself comfortable, we’re opening “${name}”. Follow me down the main line.`),
          ]),
        );
        break;
      case 'myChoice': {
        const alts = s.alts.map((m) => label(m, i)).join(t(' ou ', ' or '));
        const weak = s.alts.find((m) => ['dubious', 'mistake', 'blunder'].includes(nagOf(m) ?? ''));
        const sharp = s.alts.find((m) => nagOf(m) === 'interesting');
        if (weak) {
          parts.push(t(`Ici, on joue ${X}. On regardera aussi ${label(weak, i)}, mais méfiance : ce n’est pas le plus précis.`, `Here we play ${X}. We’ll also look at ${label(weak, i)}, but beware: it’s not the most accurate.`));
          break;
        }
        if (sharp) {
          parts.push(t(`Ici, on joue ${X}, le choix sûr. Pour les amateurs de sensations, ${label(sharp, i)} viendra plus tard !`, `Here we play ${X}, the safe choice. For thrill-seekers, ${label(sharp, i)} comes later!`));
          break;
        }
        parts.push(
          pick(i, [
            t(`Ici, on joue ${X}. ${alts} se joue aussi : on y reviendra.`, `Here we play ${X}. ${alts} is playable too: we’ll come back to it.`),
            t(`Notre choix : ${X}. Gardez ${alts} dans un coin de la tête, on le regardera plus tard.`, `Our choice: ${X}. Keep ${alts} in mind, we’ll look at it later.`),
            t(`${X}, c’est notre coup principal. Il existe une autre idée (${alts}), patience !`, `${X} is our main move. There’s another idea (${alts}): patience!`),
          ]),
        );
        break;
      }
      case 'theirChoice': {
        const k = s.alts.length;
        const others = k === 1 ? t('l’autre réponse', 'the other reply') : t(`les ${k} autres réponses`, `the ${k} other replies`);
        parts.push(
          share !== undefined
            ? share >= 0.4
              ? t(`${X} : la réponse la plus naturelle, jouée dans ${pct(share)} des parties à votre niveau. On verra ${others} ensuite.`, `${X}: the most natural reply, played in ${pct(share)} of the games at your level. We’ll see ${others} next.`)
              : t(`Votre adversaire a le choix. On commence par ${X} (${pct(share)} des parties), puis on verra ${others}.`, `Your opponent has a choice. We start with ${X} (${pct(share)} of the games), then ${others}.`)
            : pick(i, [
                t(`L’adversaire a plusieurs options : on commence par ${X}, ${others} suivront.`, `The opponent has several options: we start with ${X}, ${others} will follow.`),
                t(`Premier embranchement côté adversaire : ${X} d’abord, ${others} plus tard.`, `A fork on the opponent’s side: ${X} first, ${others} later.`),
              ]),
        );
        break;
      }
      case 'jump': {
        const instead = label(s.instead, i);
        const kind = nagOf(last);
        const p = share !== undefined ? pct(share) : undefined;
        if (s.mine) {
          const byKind: Partial<Record<NagKind, string[]>> = {
            brilliant: [t(`Préparez-vous à un feu d’artifice : ${X} !`, `Get ready for fireworks: ${X}!`), t(`Place au chef-d’œuvre : ${X}. Ouvrez grand les yeux.`, `Here comes the masterpiece: ${X}. Eyes wide open.`)],
            good: [t(`Regardons maintenant ${X} : un coup qui mérite son point d’exclamation !`, `Now let’s look at ${X}: a move that deserves its exclamation mark!`), t(`Autre excellent choix : ${X}. Retenez-le bien.`, `Another excellent choice: ${X}. Remember it well.`)],
            interesting: [t(`Une option plus aventureuse : ${X}. Ça va piquer !`, `A more adventurous option: ${X}. This will sting!`), t(`Pour surprendre l’adversaire : ${X}, plein d’idées.`, `To surprise the opponent: ${X}, full of ideas.`)],
            dubious: [t(`On peut aussi tenter ${X}, même si ce n’est pas le plus précis.`, `We can also try ${X}, even if it’s not the most accurate.`)],
            mistake: [t(`Attention, ${X} est une erreur : voyons pourquoi il vaut mieux jouer ${instead}.`, `Careful, ${X} is a mistake: let’s see why ${instead} is better.`)],
            blunder: [t(`Pour mémoire : ${X} est une gaffe. Voyons ce qu’il ne faut surtout pas faire.`, `For the record: ${X} is a blunder. Let’s see what not to do.`)],
          };
          parts.push(
            pick(
              at,
              (kind && byKind[kind]) ?? [
                t(`Revenons en arrière : au lieu de ${instead}, on peut aussi jouer ${X}.`, `Let’s go back: instead of ${instead}, we can also play ${X}.`),
                t(`Une autre arme pour nous : ${X}, plutôt que ${instead}.`, `Another weapon for us: ${X}, rather than ${instead}.`),
                t(`Et si on jouait ${X} ? Voyons ce que ça donne.`, `What if we played ${X}? Let’s see where it goes.`),
              ],
            ),
          );
        } else if ((kind === 'mistake' || kind === 'blunder') && share !== undefined && share >= 0.15) {
          parts.push(t(`Piège classique : ${X} est une erreur, et pourtant ${p} des joueurs de votre niveau tombent dedans ! Apprenons à la punir.`, `A classic trap: ${X} is a mistake, and yet ${p} of the players of your level fall for it! Let’s learn to punish it.`));
        } else if (kind === 'blunder') {
          parts.push(pick(at, [t(`Et si l’adversaire craquait avec ${X} ? C’est une gaffe : à nous de la punir !`, `What if the opponent cracked with ${X}? It’s a blunder: our job to punish it!`), t(`${X}, la gaffe à ne pas laisser passer. Voyons comment en profiter.`, `${X}, the blunder not to let slip. Let’s see how to cash in.`)]));
        } else if (kind === 'mistake') {
          parts.push(pick(at, [t(`${X} est une erreur${p ? ` (jouée dans ${p} des parties)` : ''}. Voyons comment en profiter.`, `${X} is a mistake${p ? ` (played in ${p} of the games)` : ''}. Let’s see how to take advantage.`), t(`L’adversaire se trompe avec ${X} : soyons prêts à le sanctionner.`, `The opponent goes wrong with ${X}: let’s be ready to punish it.`)]));
        } else if (kind === 'dubious') {
          parts.push(t(`${X} est douteux, mais on le croise en partie${p ? ` (${p} des parties)` : ''}. Il faut savoir y répondre.`, `${X} is dubious, but you’ll meet it in games${p ? ` (${p} of the games)` : ''}. We must know how to answer.`));
        } else if (kind === 'interesting') {
          parts.push(t(`${X} : l’adversaire tente sa chance. Restons concentrés.`, `${X}: the opponent tries their luck. Let’s stay focused.`));
        } else if (kind === 'good' || kind === 'brilliant') {
          parts.push(t(`${X} est la réponse la plus solide de l’adversaire${p ? ` (${p} des parties)` : ''} : attention !`, `${X} is the opponent’s soundest reply${p ? ` (${p} of the games)` : ''}: watch out!`));
        } else if (share !== undefined && share >= 0.3) {
          parts.push(t(`Votre adversaire jouera sûrement ${X} : c’est le choix de ${p} des joueurs de votre niveau. À connaître par cœur !`, `Your opponent will most likely play ${X}: ${p} of the players of your level choose it. Learn it by heart!`));
        } else if (s.big) {
          parts.push(
            pick(at, [
              t(`Analysons maintenant l’autre grande variante : ${X}.`, `Now let’s analyse the other big variation: ${X}.`),
              t(`On attaque un gros morceau : ${X}. Concentration !`, `Here comes a big one: ${X}. Focus!`),
            ]),
          );
        } else if (share !== undefined && share < 0.05) {
          parts.push(t(`Plus rare (${p} des parties), mais mieux vaut être prêt : ${X}.`, `Rarer (${p} of the games), but better be ready: ${X}.`));
        } else {
          // With the statistics, always how often it is played.
          parts.push(
            pick(
              at,
              p
                ? [
                    t(`Revenons en arrière : et si l’adversaire jouait ${X} ? C’est ${p} des parties à votre niveau.`, `Let’s go back: what if the opponent played ${X}? That’s ${p} of the games at your level.`),
                    t(`Regardons maintenant ${X}, joué dans ${p} des parties.`, `Now let’s look at ${X}, played in ${p} of the games.`),
                    t(`Autre réponse possible : ${X} (${p} des parties). Voyons comment on s’en sort.`, `Another possible reply: ${X} (${p} of the games). Let’s see how we handle it.`),
                  ]
                : [
                    t(`Revenons en arrière : et si l’adversaire jouait ${X} ?`, `Let’s go back: what if the opponent played ${X}?`),
                    t(`Regardons maintenant ${X}.`, `Now let’s look at ${X}.`),
                    t(`Autre réponse possible : ${X}. Voyons comment on s’en sort.`, `Another possible reply: ${X}. Let’s see how we handle it.`),
                  ],
            ),
          );
        }
        break;
      }
      case 'transposition':
        parts.push(
          pick(at, [
            t('Tiens, cette position, on la connaît déjà : elle transpose dans une ligne vue plus tôt.', 'Look, we already know this position: it transposes into a line we saw earlier.'),
            t('Transposition ! On retombe sur une position déjà étudiée.', 'Transposition! We’re back in a position we already studied.'),
          ]),
        );
        break;
      case 'done':
        parts.push(
          pick(steps.length, [
            t('Bravo, vous avez fait le tour du chapitre ! Le meilleur moyen de le retenir : le réviser tout de suite.', 'Well done, you went through the whole chapter! The best way to remember it: review it right away.'),
            t('Chapitre terminé ! Vous connaissez maintenant toutes ses lignes… sur le papier. On passe à la pratique ?', 'Chapter done! You now know all its lines… on paper. Shall we practise?'),
          ]),
        );
        break;
    }
    // An annotated move with nothing else to say: the coach reacts to it (or adds a word after
    // the announcement of a choice).
    const kind = nagOf(last);
    if (last && kind && s?.kind !== 'jump' && s?.kind !== 'done') {
      const mine = rep.isMyTurn(last.fromFen);
      const react: Partial<Record<NagKind, string[]>> = mine
        ? {
            brilliant: [t('Un coup brillant ! Celui-là, encadrez-le.', 'A brilliant move! Frame that one.'), t('Magnifique ! C’est le genre de coup qu’on montre aux copains.', 'Magnificent! The kind of move you show your friends.')],
            good: [t('Retenez bien ce coup : c’est la clé de la position.', 'Remember this move well: it’s the key to the position.'), t('Le coup juste ! Bien joué à qui l’a trouvé.', 'The right move! Well done if you found it.'), t('Précis et efficace, notre marque de fabrique.', 'Accurate and effective, our trademark.')],
            interesting: [t('Un coup intéressant, plein d’idées.', 'An interesting move, full of ideas.'), t('On sort des sentiers battus : l’adversaire devra réfléchir.', 'Off the beaten track: the opponent will have to think.')],
            dubious: [t('Un coup un peu douteux… mais jouable.', 'A slightly dubious move… but playable.'), t('Pas le plus précis, mais il a ses arguments.', 'Not the most accurate, but it has its arguments.')],
            mistake: [t('Hmm, ce coup est une erreur : gardez-le en tête pour ne pas le jouer !', 'Hmm, this move is a mistake: keep it in mind so you don’t play it!')],
            blunder: [t('Aïe, c’est une gaffe : surtout ne pas jouer ça en partie !', 'Ouch, that’s a blunder: never play it in a game!')],
          }
        : {
            blunder: [t('Aïe, une gaffe de l’adversaire ! Voyons comment la punir.', 'Ouch, a blunder by the opponent! Let’s see how to punish it.'), t('Ça, c’est une grosse faute : on ne la laisse pas passer !', 'That’s a big mistake: we won’t let it pass!'), t('Cadeau ! L’adversaire vient de se tirer une balle dans le pied.', 'A gift! The opponent just shot themselves in the foot.')],
            mistake: [t('Une erreur de l’adversaire : à nous d’en profiter.', 'A mistake by the opponent: our turn to take advantage.'), t('L’adversaire se trompe. Ouvrez l’œil, il y a quelque chose à prendre.', 'The opponent goes wrong. Keep your eyes open, there’s something to grab.')],
            dubious: [t('Un coup douteux… il faut savoir y répondre.', 'A dubious move… we must know how to answer it.'), t('Pas très convaincant, ce coup. Montrons pourquoi.', 'Not very convincing, this move. Let’s show why.')],
            good: [t('Un bon coup de l’adversaire, attention.', 'A good move by the opponent, watch out.'), t('L’adversaire joue bien : pas de place pour l’approximation.', 'The opponent plays well: no room for sloppiness.')],
            brilliant: [t('Un coup très fort de l’adversaire : restez vigilant !', 'A very strong move by the opponent: stay alert!')],
            interesting: [t('Un coup ambitieux de l’adversaire.', 'An ambitious move by the opponent.'), t('L’adversaire tente un coup de poker.', 'The opponent goes for a gamble.')],
          };
      const list = react[kind];
      if (list) parts.push(pick(at + 1, list));
    }
    // At the end of a line, the verdict of its position annotation (=, ±, +−…).
    const said = step.end && last ? verdict(last.nags, data?.color ?? 'white') : undefined;
    const inPractice = practice ? practiceText(practice, said?.sign, pct, at) : undefined;
    if (step.end === 'main')
      parts.push(
        pick(at, [
          t('C’est la fin de la ligne principale. Regardons maintenant les variantes !', 'That’s the end of the main line. Now let’s look at the variations!'),
          t('Voilà pour la ligne principale. Place aux variantes.', 'So much for the main line. On to the variations.'),
        ]),
      );
    else if (step.end === 'line' && s?.kind !== 'done')
      parts.push(pick(at, [t('Fin de cette variante.', 'End of this variation.'), t('Et voilà pour cette ligne.', 'And that’s it for this line.'), t('Cette variante est bouclée.', 'This variation is wrapped up.')]));
    if (said) parts.push(said.text);
    if (inPractice) parts.push(inPractice);
    return parts.join(' ');
  })();

  // The repertoire's own comment of the move (PGN): said instead of the coach's words, not after them.
  const comment = step.say?.kind !== 'done' && last?.comment ? last.comment : undefined;
  const said = comment ? undefined : words;
  // Éditer (or Échap): the editor on the chapter and the line of the reading, the same moves in
  // the same order from the chapter's start (a position alone may be reached there by another
  // move order: a transposition, with other statistics on the way).
  const exit = `/r/${id}?${new URLSearchParams({
    ...(chapter ? { chapter: chapter.id } : {}),
    ...(last ? { fen: root, line: step.line.map((m) => m.uci).join(',') } : {}),
  })}`;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('textarea, input, select')) return;
      if ((e.key === 'ArrowRight' && e.shiftKey) || e.key === 's') return (e.preventDefault(), skip());
      if (e.key === 'ArrowRight' || e.key === ' ') (e.preventDefault(), forward());
      if ((e.key === 'ArrowLeft' && e.shiftKey) || e.key === 'r') return (e.preventDefault(), rewind());
      if (e.key === 'ArrowLeft') (e.preventDefault(), back());
      if (e.key === 'Escape') navigate(exit, { replace: true });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const [touchX, setTouchX] = useState<number | null>(null);

  // The repertoire's ⋯ menu, the same as in the editor (components/RepertoireMenu), after the
  // reading's own entry.
  const gaps = useGaps(me, !!data);
  const menu = useRepertoireMenu({
    repertoire: data,
    chapterId: chapter?.id,
    ignoredCount: data ? (gaps.data?.[data.color]?.ignored?.[id] ?? 0) : 0,
    extra: [{ label: t('Relire depuis le début', 'Read again from the start'), onClick: restart }],
  });
  if (isLoading) return <div className="reading"><p className="muted">{t('Chargement…', 'Loading…')}</p></div>;
  if (error || !data) return <div className="reading"><p className="error">{t('Impossible de charger le répertoire.', 'Could not load the repertoire.')}</p></div>;

  const fen = last?.toFen ?? root;
  const empty = steps.length <= 2;
  // The next move of the script, outlined on the board (where the reading goes).
  const next = steps[at + 1]?.line;
  const ahead = next && next.length === step.line.length + 1 && next.slice(0, -1).every((m, k) => m === step.line[k]) ? next.at(-1) : undefined;
  const shapes: DrawShape[] = ahead ? [{ orig: ahead.uci.slice(0, 2) as Key, dest: ahead.uci.slice(2, 4) as Key, brush: 'repertoire' }] : [];
  const done = step.say?.kind === 'done';
  // Share of the moves read, the repertoire's (all chapters) and each chapter's.
  const reading = readingOf(id);
  const readPct = (moves: StoredMove[]) => Math.floor(100 * shareRead(reading, moves));

  return (
    <div className="reading">
      {/* The editor's header (same place for Éditer | Lire, the ⋯ menu and the back button). */}
      <PageHeader
        back="/repertoires"
        backInHistory
        title={data.name}
        subtitle={t(
          `${data.color === 'white' ? 'Blancs' : 'Noirs'} · ${plural(chapters.length, 'chapitre', 'chapitres')} · lu à ${readPct(data.moves)} %`,
          `${data.color === 'white' ? 'White' : 'Black'} · ${plural(chapters.length, 'chapter', 'chapters')} · ${readPct(data.moves)}% read`,
        )}
        menu={menu.items}
      />
      {menu.dialogs}

      <div className="reading-body">
        {/* As in the editor (ChapterBar): the chapter, and Éditer | Lire at the same place. */}
        <div className="chapter-bar reading-bar">
          <select value={chapter?.id ?? ''} onChange={(e) => setParams({ chapter: e.target.value }, { replace: true })} aria-label={t('Chapitre', 'Chapter')}>
            {chapters.map((c, k) => (
              <option key={c.id} value={c.id}>
                {k + 1}. {c.name} ({t(`${readPct(data.moves.filter((m) => m.chapterId === c.id))} %`, `${readPct(data.moves.filter((m) => m.chapterId === c.id))}%`)})
              </option>
            ))}
          </select>
          <ModeSwitch mode="read" edit={exit} read={`/r/${id}/read${chapter ? `?chapter=${chapter.id}` : ''}`} />
          {/* In the bar's bottom margin: the board stays where the editor's is. */}
          <div className="reading-progress" title={t(`${Math.round((100 * at) / Math.max(1, steps.length - 1))} % du chapitre`, `${Math.round((100 * at) / Math.max(1, steps.length - 1))}% of the chapter`)}>
            <span style={{ width: `${(100 * at) / Math.max(1, steps.length - 1)}%` }} />
          </div>
        </div>
        <div className="reading-board">
          <Board fen={fen} orientation={data.color} lastMove={last?.uci} lastMoveNags={last?.nags} shapes={shapes} />
        </div>

        <div
          className="reading-text panel"
          onTouchStart={(e) => setTouchX(e.touches[0]!.clientX)}
          onTouchEnd={(e) => {
            if (touchX === null) return;
            const dx = e.changedTouches[0]!.clientX - touchX;
            if (dx < -50) forward();
            if (dx > 50) back();
            setTouchX(null);
          }}
        >
          {/* The move on the left, the coach on the right; its words below, on the whole width
              (long comments take less height). */}
          <div className="reading-head">
            <div className="reading-move">{last ? label(last, step.line.length - 1) : <span className="muted">{chapter?.name}</span>}</div>
            {!empty && (said || comment) && <BotAvatar name={COACH.face} size={44} />}
          </div>
          {empty ? (
            <p className="muted">{t('Ce chapitre n’a pas encore de coups.', 'This chapter has no moves yet.')}</p>
          ) : (
            (said || comment) && (
              <div className="coach" key={at}>
                <div className="coach-bubble">
                  {said && <p>{said}</p>}
                  {/* The repertoire's own comment of the move, in the coach's voice. */}
                  {comment && <p className="coach-comment">{comment}</p>}
                </div>
              </div>
            )
          )}
          {done && (
            <div className="reading-done">
              <Button variant="primary" icon="target" to={`/r/${id}/train?chapter=${chapter?.id ?? ''}`}>{t('Réviser ce chapitre', 'Review this chapter')}</Button>
              {nextChapter && (
                <Button icon="chevron" onClick={() => setParams({ chapter: nextChapter.id }, { replace: true })}>
                  {t(`Chapitre suivant : ${nextChapter.name}`, `Next chapter: ${nextChapter.name}`)}
                </Button>
              )}
              <Button variant="ghost" onClick={restart}>{t('Relire', 'Read again')}</Button>
            </div>
          )}
        </div>
      </div>

      <nav className="reading-nav">
        <button type="button" onClick={back} disabled={at === 0} aria-label={t('Précédent', 'Previous')}>
          <Icon name="back" size={26} />
        </button>
        <button
          type="button"
          className="reading-skip"
          onClick={rewind}
          disabled={rewindTo === undefined}
          title={t('Revenir au début de cette variante, puis à la précédente (r)', 'Back to the start of this variation, then to the previous one (r)')}
        >
          <Icon name="skipBack" size={20} />
          {t('Revenir', 'Back')}
        </button>
        <button
          type="button"
          className="reading-skip"
          onClick={skip}
          disabled={!canSkip}
          title={last ? t(`Passer ${label(last, step.line.length - 1)} et toute sa suite (s)`, `Skip ${label(last, step.line.length - 1)} and everything after it (s)`) : undefined}
        >
          <Icon name="skip" size={20} />
          {t('Passer', 'Skip')}
        </button>
        <button type="button" className="primary" onClick={forward} disabled={done || empty} aria-label={t('Suivant', 'Next')}>
          <Icon name="chevron" size={26} />
        </button>
      </nav>
    </div>
  );
}
