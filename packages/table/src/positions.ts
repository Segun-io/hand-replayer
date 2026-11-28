import type { HandRecord } from "@hand-replayer/engine";

/** Seat numbers in clockwise order, starting with the first seat after `after`. */
export function clockwiseFrom(seats: readonly number[], after: number) {
	const sorted = [...seats].sort((a, b) => a - b);
	return [
		...sorted.filter((n) => n > after),
		...sorted.filter((n) => n <= after),
	];
}

const LATE = ["BTN", "CO", "HJ", "LJ"];

/**
 * Names each seat's position: SB, BB, UTG, UTG+1, LJ, HJ, CO, BTN.
 *
 * The blinds are read from the posts in the record, so a dead small blind or
 * an empty button seat is named the way the hand was played. Where a blind
 * was not posted, it is the seat the blind falls on. The other seats are
 * named by their order of action before the flop. This is display text only;
 * the order of play itself comes from the engine.
 */
export function positionNames(record: HandRecord): Record<number, string> {
	const seats = record.seats.map((s) => s.seat);
	const order = clockwiseFrom(seats, record.buttonSeat);
	const posted = (kind: "sb" | "bb") =>
		record.actions.find((a) => a.type === "post" && a.kind === kind)?.seat;
	const headsUp = seats.length === 2;
	const bb =
		posted("bb") ??
		(headsUp ? order.find((n) => n !== record.buttonSeat) : order[1]);
	// A seat that is all in for the ante posts no small blind but still sits
	// in it: without a post, the small blind is the first seat after the
	// button, unless that seat is the big blind (a dead small blind).
	const next = headsUp ? record.buttonSeat : order[0];
	const sb = posted("sb") ?? (next !== bb ? next : undefined);
	const names: Record<number, string> = {};
	if (sb !== undefined) names[sb] = "SB";
	if (bb !== undefined) names[bb] = "BB";
	// The remaining seats, first to act before the flop first.
	const rest = clockwiseFrom(seats, bb ?? record.buttonSeat).filter(
		(n) => n !== sb && n !== bb,
	);
	rest.forEach((seat, i) => {
		const fromButton = rest.length - 1 - i;
		const early = i === 0 ? "UTG" : `UTG+${i}`;
		names[seat] =
			seat === record.buttonSeat
				? "BTN"
				: i === 0 && rest.length >= 3
					? "UTG"
					: (LATE[fromButton] ?? early);
	});
	return names;
}
