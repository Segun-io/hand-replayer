# @hand-replayer/table

The poker table: a timeline of a hand's steps and a Canvas 2D renderer for any moment of it. The live replayer and the video exporter both draw with it, so a video matches the screen. It has no React and no DOM beyond a 2D context.

```ts
import { buildTimeline, loadTableFonts, render, sceneAt } from "@hand-replayer/table";

const timeline = buildTimeline(record); // one frame per step, with tweens
await loadTableFonts(names); // once, before the first draw
const scene = sceneAt(timeline, timeMs); // any time, settled or mid-tween
render(ctx, scene, { width, height, theme: "dark", units: "bb", anonymize, overlay });
```

- `buildTimeline(record)` replays the record with the engine and returns frames keyed by step. `frame.settled` is the time a step stands still; the replayer steps to those, and the exporter samples every frame time in between.
- `timeline.outcome` says how the hand ended: `unfinished`, `awarded` (with what each seat collects, by the engine's `payout`, and `estimates` set when the amounts are an estimate of what the site paid: `rakeSplit`, how it split the rake across side pots, or `sharedPot`, how GGPoker split a pot between players) or `undecided`. A pot goes to the best hand only when the hands of all the players left in it are known, and a player who mucks gives it up. When the record doesn't settle a pot, the timeline ends without an award step and the last scene has `undecided` set; it never names a winner from the cards it happens to know.
- A hand run twice (a showdown with a second board of five cards) has `timeline.runs`, and its second run comes after the first: the first run's streets and its `award`, then the `street` steps that deal the second run and a second `award`. `frame.run` names the run of a step that belongs to one, `outcome.runs` is what each run pays (the engine's `payout`, by the rule of the site the hand came from; the runs add up to `outcome.awards`), and `boardAt(timeline, step)` gives the board a step's numbers are about. Every other hand has the timeline it would have with no second board.
- Each frame names the engine state it shows (`timeline.states[frame.state]`), so a caller can ask the engine for that step's `stats`.
- `sceneAt` returns plain data with no sizes or colours, so one scene draws at any size, in either theme, in chips or big blinds.
- `render` is deterministic: the same scene and options give the same pixels. It reads no clock and keeps no state, and it resets the drawing settings a caller left on the context, so it can share a context with other drawing. Only the caller's transform and clip apply.
- `overlay` is the caller's slot for stats, equity by seat and the note text. The renderer places them and computes none of them. Equity is written to one decimal when the caller also passes `equityDecimals: equityDecimals(timeline, units)`, which is one answer for the whole hand (whether every stack it shows leaves room for the decimal); left out, the plates write whole percents.
- The page must import `@hand-replayer/table/fonts.css`, which bundles the one font the table uses. `loadTableFonts` rejects when the font is not there, rather than let the table draw with a fallback. In a worker, add the faces to `self.fonts` and pass that as the second argument.

The look is specified in [`docs/design/table.md`](../../docs/design/table.md). Fixture hands are in `src/fixtures`, and `/dev/table` in the web app (development builds only) scrubs them.

After changing how the table draws, the screenshot baselines need a look: see "Local development" in the root `AGENTS.md`.
