# Hand Replayer

## Problem

Today's poker hand replayers each do part of the job. Binked, the most used, has no hand-history import. Its saved hands can't be edited, and it shows no equity, no BB view and no notes. Its video export renders on a server, with a cap of 20 a day and 100 actions a hand, and needs sign-in. Other tools have pieces of the rest:

- Check Replay has a BB view and ICM, but behind a paywall and on desktop.
- ShareYourHand has a builder and range equity.
- Hero Replayer has import and permalinks.

No tool combines hand-history import, a validating editor, equity on every street, a chips/BB toggle, video made in the browser, good mobile playback, and export that GTO Wizard can import.

## Who it is for

No-Limit Hold'em players (MTT and cash) who want to show a hand to a coach, a study group, Discord or social media. Second, the same players building a personal database of hands to study. The data model serves the database now; its UI comes later, with accounts.

## What it does

1. The user creates a hand in one of two ways, which the home page offers side by side:
   - **Paste** a GGPoker or PokerStars hand history.
   - **Build** it in the editor: table size, blinds, ante and BB ante, seats, stacks, hero cards, then actions street by street, with only legal actions offered.
2. The hand opens in the **replayer**. It steps action by action, or plays automatically at a chosen speed. At every step it shows:
   - positions, stacks (chips or BB) and effective stack
   - pot, SPR, the pot odds to call, and the bet size as a percentage of the pot
   - equity for each player whose cards are known
   - M-ratio for tournaments
   - the note on the current action, if there is one
3. The user **saves** the hand. It gets an unguessable public link. The browser that created it keeps a private edit/delete token, so the hand can be edited afterwards.
4. The user **exports**:
   - hand-history text in PokerStars format (the default) or GGPoker format, ready to upload to GTO Wizard
   - an MP4 video in 16:9, 9:16 or 1:1, at the chosen speed and in chips or BB
   - an iframe embed

## Must

- **Hand model.** A versioned JSON hand record covers:
  - game (NLHE), table size 2–9, stakes, ante and BB ante, straddle
  - seats, stacks and hole cards (known or unknown)
  - the ordered action log
  - board, run-it-twice boards, showdown and winners
  - rake
  - tournament fields: tournament id, buy-in, level, players left, payouts
  - source site and the raw imported text
  - notes on actions

  Check: schema unit tests, and every fixture round-trips through the model.
- **Rules engine.** From the record it computes, at every step: whose turn it is, which actions are legal, the min-raise and max bet, side pots, and pot awards. It rejects impossible hands. Check: unit tests covering blinds and antes, BB ante, straddle, incomplete all-in raises, multiple side pots, heads-up blind order, split pots and odd chips.
- **Hand evaluation and equity.** Exact equity by full enumeration of the remaining board, for 2–9 players whose cards are known, preflop through river. It runs in a Web Worker and takes under 1 second for a heads-up preflop hand. Players with unknown cards show "unknown". Check: unit tests against known equities (AA vs KK about 82/18, AKs vs QQ, three-way spots), and a benchmark test.
- **Derived stats** at every step: effective stack, pot, SPR, pot odds, bet as a percentage of the pot, stack in BB, M-ratio. Check: unit tests on fixture hands at chosen steps.
- **Import of GGPoker and PokerStars text**, cash and MTT, including:
  - antes and BB ante
  - all-ins
  - side pots
  - shows and mucks
  - run-it-twice (GGPoker)
  - cash-out lines (ignored without failing)

  A paste may hold several hands; the user picks one. Errors point to the line that failed. Check: parser tests on the fixtures in `docs/research/samples/` and on more real-format fixtures that cover each case listed.
- **Export to PokerStars and GGPoker text.** Check:
  - Round trip: importing an exported hand gives an equal hand record, for every fixture and for hands built in the editor.
  - Snapshot tests of the exact text.
  - A one-time check by a person that GTO Wizard accepts the exports (see "Only a person can do").
- **GTO Wizard warnings.** The export screen warns when a hand won't analyse well on GTO Wizard: all-ante structures, multiway postflop, more than 9 players, or unusual stack depths. Check: unit tests for each warning.
- **Start screen.** The home page `/` offers the two ways with the same weight, each with one line that says what it is for: "Replay a hand history" opens the paste box at `/replay`, and "Build a hand" opens the editor at `/new`. A visitor with a hand on the clipboard is two actions from its replay (the choice, then the paste). The wordmark in the top bar returns to the start screen from every page; from the editor with unsaved work it asks first. The screen is links and text, so it works with scripts off and with no backend. Check: Playwright tests that take both ways from `/`, by pointer and by keyboard alone at 360px in both themes; that go back and forward through the steps and reload each; and that press the wordmark on a replay, a saved hand and the editor, with and without unsaved work.
- **Hand editor**, step by step, offering only legal actions (from the rules engine). Bet sizes can be entered in chips, in BB or as a percentage of the pot. A saved hand can be edited again. Check: Playwright test that builds a 3-way MTT hand with an all-in and a side pot, saves it, reopens it and edits it.
- **Replayer.**
  - Step forward and back, play and pause, speed, and a scrubber.
  - Keyboard shortcuts.
  - Chips/BB toggle.
  - Anonymize names, on by default on shared links.
  - Mobile-first layout that works at a width of 360px.
  - The table is drawn by a single Canvas 2D scene renderer. The replayer and the video exporter use the same renderer, so the video matches what is on screen.

  Check:
  - Playwright tests at 360px and 1280px: import a fixture, step through it, check the shown pot and stacks, toggle BB.
  - Screenshot comparison tests of the renderer at key steps.
- **Notes on actions.** Shown in the replayer and drawn into the video. Check: the Playwright test adds a note and sees it on the replay page.
- **Save and share without accounts.**
  - Hands are stored in Convex with a random public id.
  - The edit token is stored only as a hash. The creating browser keeps the token in localStorage.
  - Anyone with the link can view; only the token can edit or delete.

  Check: convex-test unit tests for create, get, update (with and without the token) and delete. A Playwright test that shares a hand and opens the link in a fresh browser context.
- **Embed.** A route that shows the replayer alone, for use in an iframe. Check: Playwright loads the embed route.
- **Video export in the browser.**
  - MP4 (H.264) in 16:9, 9:16 or 1:1, at 1080p and 30fps, at the chosen speed and in chips or BB.
  - Frames are drawn offline and encoded with WebCodecs and Mediabunny, faster than real time.
  - Where WebCodecs is missing, it falls back to MediaRecorder recording in real time.
  - Shows progress and can be cancelled. No server, no cap.

  Check: a Playwright test in Chromium exports a fixture hand. Mediabunny reads the output back to check its duration, size and frame count.
- **Deployed.** Every push to `main` deploys the backend to Convex from GitHub Actions and the web app to Cloudflare Workers from Cloudflare's Git integration (Workers Builds), in parallel, at `https://hand-replayer-web.segun.workers.dev`. Cloudflare's build of `main` takes the production Convex URL from the repo, and a build of any other branch fails. Check: the Convex deploy job and Cloudflare's build pass on the merge commit, and a smoke test against the live URL imports a fixture and opens its share link.

## Later

- Equity against a range: choose or paint a villain range.
- ICM and bubble factor, using the tournament fields already stored.
- User accounts (Better-Auth on Convex), hands owned by users, collections, private hands.
- Bulk upload of a whole tournament or session file, and a personal database with search and filters.
- More import formats: Winamax, iPoker, 888, WPN/ACR, PartyPoker, Hand2Note.
- PLO, PLO5 and short deck.
- GIF export, voice narration, custom card and table themes.
- Comments on shared hands.
- A link with neverfold, so hands from club games land in the replayer.

## Never

- **Video rendered on a server.** Rendering in the browser costs nothing, has no cap, and is a reason to choose us over Binked.
- **Remotion.** It needs a license once there are more than three people, and its renderer in the browser supports only a subset of features. Our own Canvas renderer with Mediabunny does the same job.
- **Solver output of our own.** We export to GTO Wizard instead of competing with it.

## Stack

- **Same stack as `neverfold`:**
  - pnpm and Turborepo monorepo, with Biome for linting and formatting
  - TanStack Start with React, Tailwind and shadcn/ui, deployed to Cloudflare Workers with wrangler
  - Convex for the database, with Better-Auth on Convex when accounts arrive

  You already run and deploy this stack, so there's nothing new to learn and it's known to work on Workers.
- **The poker engine is its own package with no dependencies:** rules, model, parser, exporter, evaluator, equity and stats. All of it is pure TypeScript and tested with Vitest. Most of the risk in this project is in the engine, and an agent can verify it entirely from the command line.
- **Equity:** our own enumeration on top of a fast evaluator. That is `@pokertools/evaluator` (MIT, maintained) if it bundles cleanly into a worker, otherwise an evaluator of our own. Run in a Web Worker.
- **Video:** Mediabunny (MPL-2.0) with WebCodecs.
- **Alternatives considered:**
  - Cloudflare D1 with Drizzle: also workable, with one account fewer. But it means writing the API by hand, and it leaves the path you already use for auth. Not worth it.
  - Next.js on Vercel: a stack you don't use with this backend.
  - Supabase: one more account, and a stack you don't use.

## Key decisions

- **The hand record is the single source of truth.**
  - The record stores the setup and the ordered action log only.
  - Everything else is derived at read time by replaying the log through the rules engine: pots, stacks, legal actions, stats and equity.
  - The record carries a schema version, so later formats (PLO, range equity) can migrate.
- **Imported raw text is kept** alongside the parsed record, so a hand can be parsed again when the parser improves.
- **Convex `hands` table.** Fields:
  - `publicId`, `editTokenHash` and the hand record
  - fields for querying later: site, game type, stakes, BB, table size, tournament id, played-at time and hero position
  - `createdAt` and `updatedAt`

  `ownerId` is optional and empty until accounts arrive, so accounts don't require a migration.
- **Export always comes from the hand record, never from stored text.**
  - Each exporter writes text that the importer for the same format reads back exactly.
  - PokerStars-format text is the default, because GTO Wizard and the trackers all read it.
  - Hands built in the editor get synthetic hand and table ids, consistent with the site's id format.
- **Player names:** GGPoker's hashed names are kept as they are. Anonymizing changes only the display, never the stored record.
- **One Canvas 2D renderer**, `render(scene, ctx, size, theme)`, driven by a timeline of the record's steps and the animations between them. The replayer runs it on requestAnimationFrame; the exporter runs it at fixed frame times.

## How it is verified

- **Verify command:** `pnpm verify`, which runs Biome, a type check, Vitest (the engine plus convex-test), the build and Playwright.
- **In CI:** the `check` job runs it, and the protected branch requires it.
- **Agents** run Convex locally with the local backend for Playwright, so no cloud credentials are needed for development.
- **Fixtures:** they live in the engine package and grow with each parser case.
- **Deploy:** checked by the smoke test against the live URL after every merge to `main`.

## Only a person can do

- [ ] Create the Convex project (or approve the agent creating it under your Convex account), and add a production deploy key to the repo's GitHub secrets as `CONVEX_DEPLOY_KEY`.
- [ ] Connect the repo to the Cloudflare Worker `hand-replayer-web` with Workers Builds, with the build settings in `AGENTS.md` (issue #2). The web app's deploy runs in Cloudflare, so GitHub needs no Cloudflare secret.
- [ ] Once the exporter lands, upload the exported PokerStars and GGPoker sample files to GTO Wizard. Confirm they import and analyse, or report the error text.
- [ ] Later: a domain and the product name.

## Unknowns to settle first

1. **Whether GTO Wizard accepts hands we generate.** Its importer works out the site from the header and may check hand ids, table names or the time zone. Spike: hand-write one PokerStars cash, one PokerStars MTT and one GGPoker MTT export early. A person uploads them, before the exporter is finished.
2. **Equity speed in a worker on a mid-range phone.** Spike: enumerate a heads-up preflop spot with the chosen evaluator in a worker, aiming for under 1 second on a phone and under 300ms on a desktop.
3. **Video export.** Spike: draw 300 frames with a stub renderer and encode them to 1080p MP4 with Mediabunny. Measure the time in Chrome and Safari, and confirm the fallback to MediaRecorder works.

## Destination

- `pnpm verify` passes on `main` in CI.
- Deployed production: paste each fixture in `docs/research/samples/` and get a correct replay. Build a hand in the editor, save it, open the share link in a fresh browser, toggle BB, and see equity on every street.
- Export of the same hand to PokerStars and GGPoker text re-imports to the same record, and a person has confirmed GTO Wizard accepts both formats.
- Export of a 9:16 MP4 from the deployed app plays in a standard player, with notes visible.
- The replay page works at 360px wide.
