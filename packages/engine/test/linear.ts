// Checks that code which reads anyone's input stays linear in its size,
// without a bound in milliseconds that a slow or loaded runner can break
// (#57). Each case runs on an input and on one four times its size, in turns,
// so the machine's speed and load fall on both. Linear code takes about 4
// times as long on the larger input, and less when the rest of the work is
// fixed: 1.2 to 4.3 times, and 7 for one case of a few ms, on a developer's
// Mac. The quadratic searches these tests were written for, put back in the
// review of #68, took 10 to 18 times as long and a second or more on the
// larger input: 40 s against 2.8 s for a run of spaces in a header (review of
// #45, R14), and 1 to 6 s for the others.
//
// A case fails when the larger input takes more than 8 times as long as the
// smaller one and more than 200 ms. Below 200 ms the ratio means nothing: on a
// loaded machine one pause makes a 3 ms run take 100 ms. Above it, one try
// decides nothing either way: a pause on the larger input makes linear code
// look slow, and a pause on the smaller one makes a quadratic search look
// linear (review of #68, R7: one such search passed 3 runs of 27 when a case
// that looked fine on its first try was never timed again). So once the larger
// input is over 200 ms, both inputs run 5 times and each keeps its best time;
// a quadratic search is slow every time. A larger input that took over 2 s,
// far longer than any pause, isn't run again, so a broken run doesn't take
// five times as long.
const RATIO = 8;
const FLOOR_MS = 200;
const TRIES = 5;
const SURE_MS = 2000;

/**
 * What a case's times were, when the larger input (four times the smaller)
 * took far more than linear time, or undefined.
 */
export function superlinear<T>(
	label: string,
	[small, large]: readonly [T, T],
	run: (input: T) => unknown,
): string | undefined {
	const best = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
	const slow = () => best[1] > FLOOR_MS && best[1] > RATIO * best[0];
	const time = (i: number, input: T) => {
		const start = performance.now();
		run(input);
		best[i] = Math.min(best[i], performance.now() - start);
	};
	for (let t = 0; t < TRIES; t++) {
		time(0, small);
		if (t === 0 || best[1] < SURE_MS) time(1, large);
		// Under the floor there is nothing to judge.
		if (best[1] <= FLOOR_MS) break;
		// A larger input that won't run again and already looks slow stays
		// slow: more runs of the smaller one can only lower its best time.
		if (best[1] >= SURE_MS && slow()) break;
	}
	return slow()
		? `${label}: ${best[0].toFixed(1)} ms, then ${best[1].toFixed(0)} ms at 4 times the size`
		: undefined;
}
