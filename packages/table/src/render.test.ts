import { formatRatio } from "@hand-replayer/engine";
import { describe, expect, it } from "vitest";
import type { Ctx } from "./draw";
import {
	finalTable,
	fixtures,
	foldShows,
	foldShowsLate,
	francs,
	headsUpCash,
	nineHanded,
	runTwice,
	runTwicePreflop,
	sidePotShowdown,
	winnerNotRecorded,
} from "./fixtures";
import { layoutTable, TYPE } from "./layout";
import {
	equityInSight,
	layoutFor,
	layoutInput,
	type RenderOptions,
	render,
} from "./render";
import { themes } from "./theme";
import { buildTimeline, READING, readingTime, sceneAt } from "./timeline";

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

	it("resets the drawing settings a caller may have left on the context", () => {
		const { log } = draw();
		const firstMark = log.findIndex((line) => line.startsWith("fillRect("));
		const setup = log.slice(0, firstMark);
		expect(setup[0]).toBe("save()");
		for (const setting of [
			"globalAlpha=1",
			'globalCompositeOperation="source-over"',
			'filter="none"',
			'shadowColor="transparent"',
			"shadowBlur=0",
			"shadowOffsetX=0",
			"shadowOffsetY=0",
			'lineCap="butt"',
			'lineJoin="round"',
			"miterLimit=10",
			"setLineDash([])",
			"lineDashOffset=0",
			'direction="ltr"',
			'fontKerning="auto"',
			'fontStretch="normal"',
			'fontVariantCaps="normal"',
			'textRendering="auto"',
			'wordSpacing="0px"',
		])
			expect(setup).toContain(setting);
		expect(log.at(-1)).toBe("restore()");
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

describe("the shown cards of a player who has folded", () => {
	const theme = themes.dark;
	const drawn = (scene: ReturnType<typeof sceneAt>) =>
		draw(scene, { theme: "dark" });
	/** The scene with its muted cards drawn as any face-up card. */
	const unmuted = (scene: ReturnType<typeof sceneAt>) => ({
		...scene,
		seats: scene.seats.map((seat) => ({
			...seat,
			cards: seat.cards.map(({ muted: _, ...card }) => card),
		})),
	});

	it.each([
		["shown on the fold", foldShows],
		["shown after the betting", foldShowsLate],
	])("are drawn over in the fold tag's colours: %s", (_, record) => {
		const hand = buildTimeline(record);
		const scene = sceneAt(hand, hand.duration);
		const seat = scene.seats.find((s) => s.seat === 2);
		expect(seat?.cards.map((c) => [c.card, c.face, c.muted])).toEqual([
			["As", 1, 1],
			["Ks", 1, 1],
		]);
		const muted = drawn(scene);
		const plain = drawn(unmuted(scene));
		// Everything the unmuted drawing has is there, in the same order.
		let at = 0;
		for (const line of muted.log) if (line === plain.log[at]) at++;
		expect(at).toBe(plain.log.length);
		// What is added: each card's face again, on the tag surface, with the
		// rank and the suit in the muted ink.
		const count = (list: string[], value: string) =>
			list.filter((v) => v === value).length;
		for (const rank of ["A", "K"])
			expect(count(muted.texts(), rank) - count(plain.texts(), rank)).toBe(1);
		expect(
			count(muted.fills(), theme.tag) - count(plain.fills(), theme.tag),
		).toBe(2);
		// The rank's ink and the suit's fill, for each of the two cards.
		expect(
			count(muted.fills(), theme.muted) - count(plain.fills(), theme.muted),
		).toBe(4);
		expect(muted.log.length - plain.log.length).toBeGreaterThan(0);
		// The seat keeps a fold tag on the last step, where a fold's own tag
		// has long been cleared.
		expect(seat?.tag).toEqual({ label: "Fold", tone: "muted", fresh: false });
		expect(count(muted.texts(), "FOLD")).toBe(1);
	});

	// Some 800 drawings, like the flips below: its own limit for a slow runner.
	it("leaves every other drawing as it was: no scene without them has a muted card", {
		timeout: 60_000,
	}, () => {
		for (const { record } of fixtures)
			for (const showCards of ["shown", "known"] as const) {
				const hand = buildTimeline(record, { showCards });
				for (const frame of hand.frames) {
					const scene = sceneAt(hand, frame.settled);
					const kept = scene.seats.some((s) => s.cards.some((c) => c.muted));
					// Only a folded seat's cards are muted, and never with every
					// known hand shown, where a folded hand has left.
					expect(
						scene.seats.every(
							(s) => s.folded || s.cards.every((c) => c.muted === undefined),
						),
					).toBe(true);
					if (showCards === "known") expect(kept).toBe(false);
					if (!kept)
						expect(drawn(scene).log).toEqual(drawn(unmuted(scene)).log);
				}
			}
	});
});

describe("a hole card turning over", () => {
	// Some 800 drawings: well under a second on a developer's Mac, but CI's
	// runner is several times slower, so it has its own limit.
	it("is drawn at every moment of the flip, however narrow it is", {
		timeout: 60_000,
	}, () => {
		// The hands are turned over at the showdown, when only the hero's are
		// face up before it. Edge-on, a card is narrower than its own border.
		const corner = (line: string) =>
			Number(/^arcTo\(.*,(-?[\d.e+-]+)\)$/.exec(line)?.[1]);
		let flips = 0;
		for (const { record } of fixtures) {
			const hand = buildTimeline(record);
			for (const frame of hand.frames) {
				if (!frame.tweens.some((tw) => tw.type === "flip")) continue;
				flips++;
				// Every 5 ms, which lands on the middle of the flip, where the
				// card is edge-on, and on the frames either side of it.
				for (let t = frame.start; t <= frame.settled; t += 5) {
					const { log } = draw(sceneAt(hand, t));
					// A canvas throws on a corner radius below zero.
					const radii = log.filter((l) => l.startsWith("arcTo")).map(corner);
					expect(radii.length).toBeGreaterThan(0);
					expect(Math.min(...radii)).toBeGreaterThanOrEqual(0);
				}
			}
		}
		expect(flips).toBeGreaterThanOrEqual(5);
	});
});

describe("action tags", () => {
	const u = layoutFor(shoveScene, video).u;
	const danger = themes.dark.danger;
	const tags = (scene = shoveScene) => {
		const { log } = draw(scene);
		return {
			/** Tags filled with the danger colour. */
			solid: log.filter((line) => line === `fillStyle="${danger}"`).length,
			/** Tags outlined in it; the chip's marks are the same red, but thinner. */
			outlined: log.filter(
				(line, i) =>
					line === `strokeStyle="${danger}"` &&
					log[i + 1] === `lineWidth=${0.3 * u}`,
			).length,
		};
	};

	it("fills only the all-in of the current step, and outlines an earlier one", () => {
		// NightOwl88 has just shoved; Okonkwo went all in two actions before.
		expect(
			shoveScene.seats.flatMap((s) =>
				s.tag?.tone === "danger" ? [[s.name, s.tag.fresh]] : [],
			),
		).toEqual([
			["NightOwl88", true],
			["Okonkwo", false],
		]);
		expect(tags()).toEqual({ solid: 1, outlined: 1 });
	});

	it("leaves no all-in filled once someone else has acted", () => {
		const call = timeline.frames.find((f) => f.actions.includes(16));
		const scene = sceneAt(timeline, call?.settled ?? 0);
		// Ines_R called with chips behind; the other two are all in.
		expect(tags(scene)).toEqual({ solid: 0, outlined: 2 });
		// The call is the one loud tag now.
		expect(draw(scene).fills()).toContain(themes.dark.accent);
	});
});

describe("a hand whose winner the record does not give", () => {
	const hand = buildTimeline(winnerNotRecorded);

	it("says so in the pot tag on the last step, and only there", () => {
		const notice = "WINNER NOT RECORDED";
		const last = draw(sceneAt(hand, hand.duration)).texts();
		expect(last).toContain(notice);
		expect(last).toContain("$3,706.00");
		expect(last.some((t) => t.startsWith("WINS"))).toBe(false);
		const before = hand.frames.at(-2)?.settled ?? 0;
		expect(draw(sceneAt(hand, before)).texts()).not.toContain(notice);
		expect(draw(sceneAt(timeline, timeline.duration)).texts()).not.toContain(
			notice,
		);
	});
});

describe("room for amounts", () => {
	const options = (units: "chips" | "bb"): RenderOptions => ({
		...video,
		units,
	});
	/**
	 * The layout with the room every hand gets, whatever its amounts: with
	 * the room for its own to-act callout, which every hand keeps.
	 */
	const plain = (hand: ReturnType<typeof buildTimeline>, callout = true) =>
		layoutTable({
			width: 1920,
			height: 1080,
			seats: hand.record.seats.length,
			note: sceneAt(hand, 0).hasNotes,
			...(callout && {
				callout: layoutInput(sceneAt(hand, 0), video).callout,
			}),
		});

	it("lays a hand out once: every step gets the same layout", () => {
		for (const { record } of fixtures) {
			const hand = buildTimeline(record);
			const first = layoutFor(sceneAt(hand, 0), video);
			for (const frame of hand.frames) {
				expect(layoutFor(sceneAt(hand, frame.settled), video)).toEqual(first);
				expect(
					layoutFor(sceneAt(hand, (frame.start + frame.settled) / 2), video),
				).toEqual(first);
			}
		}
	});

	it("keeps the usual room for amounts of up to six characters", () => {
		for (const record of [sidePotShowdown, nineHanded, headsUpCash]) {
			const hand = buildTimeline(record);
			expect(layoutFor(sceneAt(hand, 0), video)).toEqual(plain(hand));
		}
	});

	it("moves a seven-figure bet clear of its plate, the board and the pot tag", () => {
		const hand = buildTimeline(finalTable);
		expect(hand.amounts.bets).toContain(6295000);
		expect(hand.amounts.pots).toContainEqual([4685000, 12590000]);
		const layout = layoutFor(sceneAt(hand, 0), video);
		expect(layout.fits).toBe(true);
		// "6,295,000" at 2.3u is 9.1u wide in the table's font: with the chip
		// and the padding the marker is 14.3u. Its room is the 15.375u it had
		// when it was drawn larger (the usual 12u and 2.5u for each of the 1.35
		// em the amount is wider than six characters), not the 15.1u the drawn
		// size would give.
		const marker = 14.3 * layout.u;
		expect(layout.seats[2].betRoom.w / layout.u).toBeCloseTo(15.375, 6);
		// The button sits to the hero's left, level with the board.
		const side = layout.seats[2];
		expect(side.bet.x - marker / 2).toBeGreaterThan(
			side.plate.x + side.plate.w,
		);
		expect(side.bet.x + marker / 2).toBeLessThan(layout.board[0].x);
		// With only the usual room, the same marker reached into the room kept
		// for the board (in a layout without the callout's room, as before
		// issue #161).
		const usual = plain(hand, false);
		expect(usual.seats[2].bet.x + (14.3 * usual.u) / 2).toBeGreaterThan(
			usual.rooms.board.x,
		);
	});

	it("lays a hand with wide amounts out as it was before the parts were made smaller", () => {
		// The unit and where every seat and its bet stand, in px, as `main`
		// had them before issue #107 (taken from `layoutFor` at ac919d9, whose
		// parts were drawn at the sizes that are now the rooms'). A wide bet or
		// pot takes the room it took then, so drawing a part at another size
		// moves none of these. Each seat: its middle, then its bet's, to a
		// hundredth of a pixel.
		const pinned: [
			record: typeof finalTable,
			options: RenderOptions,
			u: number,
			seats: number[][],
		][] = [
			// The seven-figure final table on the desktop page.
			[
				finalTable,
				{ width: 1040, height: 648 },
				8.726214723636202,
				[
					[520, 570.337, 520, 482.202],
					[243.188, 547.538, 283.995, 459.404],
					[100.351, 324, 263.423, 324],
					[243.188, 100.462, 283.995, 188.596],
					[520, 77.663, 520, 165.798],
					[796.812, 100.462, 756.005, 188.596],
					[939.649, 324, 776.577, 324],
					[796.812, 547.538, 756.005, 459.404],
				],
			],
			// The same hand in big blinds, on the page at 768px.
			[
				finalTable,
				{ width: 768, height: 553, units: "bb" },
				6.592694598461806,
				[
					[384, 494.325, 384, 427.739],
					[174.635, 458.943, 218.069, 392.356],
					[75.816, 276.5, 194.484, 276.5],
					[174.635, 94.057, 218.069, 160.644],
					[384, 58.675, 384, 125.261],
					[593.365, 94.057, 549.931, 160.644],
					[692.184, 276.5, 573.516, 276.5],
					[593.365, 458.943, 549.931, 392.356],
				],
			],
			// Nine seats in big blinds on a phone: `12.5 BB` is wider than six
			// characters' room.
			[
				nineHanded,
				{ width: 360, height: 479, units: "bb" },
				4.274963778751069,
				[
					[180, 381.103, 180, 337.926],
					[82.892, 337.95, 130.709, 294.773],
					[49.96, 264.69, 126.909, 256.154],
					[55.651, 128.192, 132.601, 153.374],
					[126.867, 49.321, 146.055, 92.498],
					[233.133, 49.321, 213.945, 92.498],
					[304.349, 128.192, 227.399, 153.374],
					[310.04, 264.69, 233.091, 256.154],
					[277.108, 337.95, 229.291, 294.773],
				],
			],
			// A whole board run twice, in a 16:9 video with its stats strip.
			[
				runTwicePreflop,
				{
					...video,
					overlay: { stats: [{ label: "SPR", value: "1" }] },
				},
				13.989637305699482,
				[
					[960, 955.492, 960, 814.197],
					[510.799, 954.908, 518.742, 813.612],
					[177.761, 695.36, 425.203, 618.023],
					[303.719, 292.355, 413.836, 433.65],
					[735.394, 214.041, 735.394, 355.337],
					[1184.606, 214.041, 1184.606, 355.337],
					[1616.281, 292.355, 1506.164, 433.65],
					[1742.239, 695.36, 1494.797, 618.023],
					[1409.201, 954.908, 1401.258, 813.612],
				],
			],
		];
		for (const [record, opts, u, seats] of pinned) {
			const hand = buildTimeline(record);
			const scene = sceneAt(hand, 0);
			// Without the room for the to-act callout, which every hand keeps
			// since issue #161 and which these pins came before: they pin the
			// room for wide amounts.
			const { callout, ...input } = layoutInput(scene, opts);
			expect(callout).toBeDefined();
			const layout = layoutTable(input);
			// Each of these hands has an amount wider than the usual room.
			expect(layout).not.toEqual(
				layoutTable({
					width: opts.width,
					height: opts.height,
					seats: record.seats.length,
					statRows: opts.overlay?.stats ? 1 : 0,
					note: scene.hasNotes,
					...(scene.runs && { runs: { shared: scene.runs.shared } }),
				}),
			);
			expect(layout.fits).toBe(true);
			expect(layout.u).toBeCloseTo(u, 9);
			expect(
				layout.seats.map((seat) => [
					seat.room.x + seat.room.w / 2,
					seat.room.y + seat.room.h / 2,
					seat.bet.x,
					seat.bet.y,
				]),
			).toEqual(seats.map((seat) => seat.map((n) => expect.closeTo(n, 2))));
		}
	});

	it("measures the amounts in the units they are drawn in", () => {
		const hand = buildTimeline(finalTable);
		const scene = sceneAt(hand, 0);
		// In big blinds the same bets are short ("78.69 BB"), but two pots of
		// five characters and "BB" need more than the usual pot tag.
		const bb = layoutFor(scene, options("bb"));
		const chips = layoutFor(scene, options("chips"));
		expect(bb).not.toEqual(chips);
		expect(bb.fits).toBe(true);
		expect(bb.u).toBeGreaterThanOrEqual(chips.u);
	});

	it("never squeezes the side pots into a fixed width", () => {
		const hand = buildTimeline(finalTable);
		const call = hand.frames.find((f) => f.actions.includes(17));
		const { log } = draw(sceneAt(hand, call?.settled ?? 0));
		const line = log.find((l) => l.startsWith('fillText("MAIN'));
		// Text, x and y, and no maximum width to condense it into.
		expect(line).toMatch(
			/^fillText\("MAIN 4,685,000 {2}· {2}SIDE 12,590,000",[\d.]+,[\d.]+,\)$/,
		);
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

	describe("a note too long for its bubble", () => {
		const nine = buildTimeline(nineHanded);
		const squeeze = nine.frames.find((f) => f.actions.includes(14));
		if (!squeeze) throw new Error("no squeeze");
		// The squeeze's note takes two pages; twice over, it takes more.
		const note = `${squeeze.note} Then again: ${squeeze.note}`;
		/** The note's lines drawn `read` of the way through its step's hold. */
		const linesAt = (read: number) => {
			const t = squeeze.settled + read * (squeeze.end - squeeze.settled);
			const scene = { ...sceneAt(nine, t), note };
			expect(scene.noteRead).toBeCloseTo(read, 9);
			// The note is drawn last, on the lines after the table's own text.
			const all = draw(scene).texts();
			const table = draw({ ...scene, note: null }).texts();
			return all.slice(table.length);
		};
		// Every page in order, read off the drawing as the hold goes by.
		const pages: string[][] = [];
		for (let k = 0; k <= 200; k++) {
			const lines = linesAt(Math.min(k / 200, 1 - 1e-9));
			if (JSON.stringify(lines) !== JSON.stringify(pages.at(-1)))
				pages.push(lines);
		}

		it("draws its second page, carrying on from the first", () => {
			expect(pages.length).toBe(3);
			expect(pages[0][0].startsWith("Squeezing over")).toBe(true);
			expect(pages[0].at(-1)?.endsWith("…")).toBe(true);
			expect(linesAt(0)).toEqual(pages[0]);
			const second = pages[1];
			expect(second[0].startsWith("…")).toBe(true);
			expect(second.at(-1)?.endsWith("…")).toBe(true);
			// It starts on the word after the last one page one shows.
			const words = note.split(" ");
			const before = pages[0].join(" ").replace(/…$/, "").split(" ").length;
			expect(second[0].slice(1).split(" ")[0]).toBe(words[before]);
		});

		it("draws its last page at the end of the hold, ending with the note", () => {
			const lastPage = linesAt(1 - 1e-9);
			expect(lastPage).toEqual(pages.at(-1));
			expect(lastPage[0].startsWith("…")).toBe(true);
			expect(lastPage.at(-1)?.endsWith("before they see a flop.")).toBe(true);
			// As the next step's move begins, it is still the page on screen.
			const next = nine.frames[squeeze.step + 1];
			const turning = { ...sceneAt(nine, next.start), note };
			expect(draw(turning).texts()).toEqual(expect.arrayContaining(lastPage));
		});

		it("shows a last page of one word for a second of the reading time", () => {
			/** The lines of `text` drawn `read` of the way through the hold. */
			const at = (text: string, read: number) => {
				const scene = { ...sceneAt(nine, squeeze.end - 1), note: text };
				const all = draw({ ...scene, noteRead: read }).texts();
				return all.slice(draw({ ...scene, note: null }).texts().length);
			};
			// The note, then a word at a time until the last is a page of its own.
			let long = note;
			while (JSON.stringify(at(long, 1 - 1e-9)) !== '["…too."]') {
				long += " too.";
				expect(long.length).toBeLessThan(note.length + 200);
			}
			// Its share of the text would be under 2% of the time; it gets
			// `READING.page` of the note's reading time.
			const least = READING.page / readingTime(long);
			expect(least).toBeGreaterThan(0.05);
			expect(at(long, 1 - least + 1e-6)).toEqual(["…too."]);
			expect(at(long, 1 - least - 1e-6)).not.toEqual(["…too."]);
		});

		it("shows every word of the note once, whole, across its pages", () => {
			const shown = pages
				.map((lines) => lines.join(" ").replace(/^…|…$/g, ""))
				.join(" ");
			expect(shown).toBe(note);
		});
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
			plates: { equity: "decimal", stack: TYPE.amount },
		}).texts();
		expect(texts).toEqual(
			expect.arrayContaining([
				"POT ODDS",
				"29%",
				"SPR",
				"0.4",
				// To one decimal, as the page's table of players writes it.
				formatRatio(4.55, "percent"),
				"93.2%",
			]),
		);
		expect(formatRatio(4.55, "percent")).toMatch(/^4\.[56]%$/);
		// Seat 1 has folded, so its equity is not shown.
		expect(texts).not.toContain("50%");
	});

	it("writes equity in whole percents unless the caller asks for the decimal", () => {
		const overlay = { equity: { 3: 0.0455, 4: 0.9318 } };
		for (const plates of [
			undefined,
			{ equity: "whole", stack: TYPE.amount } as const,
			{ equity: "tab", stack: TYPE.amount } as const,
		]) {
			const texts = draw(shoveScene, { overlay, plates }).texts();
			expect(texts).toEqual(expect.arrayContaining(["5%", "93%"]));
			expect(texts.some((text) => /\.\d%$/.test(text))).toBe(false);
		}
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

describe("equity in sight (#117, reviews R1 and R2)", () => {
	type Scene = ReturnType<typeof sceneAt>;

	it("is none from the start of the showdown in francs until seat 4's hand is face up", () => {
		const timeline = buildTimeline(francs);
		const showdown = timeline.frames.find((f) => f.kind === "showdown");
		if (!showdown) throw new Error("No showdown");
		const equity = { 4: 0.05, 5: 0.95 };
		const at = (q: number) =>
			sceneAt(
				timeline,
				showdown.start + q * (showdown.settled - showdown.start),
			);
		const faces = (scene: Scene, seat: number) =>
			scene.seats.find((s) => s.seat === seat)?.cards.map((c) => c.face);
		expect(faces(at(0), 4)).toEqual([0, 0]);
		expect(faces(at(0), 5)).toEqual([1, 1]);
		for (const q of [0, 0.3, 0.6, 0.8, 0.99])
			expect(equityInSight(timeline, at(q), equity), `at ${q}`).toBeUndefined();
		expect(equityInSight(timeline, at(1), equity)).toBe(equity);
		expect(
			equityInSight(timeline, sceneAt(timeline, showdown.end - 1), equity),
		).toBe(equity);
		// Drawn: neither plate has a number while the hand turns, both after.
		const percents = (scene: Scene) =>
			draw(scene, {
				overlay: { equity: equityInSight(timeline, scene, equity) },
			})
				.texts()
				.filter((t) => t === "5%" || t === "95%");
		expect(percents(at(0.5))).toEqual([]);
		expect(percents(at(1)).sort()).toEqual(["5%", "95%"]);
	});

	it("is none while the shown cards of a fold still turn over", () => {
		const timeline = buildTimeline(foldShows);
		const fold = timeline.frames.find((f) =>
			f.tweens.some((tw) => tw.type === "flip" && tw.seat === 2),
		);
		if (!fold) throw new Error("No fold that shows");
		// Seat 2 has folded, so it has no equity; the hero's moves when the
		// cards it shows count as dead, so it waits for them.
		const equity = { 1: 0.8 };
		const between = sceneAt(timeline, (fold.start + fold.settled) / 2);
		const kept = between.seats.find((s) => s.seat === 2)?.cards ?? [];
		expect(kept.length).toBe(2);
		expect(kept.every((c) => c.muted !== undefined && c.face < 1)).toBe(true);
		expect(equityInSight(timeline, between, equity)).toBeUndefined();
		// As the fold starts the scene still draws the seat as it was, in with
		// its cards face down and nothing muted: the step turns them, so the
		// hero's number waits all the same (review R2).
		const start = sceneAt(timeline, fold.start);
		expect(start.step).toBe(fold.step);
		const seat2 = start.seats.find((s) => s.seat === 2);
		expect(seat2?.folded).toBe(false);
		expect(seat2?.cards.map((c) => [c.face, c.muted])).toEqual([
			[0, undefined],
			[0, undefined],
		]);
		expect(equityInSight(timeline, start, equity)).toBeUndefined();
		expect(
			equityInSight(timeline, sceneAt(timeline, fold.settled), equity),
		).toBe(equity);
	});

	it("keeps every number on the showdown and the award after a hand seen face up is mucked (review R2)", () => {
		// With "Show all cards" seat 3's hand is face up from the deal. It
		// doesn't fold, so the equity is still the hero's against it, and it
		// is mucked at the showdown: from then on its seat has no cards.
		for (const record of [foldShows, foldShowsLate]) {
			const timeline = buildTimeline(record, { showCards: "known" });
			const equity = { 1: 1, 3: 0 };
			const showdown = timeline.frames.find((f) => f.kind === "showdown");
			const award = timeline.frames.find((f) => f.kind === "award");
			if (!showdown || !award) throw new Error("No showdown or award");
			expect(
				showdown.tweens.some((tw) => tw.type === "muck" && tw.seat === 3),
			).toBe(true);
			for (const frame of [showdown, award])
				for (const t of [frame.settled, (frame.settled + frame.end) / 2]) {
					const scene = sceneAt(timeline, t);
					const seat3 = scene.seats.find((s) => s.seat === 3);
					expect(seat3?.folded).toBe(false);
					expect(seat3?.cards).toEqual([]);
					expect(
						equityInSight(timeline, scene, equity),
						`step ${frame.step}`,
					).toBe(equity);
					expect(
						draw(scene, {
							overlay: { equity: equityInSight(timeline, scene, equity) },
						}).texts(),
					).toContain("100%");
				}
			// While the cards leave they are still face up, and so is the number.
			const leaving = sceneAt(
				timeline,
				(showdown.start + showdown.settled) / 2,
			);
			expect(leaving.seats.find((s) => s.seat === 3)?.cards.length).toBe(2);
			expect(equityInSight(timeline, leaving, equity)).toBe(equity);
		}
	});

	it("leaves a step's equity on every settled step, in every fixture and both views", () => {
		for (const { id, record } of fixtures)
			for (const showCards of ["shown", "known"] as const) {
				const timeline = buildTimeline(record, { showCards });
				for (const frame of timeline.frames) {
					// The seats the page and the video work equity out for (the
					// web app's `spotAt`): every hand the record knows that has
					// been face up in this view and is still in, at least two.
					// Read off the engine's state, not the scene, so a hand that
					// has left the table is asked about too.
					const state = timeline.states[frame.state];
					const seats = state.players
						.filter((p) => !p.folded && timeline.known[p.seat])
						.map((p) => p.seat)
						.filter((seat) => {
							const from = timeline.faceUpFrom[seat];
							return from !== null && from <= frame.step;
						});
					if (seats.length < 2) continue;
					const equity = Object.fromEntries(seats.map((s) => [s, 0.5]));
					for (const t of [frame.settled, (frame.settled + frame.end) / 2]) {
						const scene = sceneAt(timeline, t);
						expect(
							equityInSight(timeline, scene, equity),
							`${id}, ${showCards}, step ${frame.step}`,
						).toBe(equity);
					}
				}
			}
	});

	it("is none while the hands are dealt, with every known hand shown", () => {
		// Seats 4 and 5 are known, so with "Show all cards" both are face up
		// from the deal, and the deal's own step has their equity.
		const timeline = buildTimeline(francs, { showCards: "known" });
		const deal = timeline.frames[0];
		expect(deal.kind).toBe("deal");
		expect([timeline.faceUpFrom[4], timeline.faceUpFrom[5]]).toEqual([0, 0]);
		const equity = { 4: 0.2, 5: 0.8 };
		const cards = (scene: Scene) =>
			scene.seats
				.filter((s) => s.seat === 4 || s.seat === 5)
				.map((s) => s.cards.length);
		const start = sceneAt(timeline, deal.start);
		expect(cards(start)).toEqual([0, 0]);
		expect(equityInSight(timeline, start, equity)).toBeUndefined();
		expect(
			equityInSight(timeline, sceneAt(timeline, deal.settled), equity),
		).toBe(equity);
	});

	it("passes nothing on when there is no equity", () => {
		const scene = sceneAt(buildTimeline(francs), 0);
		expect(
			equityInSight(buildTimeline(francs), scene, undefined),
		).toBeUndefined();
	});
});

describe("a hand run twice", () => {
	const hand = buildTimeline(runTwice, { showCards: "known" });
	const stepOf = (kind: string, run?: 1 | 2) => {
		const frame = hand.frames.find((f) => f.kind === kind && f.run === run);
		if (!frame) throw new Error(`No ${kind} step`);
		return frame;
	};
	const count = (texts: string[], text: string) =>
		texts.filter((t) => t === text).length;

	it("draws both boards, with the cards they share once", () => {
		const texts = draw(sceneAt(hand, hand.duration)).texts();
		// The board cards that are in nobody's hand: the first run's 8, the
		// second run's jack, and a 5 on the flop and on the second turn.
		expect(count(texts, "8")).toBe(1);
		expect(count(texts, "J")).toBe(1);
		expect(count(texts, "5")).toBe(2);
		// The flop's king once, beside the one in the villain's hand, and its
		// queen once, beside the hero's two.
		expect(count(texts, "K")).toBe(2);
		expect(count(texts, "Q")).toBe(3);
	});

	it("marks each row with its run, and each winner with the run they won", () => {
		const { texts } = draw(sceneAt(hand, hand.duration));
		// One mark at each row and one on each winner's tag; the third "2" is
		// the first run's river.
		expect(count(texts(), "1")).toBe(2);
		expect(count(texts(), "2")).toBe(3);
		expect(texts()).toContain("WINS $198.88");
		expect(texts()).toContain("WINS $198.87");
		// On a tag the mark is the text drawn just before the words.
		const drawn = texts();
		expect(drawn[drawn.indexOf("WINS $198.88") - 1]).toBe("1");
		expect(drawn[drawn.indexOf("WINS $198.87") - 1]).toBe("2");
	});

	it("puts both runs in one mark when a player won on both", () => {
		const all = buildTimeline(runTwicePreflop);
		const texts = draw(sceneAt(all, all.duration)).texts();
		expect(texts).toContain("1+2");
		expect(texts).toContain("WINS $1,023.62");
		expect(texts).toContain("WINS $61.13");
	});

	it("shows one row of five slots and no marks until the hands are turned over", () => {
		// A slot's outline is stroked in the felt's line colour, as is the one
		// line inside the felt's edge.
		const outlines = (t: number) =>
			draw(sceneAt(hand, t)).log.filter(
				(l) => l === `strokeStyle=${JSON.stringify(themes.dark.feltLine)}`,
			).length - 1;
		const call = hand.frames.find((f) => f.actions.includes(12));
		const before = draw(sceneAt(hand, call?.settled ?? 0));
		expect(before.texts()).not.toContain("1");
		expect(before.texts()).not.toContain("2");
		expect(outlines(call?.settled ?? 0)).toBe(2);
		// Once they part, the two empty slots are four, and the marks are there.
		const showdown = stepOf("showdown");
		const after = draw(sceneAt(hand, showdown.settled));
		expect(count(after.texts(), "1")).toBe(1);
		expect(count(after.texts(), "2")).toBe(1);
		expect(outlines(showdown.settled)).toBe(4);
	});

	it("counts the pot down as each run is paid", () => {
		const pot = (kind: string, run?: 1 | 2) => {
			const texts = draw(sceneAt(hand, stepOf(kind, run).settled)).texts();
			return texts[texts.indexOf("POT") + 1];
		};
		expect(pot("showdown")).toBe("$401.00");
		expect(pot("award", 1)).toBe("$198.87");
		expect(draw(sceneAt(hand, hand.duration)).texts()).not.toContain("POT");
	});

	it("keeps room for both rows on every step, so nothing is laid out twice", () => {
		for (const record of [runTwice, runTwicePreflop])
			for (const size of [video, { width: 1080, height: 1920 }]) {
				const timeline = buildTimeline(record);
				const first = layoutFor(sceneAt(timeline, 0), size);
				expect(first.fits).toBe(true);
				expect(first.runs?.board).toHaveLength(5);
				for (const frame of timeline.frames)
					expect(layoutFor(sceneAt(timeline, frame.settled), size)).toEqual(
						first,
					);
			}
	});

	it("draws a hand that was not run twice as if it had no second board", () => {
		// The hand ends on the turn with a fold, so the second board is not a run.
		const kept = buildTimeline({
			...headsUpCash,
			secondBoard: { flop: ["Qh", "8d", "3c"], turn: "9s" },
		});
		const plain = buildTimeline(headsUpCash);
		for (const frame of plain.frames)
			for (const t of [frame.settled, (frame.start + frame.settled) / 2])
				expect(draw(sceneAt(kept, t)).log).toEqual(draw(sceneAt(plain, t)).log);
	});
});
