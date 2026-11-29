import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { holdSound, silence, unlock } from "./replayer/sound/player";

/**
 * Whether a replay makes its sounds (issue #109; `docs/design/replayer.md`,
 * "Sound"). One choice for the paste replay, the saved hand and the editor's
 * preview, kept in this browser; on unless the visitor turned it off. The
 * embed keeps a choice of its own, off at first and never stored.
 */

/** Where the choice is kept in this browser: `on` or `off`. */
export const SOUND_KEY = "hand-replayer.sound";

const listeners = new Set<() => void>();
const subscribe = (changed: () => void) => {
	listeners.add(changed);
	return () => listeners.delete(changed);
};

/** The choice for this page when storage is refused: it lasts for the page. */
let unstored: boolean | null = null;

/** Whether sound is on, as stored: nothing stored, or anything else, is on. */
export function soundOn(): boolean {
	if (unstored !== null) return unstored;
	try {
		return localStorage.getItem(SOUND_KEY) !== "off";
	} catch {
		return true;
	}
}
// The server can't know the choice; nothing it renders plays a sound, and
// the page reads the real one as soon as it hydrates.
const onServer = () => true;

// The embed's store: always off, it reads nothing and nothing changes it.
const inert = () => () => {};
const off = () => false;

/** Sets the stored choice. Where storage is refused it lasts for the page. */
function setSoundOn(on: boolean) {
	try {
		localStorage.setItem(SOUND_KEY, on ? "on" : "off");
		unstored = null;
	} catch {
		unstored = on;
	}
	for (const changed of listeners) changed();
}

/**
 * The Sound switch's state and its setter. `embed` gives the embed's own
 * choice instead: off, read from nowhere and kept nowhere (the store it
 * subscribes to then never touches localStorage).
 */
export function useSoundChoice(
	embed = false,
): [boolean, (on: boolean) => void] {
	const stored = useSyncExternalStore(
		embed ? inert : subscribe,
		embed ? off : soundOn,
		embed ? off : onServer,
	);
	const [own, setOwn] = useState(false);
	const on = embed ? own : stored;
	const set = useCallback(
		(next: boolean) => {
			// The switch is pressed: a gesture, so the context may start now.
			if (next) unlock();
			else silence();
			if (embed) setOwn(next);
			else setSoundOn(next);
		},
		[embed],
	);
	return [on, set];
}

/**
 * For a replay that can make sound, while it is on the page. While sound is
 * on, the first press or key in the view makes the audio context, from that
 * gesture's own handler, as browsers require. Nothing plays then: the first
 * sound is the move the press starts. When the last such replay leaves the
 * page, the context is closed and whatever it was playing stops.
 */
export function useSoundGestures(on: boolean) {
	useEffect(() => holdSound(), []);
	useEffect(() => {
		if (!on) return;
		const events = ["pointerdown", "pointerup", "keydown"] as const;
		for (const e of events) document.addEventListener(e, unlock, true);
		return () => {
			for (const e of events) document.removeEventListener(e, unlock, true);
		};
	}, [on]);
}
