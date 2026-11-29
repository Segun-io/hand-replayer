import { describe, expect, it, vi } from "vitest";
import psGtowMtt from "../../../docs/research/gtow/pokerstars_mtt_8max_bbante_allin.txt?raw";
import { exportGGPoker } from "./ggpoker";
import { fingerprint, type HandRecord } from "./hand";
import { exportPokerStars, parsePokerStars } from "./pokerstars";

// The exporters' rules for when a tournament's name is written, changed as a
// later fix might change them: under its flag each mock gives the opposite of
// the real rule, so the export changes whatever the real rule says (#36
// widened `namesBuyIn` to rupees). Stored fingerprints must not move with them
// (#54), so `contentKey` keeps its own copy of these rules.
const flipped = vi.hoisted(() => ({ buyIn: false, title: false }));
vi.mock("./pokerstars/format", async (original) => {
	const format = await original<typeof import("./pokerstars/format")>();
	return {
		...format,
		namesBuyIn: (name: string) => flipped.buyIn !== format.namesBuyIn(name),
	};
});
vi.mock("./ggpoker/format", async (original) => {
	const format = await original<typeof import("./ggpoker/format")>();
	return {
		...format,
		namesTitle: (name: string) => flipped.title !== format.namesTitle(name),
	};
});

const [mtt] = parsePokerStars(psGtowMtt).hands;
const named = (name: string): HandRecord => ({
	...mtt,
	tournament: {
		...(mtt.tournament as NonNullable<HandRecord["tournament"]>),
		name,
	},
});

// The fingerprints are the ones fingerprint.pins.json pins for these hands.
describe("the fingerprint", () => {
	it("doesn't change when the PokerStars exporter's rule for names does", () => {
		const rupees = named("₹136.50+₹13.50 INR");
		const before = exportPokerStars(rupees);
		// The real rule writes this name as it is (#36), and the fingerprint is
		// the one pinned from before that change.
		expect(before).toContain("₹136.50+₹13.50 INR Hold'em");
		expect(fingerprint(rupees)).toBe("92bad592ca970c01");
		flipped.buyIn = true;
		try {
			expect(exportPokerStars(rupees)).not.toBe(before);
			expect(fingerprint(rupees)).toBe("92bad592ca970c01");
		} finally {
			flipped.buyIn = false;
		}
	});

	it("doesn't change when the GGPoker exporter's rule for names does", () => {
		const before = exportGGPoker(mtt);
		expect(fingerprint(mtt)).toBe("522eb5d1a50d9393");
		flipped.title = true;
		try {
			expect(exportGGPoker(mtt)).not.toBe(before);
			expect(fingerprint(mtt)).toBe("522eb5d1a50d9393");
		} finally {
			flipped.title = false;
		}
	});
});
