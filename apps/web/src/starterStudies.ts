import type { Color } from '@e4e5/core';

/** A public Lichess study offered as a first repertoire (New repertoire, before anything is typed). */
export interface StarterStudy {
  /** The id in lichess.org/study/<id>. */
  id: string;
  color: Color;
  /** As shown: the opening, in both languages. */
  name: { fr: string; en: string };
  /** Its Lichess author (shown, credited). */
  author: string;
  /** One line: what it covers, for whom. */
  note?: { fr: string; en: string };
}

/**
 * Chosen studies to start from, per colour: the web app cannot search all Lichess studies
 * (lichessSearch.ts), so a newcomer without a Lichess account gets these. Empty: the section is hidden.
 */
export const STARTER_STUDIES: StarterStudy[] = [];
