import { describe, expect, it } from "vitest";
import type { Ctx } from "./draw";
import { headsUpCash, nineHanded, sidePotShowdown } from "./fixtures";
import { type RenderOptions, render } from "./render";
import { themes } from "./theme";
import { buildTimeline, sceneAt } from "./timeline";

/**
 * A stand-in for a 2D context that writes down every call and every
 * property it is given, so two drawings can be compared without a browser.
 */
function recorder() {
	const log: string[] = [];
	let font = "";
	const ctx = new Proxy(
		{},
		{
			get(_, name: string) {
				if (name === "letterSpacing") return "0px";
				if (name === "measureText")
					return (text: string) => {
						const size = Number(/(\d+(\.\d+)?)px/.exec(font)?.[1] ?? 10);
						return { width: text.length * size * 0.45 };
					};
				return (...args: unknown[]) => {
					log.push(`${name}(${args.map((a) => JSON.stringify(a)).join(",")})`);
				};
			},
			set(_, name: string, value: unknown) {
				if (name === "font") font = String(value);
				log.push(`${name}=${JSON.stringify(value)}`);
				return true;
			},
			has: () => true,
		},
	) as unknown as Ctx;
	const texts = () =>
		log.flatMap((line) => {
			const m = /^fillText\("((?:[^"\\]|\\.)*)"/.exec(line);
			return m ? [JSON.parse(`"${m[1]}"`) as string] : [];
		});
	const fills = () =>
		log.flatMap((line) => {
			const m = /^fillStyle="(.*)"$/.exec(line);
			return m ? [m[1]] : [];
		});
	return { ctx, log, texts, fills };
}

const video: RenderOptions = { width: 1920, height: 1080 };
const timeline = buildTimeline(sidePotShowdown);
const shove = timeline.frames.find((f) => f.actions.includes(15));
const shoveScene = sceneAt(timeline, shove?.settled ?? 0);
const draw = (scene = shoveScene, options: Partial<RenderOptions> = {}) => {
	const r = recorder();
	render(r.ctx, scene, { ...video, ...options });
	return r;
};

describe("render", () => {
	it("draws the same thing every time it is given the same scene", () => {
		const first = draw().log;
		expect(first.length).toBeGreaterThan(200);
		expect(draw().log).toEqual(first);
		// A scene rebuilt from the record draws the same too.
		const rebuilt = sceneAt(
			buildTimeline(sidePotShowdown),
			shove?.settled ?? 0,
		);
		expect(draw(rebuilt).log).toEqual(first);
	});

	it("draws part-way through a tween, and differently from the settled step", () => {
		if (!shove) throw new Error("No frame for the shove");
		const mid = sceneAt(timeline, (shove.start + shove.settled) / 2);
		expect(mid.flights).toHaveLength(1);
		expect(draw(mid).log).not.toEqual(draw().log);
	});

	it("shows names, positions, stacks, bets, the pot and the action", () => {
		const texts = draw().texts();
		for (const text of [
			"NightOwl88",
			"Ines_R",
			"Okonkwo",
			"BTN",
			"CO",
			"BB",
			"ALL-IN",
			"RAISE",
			"POT",
			"49,600", // the hero's shove
			"21,000", // the raise it answers
			"34,400", // the cutoff's stack behind
			"97,000", // the pot, bets included
			"D",
		])
			expect(texts).toContain(text);
		// The shove left one player all in for less: main and side pot.
		expect(texts.some((t) => /^MAIN [\d,]+ {2}· {2}SIDE [\d,]+$/.test(t))).toBe(
			true,
		);
	});

	it("tags a fold until the next street, then only dims the seat", () => {
		const fold = timeline.frames[2];
		expect(draw(sceneAt(timeline, fold.settled)).texts()).toContain("FOLD");
		expect(draw().texts()).not.toContain("FOLD");
	});

	it("draws amounts in big blinds when asked", () => {
		const texts = draw(shoveScene, { units: "bb" }).texts();
		expect(texts).toContain("49.6 BB");
		expect(texts).toContain("97 BB");
		expect(texts).not.toContain("49,600");
	});

	it("draws cash in the hand's currency", () => {
		const cash = buildTimeline(headsUpCash);
		const texts = draw(sceneAt(cash, cash.frames[1].settled)).texts();
		expect(texts).toEqual(
			expect.arrayContaining(["$242.50", "$198.00", "$3.00"]),
		);
	});

	it("hides every player name when anonymized", () => {
		const texts = draw(shoveScene, { anonymize: true }).texts();
		for (const seat of sidePotShowdown.seats)
			expect(texts).not.toContain(seat.name);
		expect(texts).toEqual(
			expect.arrayContaining(["Hero", "Player 1", "Player 3", "Player 6"]),
		);
	});

	it("uses the colours of the theme it is given", () => {
		const dark = draw().fills();
		const light = draw(shoveScene, { theme: "light" }).fills();
		expect(dark[0]).toBe(themes.dark.bg);
		expect(light[0]).toBe(themes.light.bg);
		expect(dark).toContain(themes.dark.danger);
		expect(light).toContain(themes.light.accent);
		expect(light).not.toContain(themes.dark.plate);
		const custom = { ...themes.dark, felt: "#123456" };
		expect(draw(shoveScene, { theme: custom }).fills()).toContain("#123456");
	});

	it("cuts a name that is too long for its plate", () => {
		const nine = buildTimeline(nineHanded);
		const texts = draw(sceneAt(nine, nine.frames[1].settled)).texts();
		expect(texts).not.toContain("TheMightyQuinnOfKent");
		expect(texts.some((t) => /^TheMighty.*…$/.test(t))).toBe(true);
		expect(texts).toContain("Lucía M.");
	});
});

describe("overlay", () => {
	it("shows the record's note for the current action", () => {
		const texts = draw().texts().join(" ");
		expect(texts).toContain("The turn gives me a set.");
		// A step without a note shows none.
		expect(draw(sceneAt(timeline, 0)).texts().join(" ")).not.toContain("set");
	});

	it("lets the caller replace or hide the note", () => {
		const replaced = draw(shoveScene, { overlay: { note: "Draft note" } });
		expect(replaced.texts()).toContain("Draft note");
		expect(replaced.texts().join(" ")).not.toContain("The turn gives");
		const hidden = draw(shoveScene, { overlay: { note: null } });
		expect(hidden.texts().join(" ")).not.toContain("The turn gives");
	});

	it("wraps a long note to three lines and ends it with an ellipsis", () => {
		const nine = buildTimeline(nineHanded);
		const squeeze = nine.frames.find((f) => f.actions.includes(14));
		const texts = draw(sceneAt(nine, squeeze?.settled ?? 0)).texts();
		const start = texts.findIndex((t) => t.startsWith("Squeezing over"));
		const lines = texts.slice(start, start + 3);
		expect(lines[2].endsWith("…")).toBe(true);
		expect(texts[start + 3]).toBeUndefined();
	});

	it("draws the stats and the equity the caller passes", () => {
		const texts = draw(shoveScene, {
			overlay: {
				stats: [
					{ label: "Pot odds", value: "29%" },
					{ label: "SPR", value: "0.4" },
				],
				equity: { 3: 0.0455, 4: 0.9318, 1: 0.5 },
			},
		}).texts();
		expect(texts).toEqual(
			expect.arrayContaining(["POT ODDS", "29%", "SPR", "0.4", "5%", "93%"]),
		);
		// Seat 1 has folded, so its equity is not shown.
		expect(texts).not.toContain("50%");
	});

	it("keeps the table where it is whether or not this step has a note", () => {
		const fills = (t: number) =>
			draw(sceneAt(timeline, t)).log.filter((l) => l.startsWith("arcTo"));
		// The felt and rail are drawn first, from the same layout on every step.
		expect(fills(0).slice(0, 8)).toEqual(
			fills(shove?.settled ?? 0).slice(0, 8),
		);
	});
});
