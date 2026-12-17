/**
 * Gap finder ("coups manquants"): the frequent opponent moves the repertoires do not answer.
 * Shared by the server (routes/gaps.ts) and the app running without a server.
 *
 * All repertoires of one colour are analysed together, as one merged graph: a line prepared in
 * any of them is not a hole for the others. Each hole is then given to the repertoire going
 * furthest along its line, past that repertoire's trunk (`gapOwner`), or to none.
 *
 * Only the opponent moves forgotten among the replies a line prepares are listed: the end of a
 * line (on my move or on the opponent's, no answer after it) is not a missing move, nor a move
 * whose reply is obvious at my level or after which I already win (core obviousReply), nor one
 * leading to a position too rare at my level to have statistics, nor one in a position not trained
 * (behind a paused move, or only in paused repertoires).
 *
 * Runs on statistics at hand only (`storedStats`), so it answers at once. Positions the analysis
 * needs without them can be fetched in the background (`prefetch`, server): the client asks again
 * until nothing is pending, and each pass may reach deeper positions.
 */
import { errorCost, findGaps, GOALS, nextPositions, withReached, gapCandidate, LINE_DEPTHS, mergeChapterMoves, obviousReply, pathTo, playUci, Repertoire, rankRepertoires, trainingRepertoire, turnOf, type Color, type StoredStats } from '@mansuba/core';
import { and, eq, like } from 'drizzle-orm';
import type { Db } from './db.js';
import { repertoireGraphs } from './repertoires.js';
import { inboxDismissed } from './schema.js';

/**
 * Missing moves the user chose to ignore (not worth preparing): kept with the dismissed inbox
 * items, under "gap|<fen>|<uci>". For the colour of the position, whatever the repertoire.
 */
const GAP_KEY = 'gap|';
const gapKey = (fen: string, uci: string) => `${GAP_KEY}${fen}|${uci}`;

/** Ignores a missing move: no longer listed. */
export async function ignoreGap(db: Db, userId: string, fen: string, uci: string): Promise<{ ok: true }> {
  await db.insert(inboxDismissed).values({ userId, key: gapKey(fen, uci), createdAt: new Date() }).onConflictDoNothing();
  return { ok: true };
}

/** Lists the ignored missing moves again. */
export async function restoreGaps(db: Db, userId: string): Promise<{ ok: true }> {
  await db.delete(inboxDismissed).where(and(eq(inboxDismissed.userId, userId), like(inboxDismissed.key, `${GAP_KEY}%`)));
  return { ok: true };
}

export interface GapsQuery {
  speeds: string[];
  ratings: number[];
  /** Holes listed, and statistics fetched, from this probability. */
  cutoff: number;
}

/**
 * The analysis explores down to a quarter of the smallest depth of the lines, learning goal (core
 * GOALS) or listed cutoff: enough for the holes (a hole reached by several move orders adds up) and for the
 * positions trained at each depth (Paramètres shows them all). Statistics at hand only, so cheap;
 * fetches stay at the asked cutoff.
 */
const exploreFor = (cutoff: number) => Math.min(cutoff, ...LINE_DEPTHS, ...GOALS.filter((g) => g > 0)) / 4;
/** Per colour (shared by its repertoires). */
const MAX_GAPS = 200;
/**
 * An opponent move scoring me this much more than its position does on average (all the moves
 * played there) is a mistake of the opponent's at my level: not worth preparing, not listed.
 */
const MISTAKE_MARGIN = 0.05;
function opponentMistake(g: { score?: number }, here: { white: number; draws: number; black: number } | undefined, me: Color): boolean {
  if (g.score === undefined || !here) return false;
  const n = here.white + here.draws + here.black;
  if (!n) return false;
  const average = ((me === 'white' ? here.white : here.black) + here.draws / 2) / n;
  return g.score >= average + MISTAKE_MARGIN;
}
/** A repertoire's missing moves: the most frequent ones making this share of the games leaving its preparation through one. */
const COVERED = 0.9;
/** What preparing a missing move is worth: its probability times what is lost there unprepared. */
const gapValue = (g: { prob: number; score?: number }) => g.prob * (1 - (g.score ?? 0.5));

/**
 * The gap finder report of a user, per colour. `prefetch`: queues positions to fetch in the
 * background and answers how many are waiting (none: nothing is fetched).
 */
export async function gapsAnalysis(db: Db, userId: string, q: GapsQuery, storedStats: StoredStats, prefetch?: (fens: string[]) => number) {
  // Each repertoire as one graph (its chapters merged).
  const reps = await repertoireGraphs(db, userId);
  const ignoredKeys = new Set(
    (await db.select({ key: inboxDismissed.key }).from(inboxDismissed).where(and(eq(inboxDismissed.userId, userId), like(inboxDismissed.key, `${GAP_KEY}%`)))).map((r) => r.key),
  );

  const analyse = async (color: Color) => {
    const own = reps.filter((r) => r.color === color);
    if (!own.length) return null;
    const colorMoves = own.flatMap((r) => r.moves);
    // A move in several repertoires comes once, paused only if paused in all of them (findGaps
    // does not explore past a paused move).
    // Only my main move where I have several: the others are side lines (or mistakes kept to
    // remember not to play them), no missing move is looked for behind them.
    const all = mergeChapterMoves(colorMoves);
    const mainAt = new Map<string, string>();
    for (const m of all) if (turnOf(m.fromFen) === color && !m.paused && (m.isMain || !mainAt.has(m.fromFen))) mainAt.set(m.fromFen, m.uci);
    const merged = new Repertoire(color, all.filter((m) => turnOf(m.fromFen) !== color || m.paused || mainAt.get(m.fromFen) === m.uci));
    // Only opponent positions of the repertoire need statistics.
    const opponentFens = [...new Set(colorMoves.map((m) => m.fromFen))].filter((f) => turnOf(f) !== color);
    const stored = await storedStats(opponentFens);
    const statsAt = (fen: string) => stored.get(fen)?.data;
    // Each of my moves carries the whole probability: how often a position comes up if I play its
    // line (two repertoires 1. e4 and 1. d4 do not halve each other's positions and holes).
    const report = findGaps(merged, statsAt, { cutoff: exploreFor(q.cutoff), split: false });
    // What I lose in each position of mine reached if I have forgotten my move there (core
    // errorCost, on the statistics of my level): with the reach, what training it is worth.
    const myFens = [...mainAt.keys()].filter((f) => report.reached.has(f));
    const mine = await storedStats(myFens);
    // Each move scored on the position it reaches, every move order counted (moves played in 1 %
    // of the games at least: the others hardly weigh in the cost).
    const nextOf = new Map(myFens.flatMap((fen) => {
      const data = mine.get(fen)?.data;
      return data ? [[fen, nextPositions(fen, data, 0.01)] as const] : [];
    }));
    const reached = await storedStats([...new Set([...nextOf.values()].flatMap((n) => [...n.values()]))]);
    const cost: Record<string, number> = {};
    for (const fen of myFens) {
      const own = mine.get(fen)?.data;
      const data = own && withReached(own, nextOf.get(fen)!, (f) => reached.get(f)?.data);
      const c = data && errorCost(data, mainAt.get(fen)!, color);
      if (c !== undefined) cost[fen] = Math.round(c * 1e4) / 1e4;
    }

    // Fetched in the background: positions without exact statistics, reached often enough.
    const often = (fen: string) => (report.reached.get(fen) ?? 0) >= q.cutoff;
    const approximate = report.usedStats.filter((f) => !stored.get(f)!.exact);
    const toFetch = [...report.missingStats.map((m) => m.fen), ...approximate].filter(often);
    const pending = prefetch ? prefetch(toFetch) : 0;

    const candidates = own.map((r) => gapCandidate(r.id, new Repertoire(color, r.moves)));
    // Not the ends of lines ("no-answer": nothing prepared after an opponent move), nor the
    // missing moves ignored.
    // Nor the ones behind a paused move, or only in paused repertoires: the position must be
    // trained, i.e. reached from the start without a paused move in an active repertoire.
    const trained = new Set(own.filter((r) => r.active).flatMap((r) => [...trainingRepertoire(color, r.moves, { mainOnly: true }).reachable()]));
    const listed = report.gaps.filter((g) => g.kind === 'missing-reply' && g.prob >= q.cutoff && trained.has(g.fen));
    // Nor the missing moves not worth preparing, judged on the statistics of the position they
    // lead to (core obviousReply): players of my level find a good reply by themselves, or I
    // already win most games there; nor the opponent's mistakes (scoring me clearly more than its
    // position on average). A position without statistics (too rare at my level to be in them) is
    // not listed either.
    const after = new Map(listed.map((g) => [g, playUci(g.fen, g.move!.uci)?.toFen]));
    const afterStats = await storedStats([...new Set([...after.values()].filter((f): f is string => !!f))]);
    const obvious = new Set(
      listed.filter((g) => {
        const there = afterStats.get(after.get(g) ?? '');
        return !there || obviousReply(there.data, color) !== null || opponentMistake(g, statsAt(g.fen), color);
      }),
    );
    const kept = listed.filter((g) => !obvious.has(g));
    /**
     * The repertoire a missing move belongs to: the best suited one past its trunk (core
     * rankRepertoires), else the only repertoire of the colour reaching its position (a long trunk:
     * a repertoire of one line); null when several reach it inside their trunks (e.g. 1. b4 for
     * repertoires against 1. e4 and 1. d4).
     */
    const ownerOf = (g: (typeof listed)[number]): string | null => {
      const best = rankRepertoires(g, candidates)[0];
      const reaching = candidates.filter((c) => c.reach.has(g.fen));
      // A repertoire reaching the position by its own moves beats one only sharing the start of
      // the line (the line then went on through another repertoire, by a transposition).
      if (best?.owns && (reaching.length !== 1 || reaching[0]!.key === best.key)) return best.key;
      return reaching.length === 1 ? reaching[0]!.key : null;
    };
    /**
     * How far each repertoire's missing moves go: the most frequent ones covering COVERED of the
     * games that leave its preparation through a missing move. A simple repertoire (its few big
     * holes make most of them) gets a few, a well covered one (what is left is spread over many
     * small holes) goes deeper. The probability of its last one, the repertoire's cutoff.
     */
    const byRep = new Map<string, number[]>();
    for (const g of kept) {
      const o = ownerOf(g);
      if (o) (byRep.get(o) ?? byRep.set(o, []).get(o)!).push(g.prob);
    }
    const cutoffs = new Map(
      [...byRep].map(([id, probs]) => {
        probs.sort((a, b) => b - a);
        const total = probs.reduce((n, p) => n + p, 0);
        let sum = 0;
        let cut = probs[0] ?? 1;
        for (const p of probs) {
          cut = p;
          sum += p;
          if (sum >= COVERED * total) break;
        }
        return [id, cut] as const;
      }),
    );
    const shown = kept.filter((g) => !ignoredKeys.has(gapKey(g.fen, g.move!.uci)) && g.prob >= (cutoffs.get(ownerOf(g) ?? '') ?? 1));
    /**
     * The line to a missing move: inside the repertoire owning it when it reaches the position
     * (its own move order, so the editor opens it in the right chapter with only the missing move
     * new), else the most played way there (which may go through another repertoire, or through
     * an unprepared opponent move transposing back).
     */
    const lineOf = (g: (typeof listed)[number], owner: string | null) => {
      const c = owner === null ? undefined : candidates.find((x) => x.key === owner);
      return (c?.reach.has(g.fen) && pathTo(c.rep, g.fen)) || g.path;
    };
    /** Missing moves per repertoire owning them. */
    const byOwner = (list: typeof listed) =>
      list.reduce<Record<string, number>>((n, g) => {
        const owner = ownerOf(g);
        if (owner) n[owner] = (n[owner] ?? 0) + 1;
        return n;
      }, {});
    return {
      truncated: report.truncated,
      /** Positions analysed with statistics of another range (exact ones not stored yet). */
      approximate: approximate.length,
      /** Positions without any statistics, reached often enough to matter (they are fetched). */
      missing: report.missingStats.filter((m) => m.prob >= q.cutoff).length,
      /** Positions being fetched in the background: ask again later. */
      pending,
      /**
       * Probability of reaching each position of the repertoire if I play its line (capped at 1:
       * move orders of mine meeting again add up), explored down to EXPLORE: orders
       * the new positions by how often they come up, and stops the lines (core keptPositions,
       * which needs the opponent's positions too to bound the ones without statistics).
       */
      reach: Object.fromEntries([...report.reached].map(([fen, p]) => [fen, Math.round(Math.min(1, p) * 1e6) / 1e6])),
      /** What I lose in a position of mine if I have forgotten my move (core errorCost); missing: unknown. */
      cost,
      /** Number of missing moves above the cutoff the user ignored (not in `gaps`), per repertoire owning them. */
      ignored: byOwner(kept.filter((g) => ignoredKeys.has(gapKey(g.fen, g.move!.uci)))),
      /** Number of missing moves above the cutoff left out as obvious (easy reply, or won), per repertoire owning them. */
      obvious: byOwner([...obvious]),
      // Most worth preparing first: how often it comes up times what I lose there unprepared
      // (1 − my score after it; a weak opponent move comes later, a dangerous one sooner).
      /** How far each repertoire's missing moves go (the probability of its last one listed). */
      cutoffs: Object.fromEntries(cutoffs),
      gaps: [...shown]
        .sort((a, b) => gapValue(b) - gapValue(a))
        .slice(0, MAX_GAPS)
        .map((g) => {
          const ranking = rankRepertoires(g, candidates);
          const owner = ownerOf(g);
          const path = lineOf(g, owner);
          return {
            kind: g.kind,
            fen: g.fen,
            move: g.move ?? null,
            prob: Math.min(1, g.prob),
            share: g.share ?? null,
            score: g.score ?? null,
            line: path.map((m) => m.san),
            ucis: path.map((m) => m.uci),
            /** null: a deviation inside the trunks of several repertoires (belongs to none of them). */
            repertoireId: owner,
            /** Every repertoire of the colour, best suited first (to prepare the hole in). */
            ranking: ranking.map((r) => r.key),
          };
        }),
    };
  };

  return { white: await analyse('white'), black: await analyse('black') };
}
