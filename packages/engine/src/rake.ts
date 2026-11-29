import type { HandRecord } from "./hand";
import type { Pot } from "./rules";

// How each site takes a hand's rake from its pots. The record keeps only the
// hand's rake, so these are estimates of each site's rule. The exporters
// write each pot's collected lines by them, and the replay pays by them
// (`payout` in showdown.ts, #97), so a hand's replay and its text agree.

/**
 * The share of the deductions each pot pays, main pot first. GGPoker doesn't
 * publish its rule; this one is inferred from real hands (#43, R3). Through
 * the exporter, its collected lines equal the original's in 45 of 50 real
 * raked GGPoker hands with side pots, where splitting in proportion to the
 * pots matched 17:
 *
 * - every part but the Rake (the Jackpot fee, in the 43 of those hands that
 *   have one) comes from the largest pot;
 * - the Rake is 5% of each pot, the largest after that fee, rounded down;
 * - when that is more than the Rake, which is capped, each pot's share is
 *   scaled down to it and rounded, and the largest pot takes what rounding
 *   leaves; when it is less, the largest pot takes the rest.
 *
 * The 5% and the cap are not in the record and not published; they are what
 * fits those hands. Three choices here are guesses the hands don't settle:
 * taking the 5% after the fee (before it gives the same 45 of 50, and the
 * same 22,925 of all 22,972 real raked hands), the first of two equal largest
 * pots (none of the 50 has two), and where the guard below moves what is
 * left. A record whose parts don't add up to its rake counts it all as Rake.
 */
export function splitRake(
	pots: Pot[],
	rake: number,
	deductions: HandRecord["deductions"],
): number[] {
	const amounts = pots.map((p) => p.amount);
	const largest = amounts.indexOf(Math.max(...amounts));
	const listed =
		deductions && deductions.reduce((sum, d) => sum + d.amount, 0) === rake
			? deductions
			: undefined;
	const fees = listed
		? listed.reduce((sum, d) => (d.kind === "rake" ? sum : sum + d.amount), 0)
		: 0;
	const own = rake - fees;
	const shares = amounts.map((p, k) =>
		Math.floor(((p - (k === largest ? fees : 0)) * 5) / 100),
	);
	const total = shares.reduce((a, b) => a + b, 0);
	const scaled =
		total > own ? shares.map((x) => Math.round((x * own) / total)) : shares;
	scaled[largest] += own - scaled.reduce((a, b) => a + b, 0) + fees;
	// A pot gives between nothing and all it holds. Past that, what is left
	// comes from the earliest pots that still have room; and where rounding
	// took the largest pot below nothing (four pots of 20 and a Rake of 2,
	// review of #76, N2), the excess goes back to the latest pots that give
	// something.
	const clamped = scaled.map((x, k) => Math.min(Math.max(x, 0), amounts[k]));
	let left = rake - clamped.reduce((a, b) => a + b, 0);
	for (let k = 0; left > 0 && k < amounts.length; k++) {
		const more = Math.min(amounts[k] - clamped[k], left);
		clamped[k] += more;
		left -= more;
	}
	for (let k = amounts.length - 1; left < 0 && k >= 0; k--) {
		const less = Math.min(clamped[k], -left);
		clamped[k] -= less;
		left += less;
	}
	return clamped;
}

/**
 * How much of the hand's rake comes out of each pot, main pot first. The
 * record holds only the total, so this is an estimate of PokerStars' rule.
 *
 * In real hands (#36, R13) PokerStars rakes a share of each pot, and the
 * summary's pot figures are after it: the rake on the main pot, then on the
 * main and first side pot together, and so on, is a percentage of that much of
 * the pot, rounded to the cent, until the hand's rake (which may be capped) is
 * used up. The percentage isn't in the record, so it is taken as the rake over
 * the pot, to the nearest half percent and never less than half a percent: a
 * capped rake on a large pot would otherwise round to no percentage at all,
 * and the whole rake would come off the last pot instead of the main pot. Of
 * 10 real raked side-pot hands from 2010 to 2026 this gives 7 exactly; the 3
 * it misses were capped, where the rake over the pot is below the table's
 * percentage. 2008 hands, raked in 5-cent steps, mostly differ by a few cents.
 */
export function potRakes(pots: number[], rake: number): number[] {
	const total = pots.reduce((sum, p) => sum + p, 0);
	if (rake === 0 || total === 0) return pots.map(() => 0);
	const rate = Math.max(1, Math.round((rake / total) * 200)) / 200;
	const rakes: number[] = [];
	let upTo = 0;
	let taken = 0;
	pots.forEach((p, k) => {
		upTo += p;
		const target =
			k === pots.length - 1 ? rake : Math.min(rake, Math.round(upTo * rate));
		const r = Math.min(p, Math.max(0, target - taken));
		rakes.push(r);
		taken += r;
	});
	// A pot can't give more than it holds: what is left comes from the
	// earliest pots that still have room.
	for (let k = 0; taken < rake && k < pots.length; k++) {
		const more = Math.min(pots[k] - rakes[k], rake - taken);
		rakes[k] += more;
		taken += more;
	}
	return rakes;
}
