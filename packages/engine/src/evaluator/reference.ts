// A deliberately simple, slow evaluator used only by tests to cross-check the
// fast one. It ranks every 5-card subset and keeps the best.

/** Ranks of a 5-card hand as [category, ...tiebreak ranks]; compare lexically. */
function rankFive(cards: number[]): number[] {
	const ranks = cards.map((c) => c >> 2).sort((a, b) => b - a);
	const flush = cards.every((c) => (c & 3) === (cards[0] & 3));
	const unique = [...new Set(ranks)];
	let straightTop = -1;
	if (unique.length === 5) {
		if (ranks[0] - ranks[4] === 4) straightTop = ranks[0];
		else if (ranks.join() === "12,3,2,1,0") straightTop = 3;
	}
	const counts = new Map<number, number>();
	for (const r of ranks) counts.set(r, (counts.get(r) ?? 0) + 1);
	const groups = [...counts.entries()].sort(
		(a, b) => b[1] - a[1] || b[0] - a[0],
	);
	const shape = groups.map((g) => g[1]).join("");
	const order = groups.map((g) => g[0]);
	if (straightTop >= 0 && flush) return [8, straightTop];
	if (shape === "41") return [7, ...order];
	if (shape === "32") return [6, ...order];
	if (flush) return [5, ...ranks];
	if (straightTop >= 0) return [4, straightTop];
	if (shape === "311") return [3, ...order];
	if (shape === "221") return [2, ...order];
	if (shape === "2111") return [1, ...order];
	return [0, ...ranks];
}

export function compareRanks(a: number[], b: number[]): number {
	for (let i = 0; i < Math.max(a.length, b.length); i++) {
		const d = (a[i] ?? -1) - (b[i] ?? -1);
		if (d !== 0) return Math.sign(d);
	}
	return 0;
}

export function referenceRank(cards: number[]): number[] {
	let best: number[] = [];
	const n = cards.length;
	for (let a = 0; a < n; a++)
		for (let b = a + 1; b < n; b++)
			for (let c = b + 1; c < n; c++)
				for (let d = c + 1; d < n; d++)
					for (let e = d + 1; e < n; e++) {
						const rank = rankFive([
							cards[a],
							cards[b],
							cards[c],
							cards[d],
							cards[e],
						]);
						if (compareRanks(rank, best) > 0) best = rank;
					}
	return best;
}
