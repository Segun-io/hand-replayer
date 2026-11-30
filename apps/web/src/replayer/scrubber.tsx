import type { Timeline } from "@hand-replayer/table";
import type { CSSProperties } from "react";

/**
 * A mark on the scrubber (issue #159): where a street or the showdown
 * begins, or a step that bets, raises or puts a player all in.
 */
export interface ScrubMark {
	step: number;
	kind: "street" | "action";
	/** For a street mark: "flop", "turn", "river" or "showdown". */
	street?: "flop" | "turn" | "river" | "showdown";
}

/**
 * The marks of a hand, in step order. A street mark goes on the first step
 * that deals the flop, the turn or the river, and on the first showdown
 * step, so only for streets the hand reaches; the second run of a hand run
 * twice deals again but marks nothing more. An action mark goes on each step
 * that bets or raises, and on a call that puts the player all in. Checks,
 * other calls, folds and posts have none.
 */
export function scrubMarks(timeline: Timeline): ScrubMark[] {
	const { frames, record, states } = timeline;
	const marks: ScrubMark[] = [];
	const marked = new Set<string>();
	for (const frame of frames) {
		const street =
			frame.kind === "showdown"
				? "showdown"
				: frame.kind === "street" && frame.street !== "preflop"
					? frame.street
					: null;
		if (street) {
			if (!marked.has(street)) {
				marked.add(street);
				marks.push({ step: frame.step, kind: "street", street });
			}
			continue;
		}
		if (frame.kind !== "action") continue;
		const action = record.actions[frame.actions[0]];
		if (!action) continue;
		const allIn =
			action.type === "call" &&
			states[frame.state]?.players.find((p) => p.seat === action.seat)
				?.allIn === true;
		if (action.type === "bet" || action.type === "raise" || allIn)
			marks.push({ step: frame.step, kind: "action" });
	}
	return marks;
}

/**
 * The step scrubber of the replay and of the editor's preview: a range
 * input over a track it doesn't draw itself. The track, its fill and the
 * marks are drawn behind the input, so the thumb passes over them, and each
 * sits where the thumb's centre is at its step (`.scrub` in styles.css).
 */
export function Scrubber(props: {
	id: string;
	marks: readonly ScrubMark[];
	step: number;
	last: number;
	valueText: string;
	onStep: (step: number) => void;
}) {
	const { step, last } = props;
	const at = (s: number) => (last ? s / last : 0);
	return (
		<div className="scrub" style={{ "--at": at(step) } as CSSProperties}>
			<div className="scrub-track" aria-hidden="true">
				{props.marks.map((mark) => (
					<span
						key={`${mark.kind}:${mark.step}`}
						className="scrub-mark"
						data-kind={mark.kind}
						data-street={mark.street}
						data-step={mark.step}
						style={{ "--at": at(mark.step) } as CSSProperties}
					/>
				))}
			</div>
			<input
				id={props.id}
				type="range"
				aria-label="Step"
				className="scrubber"
				min={0}
				max={last}
				step={1}
				value={step}
				aria-valuetext={props.valueText}
				onChange={(event) => props.onStep(Number(event.target.value))}
			/>
		</div>
	);
}
