import { describe, expect, it, vi } from "vitest";
import psGtowMtt from "../../../docs/research/gtow/pokerstars_mtt_8max_bbante_allin.txt?raw";
import { exportGGPoker } from "./ggpoker";
import { fingerprint, type HandRecord } from "./hand";
import { exportPokerStars, parsePokerStars } from "./pokerstars";

// The exporters' rules for when a tournament's name is written, changed as a
// later fix might change them. Stored fingerprints must not move with them
// (#54), so `contentKey` keeps its own copy of these rules.
const changed = vi.hoisted(() => ({ rupees: false, noTitles: false }));
vi.mock("./pokerstars/format", async (original) => {
	const format = await original<typeof import("./pokerstars/format")>();
	return {
		...format,
		// What #36 needs: buy-ins in rupees.
		namesBuyIn: (name: string) =>
			format.namesBuyIn(name) ||
			(changed.rupees && /^₹\d+\.\d{2}\+₹\d+\.\d{2} INR$/.test(name)),
	};
});
vi.mock("./ggpoker/format", async (original) => {
	const format = await original<typeof import("./ggpoker/format")>();
	return {
		...format,
		namesTitle: (name: string) => !changed.noTitles && format.namesTitle(name),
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
	it("doesn't change when the PokerStars exporter writes more names", () => {
		const rupees = named("₹136.50+₹13.50 INR");
		const before = exportPokerStars(rupees);
		changed.rupees = true;
		try {
			expect(exportPokerStars(rupees)).not.toBe(before);
			expect(exportPokerStars(rupees)).toContain(", ₹136.50+₹13.50 INR ");
			expect(fingerprint(rupees)).toBe("92bad592ca970c01");
		} finally {
			changed.rupees = false;
		}
	});

	it("doesn't change when the GGPoker exporter writes fewer names", () => {
		const before = exportGGPoker(mtt);
		changed.noTitles = true;
		try {
			expect(exportGGPoker(mtt)).not.toBe(before);
			expect(fingerprint(mtt)).toBe("522eb5d1a50d9393");
		} finally {
			changed.noTitles = false;
		}
	});
});
