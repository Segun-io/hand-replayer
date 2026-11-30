import {
	type FacingStat,
	formatAmount,
	formatRatio,
	type HandRecord,
	stats,
} from "@hand-replayer/engine";
import type { Units } from "./render";
import type { Scene, Timeline } from "./timeline";

/**
 * The engine's figures for the player to act on one step: the ones the
 * page's Stats box shows, less who is to act and the pot, which the table
 * shows already.
 */
export interface TurnFigures {
	/** The seat to act. */
	seat: number;
	effective: number | null;
	spr: number | null;
	facing: FacingStat | null;
}

/**
 * The to-act figures of every step of a hand, from the engine's `stats()`.
 * A caller that wants them on the table (`turn` in `render`'s options)
 * works them out once for the hand with `turnStats` and passes them with
 * every scene of it, as it does the plates' form.
 */
export interface TurnStats {
	/**
	 * By step: the figures of the state the step settles on, or null when
	 * nobody is to act there.
	 */
	steps: readonly (TurnFigures | null)[];
}

/** The to-act figures of every step of `timeline`. */
export function turnStats(
	timeline: Pick<Timeline, "states" | "frames" | "record">,
): TurnStats {
	const { states, frames, record } = timeline;
	return {
		steps: frames.map((frame) => {
			const seat = states[frame.state]?.toAct ?? null;
			if (seat === null) return null;
			const figures = stats(states, frame.state, record);
			return {
				seat,
				effective: figures.effectiveStack,
				spr: figures.spr,
				facing: figures.facing,
			};
		}),
	};
}

/**
 * The figures `scene` shows beside its seat to act, if any. They go with the
 * to-act bar (`SceneSeat.toAct`): while a step's move runs, and while a
 * betting action's hold plays up to its hand-off (`handOffAt`), the bar is
 * still on the seat it was on in the step before, and so are that step's
 * figures; once the bar has moved on, both are the step's.
 */
export function turnAt(
	turn: TurnStats,
	scene: Pick<Scene, "step" | "progress" | "seats">,
): TurnFigures | null {
	const seat = scene.seats.find((s) => s.toAct)?.seat;
	if (seat === undefined) return null;
	// Settled, the bar is on the step's seat unless it is still on the
	// player who acted; in the move, it is always on the step before's.
	const steps =
		scene.progress >= 1 ? [scene.step, scene.step - 1] : [scene.step - 1];
	for (const step of steps) {
		const figures = turn.steps[step];
		if (figures?.seat === seat) return figures;
	}
	return null;
}

/** One figure of the callout: its label, as drawn, and its value. */
export interface TurnCell {
	id: "effective" | "spr" | "to-call" | "pot-odds" | "bet-size";
	label: string;
	value: string;
}

/**
 * The callout's cells, in rows: the depth (effective stack and SPR) on the
 * first, and, when the player faces a bet, the price on the second (to
 * call, pot odds and bet size). Written as the page's Stats box writes
 * them; a figure that doesn't apply is left out, and so is a row with none.
 */
export function turnCells(
	figures: TurnFigures,
	record: Pick<HandRecord, "currency" | "bb">,
	units: Units,
): TurnCell[][] {
	const amount = (n: number) => formatAmount(n, record, units);
	const depth: TurnCell[] = [];
	if (figures.effective !== null)
		depth.push({
			id: "effective",
			label: "EFFECTIVE",
			value: amount(figures.effective),
		});
	if (figures.spr !== null && Number.isFinite(figures.spr))
		depth.push({ id: "spr", label: "SPR", value: formatRatio(figures.spr) });
	const price: TurnCell[] = [];
	const { facing } = figures;
	if (facing) {
		price.push(
			{ id: "to-call", label: "TO CALL", value: amount(facing.toCall) },
			{
				id: "pot-odds",
				label: "POT ODDS",
				value: formatRatio(facing.potOdds, "percent"),
			},
		);
		if (facing.betPct !== null && Number.isFinite(facing.betPct))
			price.push({
				id: "bet-size",
				label: "BET SIZE",
				value: formatRatio(facing.betPct, "percent"),
			});
	}
	return [depth, price].filter((row) => row.length > 0);
}
