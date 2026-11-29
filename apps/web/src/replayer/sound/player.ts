import type { SoundSink, Voice } from "../use-playback";
import { playVoice, type Started } from "./voices";

/**
 * The page's one audio context (issue #109; `docs/design/replayer.md`,
 * "Sound"). None exists until the visitor presses something in a replay
 * with sound on (`unlock`, from a gesture's own handler, as browsers ask),
 * so no page makes or starts any audio node on load. `silence` closes it,
 * and so does the last replay with sound leaving the page (`holdSound`).
 */

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
/** The sources played and not yet over, each with its start time. */
let scheduled: Started[] = [];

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

/** The longest any part of a sound lasts after it starts, in s, and more. */
const LONGEST = 0.5;

/**
 * Plays each voice once, `after` ms from now, so cues that fell in one frame
 * keep the spacing they have on the timeline. Nothing plays before `unlock`.
 */
export function play(voices: readonly Voice[]) {
	if (!ctx || !master || ctx.state === "closed") return;
	const now = ctx.currentTime;
	// Forget what is over, so the list holds only what may still sound.
	scheduled = scheduled.filter((s) => s.at + LONGEST > now);
	for (const { sound, after } of voices)
		scheduled.push(...playVoice(ctx, master, sound, now + after / 1000));
}

/**
 * Stops every part of a sound that hasn't started yet (a check's second
 * knock, the rest of a raked pot, a cue a frame's spacing put a few ms
 * ahead), for when the replay is paused or put somewhere else. What is
 * already sounding ends on its own, within its length.
 */
export function hush() {
	if (!ctx) {
		scheduled = [];
		return;
	}
	const now = ctx.currentTime;
	for (const s of scheduled)
		if (s.at > now) {
			try {
				s.node.stop(0);
			} catch {
				// Already stopped.
			}
			s.node.disconnect();
		}
	scheduled = scheduled.filter((s) => s.at <= now && s.at + LONGEST > now);
}

/** What `usePlayback` is given while sound is on. */
export const player: SoundSink = { play, hush };

/** Stops every sound at once and lets the context go. */
export function silence() {
	const was = ctx;
	ctx = null;
	master = null;
	scheduled = [];
	if (was && was.state !== "closed") void was.close().catch(() => {});
}

/** How many replays that can make sound are on the page. */
let holders = 0;

/**
 * Says a replay that can make sound is on the page, until the function it
 * gives back is called; when the last one goes, the context is closed, so
 * nothing of a replay the visitor left goes on sounding.
 */
export function holdSound(): () => void {
	holders++;
	let held = true;
	return () => {
		if (!held) return;
		held = false;
		holders--;
		if (holders === 0) silence();
	};
}
