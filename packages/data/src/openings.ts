/**
 * Opening names (lichess-org/chess-openings, seed/openings.tsv): a played game is named after the
 * last position of its opening that has a name (by position, so transpositions are recognised).
 * The table is given once by its user (setOpeningsTable): the server reads the file, the app
 * loads it with its code.
 */
import { fenKey, playSanOn, playUciOn, positionFromFen, START_FEN } from '@mansuba/core';

export interface Opening {
  eco: string;
  /** "Sicilian Defense: Najdorf Variation" */
  name: string;
  /** "Sicilian Defense" (the name before ":"). */
  family: string;
  /** UCI moves of the named line. */
  ucis: string[];
}

/** Longest named line, in plies: no need to look further in a game. */
let maxPlies = 0;
let byFen: Map<string, Opening> | null = null;
let table: (() => string) | null = null;

/** Where the table comes from (the text of openings.tsv), read the first time a name is asked. */
export function setOpeningsTable(read: () => string) {
  table = read;
  byFen = null;
  preparing = null;
}

/** Adds a line of the table (eco, name, PGN) to `map`. */
function addLine(map: Map<string, Opening>, line: string) {
  if (!line || line.startsWith('#') || line.startsWith('eco\t')) return;
  const [eco, name, pgn] = line.split('\t');
  if (!eco || !name || !pgn) return;
  const pos = positionFromFen(START_FEN);
  const ucis: string[] = [];
  for (const token of pgn.split(/\s+/)) {
    if (!token || /^\d+\.+$/.test(token)) continue;
    const m = playSanOn(pos, token);
    if (!m) return;
    ucis.push(m.uci);
  }
  const key = fenKey(pos);
  // Several lines reaching the same position: the first (shortest) name is kept.
  if (map.has(key)) return;
  map.set(key, { eco, name, family: name.split(':')[0]!.trim(), ucis });
  maxPlies = Math.max(maxPlies, ucis.length);
}

function load(): Map<string, Opening> {
  if (!table) throw new Error('Table des ouvertures non chargée (setOpeningsTable)');
  const map = new Map<string, Opening>();
  for (const line of table().split('\n')) addLine(map, line);
  return map;
}

let preparing: Promise<void> | null = null;
/**
 * Builds the table ahead of the first name asked, a few milliseconds at a time: built at once it
 * takes the main thread for seconds on a phone (thousands of lines played move by move).
 */
export function prepareOpenings(): Promise<void> {
  if (byFen) return Promise.resolve();
  const read = table;
  if (!read) throw new Error('Table des ouvertures non chargée (setOpeningsTable)');
  preparing ??= (async () => {
    const map = new Map<string, Opening>();
    const lines = read().split('\n');
    let since = Date.now();
    for (const line of lines) {
      addLine(map, line);
      if (Date.now() - since >= 8) {
        await new Promise((r) => setTimeout(r, 0));
        since = Date.now();
      }
    }
    if (table === read) byFen ??= map;
    preparing = null;
  })();
  return preparing;
}

/** The last named position along `moves` (played by `play`), null if none. */
function lastNamed(moves: string[], play: (pos: ReturnType<typeof positionFromFen>, move: string) => unknown): Opening | null {
  byFen ??= load();
  const pos = positionFromFen(START_FEN);
  let found: Opening | null = null;
  for (const move of moves.slice(0, maxPlies)) {
    if (!play(pos, move)) break;
    found = byFen.get(fenKey(pos)) ?? found;
  }
  return found;
}

/** The opening of a game (SAN moves), null if not even its first move is named. */
export const openingOf = (sans: string[]) => lastNamed(sans, playSanOn);

/** The opening of a line (UCI moves from the initial position), null if none is named. */
export const openingOfUcis = (ucis: string[]) => lastNamed(ucis, playUciOn);
