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
- Each frame names the engine state it shows (`timeline.states[frame.state]`), so a caller can ask the engine for that step's `stats`.
- `sceneAt` returns plain data with no sizes or colours, so one scene draws at any size, in either theme, in chips or big blinds.
- `render` is deterministic: the same scene and options give the same pixels. It reads no clock and keeps no state.
- `overlay` is the caller's slot for stats, equity by seat and the note text. The renderer places them and computes none of them.
- The page must import `@hand-replayer/table/fonts.css`, which bundles the one font the table uses.

The look is specified in [`docs/design/table.md`](../../docs/design/table.md). Fixture hands are in `src/fixtures`, and `/dev/table` in the web app (development builds only) scrubs them.

After changing how the table draws, the screenshot baselines need a look: see "Local development" in the root `AGENTS.md`.
