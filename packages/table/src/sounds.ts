import type { Frame, Timeline, Tween } from "./timeline";

/**
 * The table's sounds (issue #109; `docs/design/table.md`, "Sound"). Each is
 * made in the browser from its recipe; this package only says which plays
 * when.
 */
export const SOUNDS = [
	"card",
	"turn",
	"fold",
	"check",
	"chip",
	"raise",
	"allIn",
	"award",
] as const;
export type Sound = (typeof SOUNDS)[number];

/** One sound at one moment of the timeline. */
export interface Cue {
	/** When the sound starts, in ms on the timeline (at normal speed). */
	at: number;
	/** The step whose move the sound belongs to. */
	step: number;
	sound: Sound;
}

/** The moment a tween of `frame` begins, in ms on the timeline. */
const beginOf = (frame: Frame, tween: Tween) =>
	frame.start + tween.begin * (frame.settled - frame.start);

/** The sound of an action step: one, at its start. */
function actionSound(timeline: Timeline, frame: Frame): Sound {
	const action = timeline.record.actions[frame.actions[0]];
	if (action.type === "fold") return "fold";
	if (action.type === "check") return "check";
	if (timeline.stills[frame.step].seats[action.seat]?.allIn) return "allIn";
	return action.type === "raise" ? "raise" : "chip";
}

/** The first moment, among `tweens` of `frame`, or null when there is none. */
function first(frame: Frame, tweens: Tween[]): number | null {
	if (!tweens.length) return null;
	return Math.min(...tweens.map((tw) => beginOf(frame, tw)));
}

/**
 * Every sound of the hand and the moment it starts, in order: the moment
 * the move it belongs to starts (the table's brief, "What makes a sound").
 * It reads only the frames and their tweens, so it is the same at every
 * speed; `realTimeAt` puts a cue in real time. Two of the same sound at the
 * same moment are one.
 */
export function soundCues(timeline: Timeline): Cue[] {
	const cues: Cue[] = [];
	const add = (frame: Frame, at: number | null, sound: Sound) => {
		if (at === null) return;
		if (cues.some((c) => c.at === at && c.sound === sound)) return;
		cues.push({ at, step: frame.step, sound });
	};
	for (const frame of timeline.frames) {
		const { tweens } = frame;
		switch (frame.kind) {
			case "deal":
				for (const tw of tweens)
					if (tw.type === "dealHole") add(frame, beginOf(frame, tw), "card");
				break;
			case "posts":
				add(frame, frame.start, "chip");
				break;
			case "action":
				add(frame, frame.start, actionSound(timeline, frame));
				break;
			case "street":
				for (const tw of tweens)
					if (tw.type === "dealBoard") add(frame, beginOf(frame, tw), "card");
				break;
			case "showdown": {
				// When the record shows a hand here, whichever way up the cards
				// were drawn (as `timingAt` goes by the record), so both views of
				// the hole cards sound the same. A showdown that only mucks, such as
				// the second one of an all-in hand, is silent.
				if (!Object.values(timeline.shownAt).includes(frame.step)) break;
				// The hands turn once the bets are in the pot, or from the start.
				const bets = tweens.filter(
					(tw) => tw.type === "chips" && tw.to.at === "pot",
				);
				const turnAt = Math.max(0, ...bets.map((tw) => tw.finish));
				add(
					frame,
					frame.start + turnAt * (frame.settled - frame.start),
					"turn",
				);
				break;
			}
			case "award":
				add(
					frame,
					first(
						frame,
						tweens.filter(
							(tw) =>
								tw.type === "chips" &&
								tw.from.at === "pot" &&
								tw.to.at === "stack",
						),
					),
					"award",
				);
				break;
		}
	}
	return cues.sort((a, b) => a.at - b.at);
}
