// Checks that code which reads anyone's input stays linear in its size,
// without a bound in milliseconds that a slow or loaded runner can break
// (#57). Each case runs on an input and on one four times its size, in turns,
// so the machine's speed and load fall on both. Linear code takes about 4
// times as long on the larger input, and less when the rest of the work is
// fixed: 1.2 to 4.3 times, and up to 7 for cases of a few ms, on a
// developer's Mac. The quadratic searches these tests were written for, put
// back in the review of #68 and again for #99, took 12 to 20 times as long and
// a second or more on the larger input: 25 to 70 s against 1.5 to 5 s for a
// run of spaces or of " - 2026/" in a header (review of #45, R14), and 1 to
// 7.5 s for the others.
//
// A case fails when the larger input takes more than 8 times as long as the
// smaller one and more than 200 ms. Below 200 ms the ratio means nothing: a
// garbage collection that falls in one run of a few ms and not in the other
// makes linear code look 6 times as slow at 4 times the size. Above it, one try
// decides nothing either way: a slow try of the larger input makes linear code
// look slow, and a slow try of the smaller one makes a quadratic search look
// linear (review of #68, R7: one such search passed 3 runs of 27 when a case
// that looked fine on its first try was never timed again). So once the larger
// input is over 200 ms, both inputs run 5 times and each keeps its best time; a
// quadratic search is slow every time. A larger input that took over 2 s, far
// longer than any slow try, isn't run again, so a broken run doesn't take five
// times as long.
//
// Time is the CPU time of the thread that runs the code, not the time on the
// clock (#99). On a machine with more work than cores, the clock also counts
// the time the thread waits for a core, and the best of 5 doesn't share that
// out fairly: a run of 25 ms can fall between two waits, and one of 200 ms
// can't. By the clock, a linear case took 9.1 times as long at 4 times the
// size on CI, and 17.6 times on a Mac running other checkouts' tests; in 20
// runs of the engine's tests under that load, 20 of the 66 cases whose larger
// input took over 20 ms went over 8 times by the clock, on tries where the
// thread's CPU time gave at most 6.8 (#99). The thread's CPU time leaves out
// the waits, and also what other threads do meanwhile, such as the garbage
// collector's helpers. `process.threadCpuUsage` is in Node 22.19.0 and later
// (the repo's `engines`); an older Node fails these checks at once and says
// so, rather than timing by the clock and failing linear code under load.
const RATIO = 8;
const FLOOR_MS = 200;
const TRIES = 5;
const SURE_MS = 2000;

type Usage = { user: number; system: number };
const node = (globalThis as { process?: { threadCpuUsage?: () => Usage } })
	.process;
const usage = node?.threadCpuUsage?.bind(node);
/** Milliseconds of this thread's CPU time. */
const now = () => {
	if (!usage)
		throw new Error(
			"The linear-time checks time by the thread's CPU time, which needs Node 22.19.0 or later (process.threadCpuUsage). Use a current Node 22 LTS.",
		);
	const { user, system } = usage();
	return (user + system) / 1000;
};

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
		const start = now();
		run(input);
		best[i] = Math.min(best[i], now() - start);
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
