import type { Color } from '@mansuba/core';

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
export const STARTER_STUDIES: StarterStudy[] = [
  {
    id: 'FrQSyJ53',
    color: 'white',
    name: { fr: 'Partie italienne', en: 'Italian Game' },
    author: 'caelT8',
    note: { fr: 'Giuoco Piano, Pianissimo, gambit Evans', en: 'Giuoco Piano, Pianissimo, Evans Gambit' },
  },
  {
    id: 'KjivNw7F',
    color: 'white',
    name: { fr: 'Système de Londres', en: 'London System' },
    author: 'FunnyAnimatorJimTV',
    note: { fr: 'contre …d5, Benoni, Benko et d’autres', en: 'against …d5, Benoni, Benko and more' },
  },
  {
    id: 'BWHhJ7yD',
    color: 'black',
    name: { fr: 'Défense slave', en: 'Slav Defense' },
    author: 'nklschs',
    note: { fr: 'variante tchèque et ses lignes annexes', en: 'Czech Variation and its sidelines' },
  },
];
