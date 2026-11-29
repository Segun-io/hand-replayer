import type { Sound } from "@hand-replayer/table";
import { playVoice } from "./voices";

/**
 * The page's one audio context (issue #109; `docs/design/replayer.md`,
 * "Sound"). None exists until the visitor presses something in a replay
 * with sound on (`unlock`, from a gesture's own handler, as browsers ask),
 * so no page makes or starts any audio node on load. `silence` closes it.
 */

let ctx: AudioContext | null = null;
let master: GainNode | null = null;

/** Every recipe is made at its own level; the master leaves it as it is. */
const MASTER = 1;

type AudioSessionNavigator = Navigator & {
	audioSession?: { type: string };
};

/**
 * Makes the audio context, or wakes it. Call it only from the handler of a
 * press or a key: that is what lets a browser start the context.
 */
export function unlock() {
	if (typeof window === "undefined") return;
	if (!ctx) {
		const Context =
			window.AudioContext ??
			(window as unknown as { webkitAudioContext?: typeof AudioContext })
				.webkitAudioContext;
		if (!Context) return;
		try {
			// Safari: mix with the visitor's own audio instead of stopping it,
			// and follow the ring/silent switch.
			const session = (navigator as AudioSessionNavigator).audioSession;
			if (session) session.type = "ambient";
		} catch {
			// No audio session to set.
		}
		try {
			ctx = new Context({ latencyHint: "interactive" });
		} catch {
			return;
		}
		master = ctx.createGain();
		master.gain.value = MASTER;
		master.connect(ctx.destination);
	}
	if (ctx.state === "suspended") void ctx.resume().catch(() => {});
}

/** Plays each sound once, now. Nothing plays before `unlock`. */
export function play(sounds: readonly Sound[]) {
	if (!ctx || !master || ctx.state === "closed") return;
	const when = ctx.currentTime;
	for (const sound of new Set(sounds)) playVoice(ctx, master, sound, when);
}

/** Stops every sound at once and lets the context go. */
export function silence() {
	const was = ctx;
	ctx = null;
	master = null;
	if (was && was.state !== "closed") void was.close().catch(() => {});
}
