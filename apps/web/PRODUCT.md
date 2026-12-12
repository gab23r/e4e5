# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

Mobile web first. The same React app ships as an installable PWA (GitHub Pages) and as Android/iOS apps through Capacitor; the design language stays web, not native per OS.

## Users

Club players rated roughly 1200–2000 who play online on Lichess and/or Chess.com. They know the rules and a few openings, and want to stop losing early because they forget their lines or meet moves they never prepared. They use mansuba mostly on a phone, in short sessions (commute, before a game, a few minutes a day), often one-handed.

## Product Purpose

Build and learn chess opening repertoires, and train them until they stick. A user creates or imports a repertoire (on the board, PGN, or a Lichess study), reviews it with spaced repetition, tests it against a bot that plays what real players of their level play, and checks where their own games left their preparation.

Success for a newcomer: within minutes of first opening the app, they have a repertoire and have completed a first review session. Success over time: they come back daily and their lines hold up in real games.

## Positioning

Preparation at your real level. Lines, bot replies, and gap findings are driven by what Lichess players of the user's rating actually play (statistics built from the Lichess game database, per rating bucket), not by master games or engine-best moves. It is free, private, and runs entirely on the device (no account, no server), with two-way sync to Lichess studies.

## Operating Context

- Main surfaces: Home, Repertoires (list, new, reading/editing a chapter), Training (Réviser = spaced repetition, Jouer contre un bot = full lines to the end), Explorer, Games (synced from Lichess/Chess.com, gaps), Settings, Account.
- The chessboard (chessground) is the core interaction: moves are played by drag or tap, usually on a phone screen. Review and training sessions are the most frequent and most sensitive moments.
- Stockfish (WASM) runs in the browser for the engine panel and analysis; it competes with the UI for CPU on mobile devices.
- Data lives in SQLite (WASM, OPFS) on the device; statistics files per rating bucket are downloaded in Settings. Works offline once opened. Only Lichess and Chess.com (games, studies, OAuth PKCE) need the network.
- Interface in French and English (`t(fr, en)`), language chosen at start-up.

## Capabilities and Constraints

- Repertoires (one colour each) made of chapters, each chapter a position graph where transpositions merge; one chapter maps to one Lichess chapter.
- Training: FSRS spaced repetition ("Réviser", line-length setting applies here only) and bot play ("Jouer contre un bot", plays lines to the end, eight bot personalities in `public/bots/`).
- Gap finder, explorer by rating range and speed, best moves at your level, Stockfish, own games compared with repertoires.
- Fluidity is a hard requirement: board interaction during review and training must feel instant on mid-range phones. Heavy work (Stockfish, statistics, database) must never block a move or its animation.
- No server code paths: everything runs on the device or calls Lichess/Chess.com directly.
- Open: no built-in starter repertoires exist yet; how a newcomer gets a first repertoire fastest is an undecided product question.

## Brand Commitments

- Name: mansuba. Licence GPL-3.0.
- Statistics are always labelled as Lichess data for a stated rating range (e.g. "Lichess players rated X–Y"); no automatic Chess.com→Lichess rating conversion.

## Evidence on Hand

- Bot avatars: `public/bots/*.webp` (débutant, club, attaquant, gambit, positionnelle, experte, maître, machine).
- App icons: `public/icons/`, sources in `scripts/icons/*.svg`.
- No testimonials, user counts, or benchmarks exist; do not fabricate any.

## Product Principles

1. **The board never waits.** A move responds immediately; computation happens around the interaction, never in its way.
2. **Useful in the first session.** A first-time user reaches a completed review without reading docs or configuring anything.
3. **Your level, not the masters'.** Every recommendation is grounded in what players like the user actually face, and says so.
4. **Phone first, short sessions.** Every core flow works one-handed on a small screen in a few minutes.
5. **Yours, on your device.** No account required, data stays local, Lichess is an optional companion.
