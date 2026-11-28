import { readFileSync } from "node:fs";
import {
	type HandRecord,
	migrate,
	parseGGPoker,
	parsePokerStars,
	replay,
	validate,
} from "@hand-replayer/engine";
import { convexTest } from "convex-test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../convex/_generated/api";
import {
	BUSY,
	FULL,
	MAX_ACTIONS,
	MAX_RECORD_BYTES,
	MAX_SAVES_PER_HOUR,
	MAX_TOTAL_BYTES,
	sha256,
} from "../convex/hands";
import schema from "../convex/schema";

// Counts how often the engine reads an untrusted record, to prove where.
vi.mock("@hand-replayer/engine", async (original) => {
	const engine = await original<typeof import("@hand-replayer/engine")>();
	return { ...engine, migrate: vi.fn(engine.migrate) };
});
beforeEach(() => {
	vi.mocked(migrate).mockClear();
});

const modules = {
	"../convex/_generated/api.js": () => import("../convex/_generated/api"),
	"../convex/hands.ts": () => import("../convex/hands"),
};
const setup = () => convexTest(schema, modules);

const read = (path: string) =>
	readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
const parse = (text: string): HandRecord => {
	const { hands, errors } = parsePokerStars(text);
	expect(errors).toEqual([]);
	return hands[0];
};
const mtt = parse(read("docs/research/samples/pokerstars_mtt.txt"));
const cash = parse(read("docs/research/samples/pokerstars_cash.txt"));
// A GGPoker hand run twice: a second board, a showdown and the rake's parts.
const twice = (() => {
	const { hands, errors } = parseGGPoker(
		read("packages/engine/src/ggpoker/fixtures/run_it_twice.txt"),
	);
	expect(errors).toEqual([]);
	return hands[0];
})();

/** The record as version 1 kept it: what version 2 reads from the raw text is gone. */
function asVersion1(
	record: HandRecord,
	rawText: string | null = record.source?.rawText ?? null,
) {
	const { tableName: _t, deductions: _d, ...rest } = record;
	const source = record.source;
	if (!source) throw new Error("The fixture has a source");
	const { headerTime: _h, fingerprint: _f, rawText: _r, ...kept } = source;
	return {
		...rest,
		version: 1,
		schemaVersion: 1,
		source: rawText === null ? kept : { ...kept, rawText },
	};
}
/** The record without the original text, which version 2 makes optional. */
function withoutRawText(record: HandRecord): HandRecord {
	const source = record.source;
	if (!source) throw new Error("The fixture has a source");
	const { rawText: _r, ...kept } = source;
	return { ...record, source: kept };
}

const HOUR = 60 * 60 * 1000;
const bytes = (value: unknown) =>
	new TextEncoder().encode(JSON.stringify(value)).length;
const usage = (t: ReturnType<typeof setup>) =>
	t.run((ctx) => ctx.db.query("usage").unique());
const setUsage = (
	t: ReturnType<typeof setup>,
	fields: { hourStart?: number; savesThisHour?: number; bytes?: number },
) =>
	t.run(async (ctx) => {
		const now = Date.now();
		const doc = await ctx.db.query("usage").unique();
		const next = {
			hourStart: now - (now % HOUR),
			savesThisHour: 0,
			bytes: 0,
			...fields,
		};
		if (doc) await ctx.db.patch(doc._id, next);
		else await ctx.db.insert("usage", next);
	});

/** The error a call threw, as the client sees its data. */
async function failure(call: Promise<unknown>) {
	try {
		await call;
	} catch (error) {
		return (error as { data?: unknown }).data;
	}
	throw new Error("Expected the call to fail");
}

describe("hands", () => {
	it("creates a hand and gets it back by its public id", async () => {
		const t = setup();
		const { publicId, editToken } = await t.action(api.hands.create, {
			record: mtt,
		});
		expect(publicId).toMatch(/^[0-9A-Za-z]{16}$/);
		expect(editToken).toMatch(/^[0-9A-Za-z_-]{43}$/);
		const hand = await t.query(api.hands.get, { publicId });
		expect(hand?.publicId).toBe(publicId);
		expect(hand?.record).toEqual(mtt);
		// Only these fields; never the token's hash.
		expect(Object.keys(hand ?? {}).sort()).toEqual([
			"createdAt",
			"publicId",
			"record",
			"updatedAt",
		]);
		expect(JSON.stringify(hand)).not.toContain(await sha256(editToken));
	});

	it("stores the query fields", async () => {
		const t = setup();
		const { publicId } = await t.action(api.hands.create, { record: mtt });
		const [doc] = await t.run((ctx) => ctx.db.query("hands").collect());
		expect(doc).toMatchObject({
			publicId,
			site: mtt.source?.site,
			game: "NLHE",
			stakes: `${mtt.sb}/${mtt.bb}`,
			bb: mtt.bb,
			tableSize: mtt.tableSize,
			tournamentId: mtt.tournament?.id,
			playedAt: mtt.source?.playedAt,
		});
		expect(doc.tournamentId).toBeTruthy();
		expect(doc.ownerId).toBeUndefined();
		expect(doc.createdAt).toBe(doc.updatedAt);
	});

	it("never stores the plain edit token, only its SHA-256", async () => {
		const t = setup();
		const { editToken } = await t.action(api.hands.create, { record: mtt });
		const docs = await t.run((ctx) => ctx.db.query("hands").collect());
		expect(docs).toHaveLength(1);
		expect(JSON.stringify(docs)).not.toContain(editToken);
		expect(docs[0].editTokenHash).toBe(await sha256(editToken));
	});

	it("gives every hand its own id and token", async () => {
		const t = setup();
		const a = await t.action(api.hands.create, { record: mtt });
		const b = await t.action(api.hands.create, { record: mtt });
		expect(a.publicId).not.toBe(b.publicId);
		expect(a.editToken).not.toBe(b.editToken);
	});

	it("updates with the right token and refuses a wrong one", async () => {
		const t = setup();
		const { publicId, editToken } = await t.action(api.hands.create, {
			record: mtt,
		});
		const other = await t.action(api.hands.create, { record: mtt });

		// Another hand's token, a made-up one, and junk are all refused alike.
		for (const wrong of [other.editToken, "A".repeat(43), "", "x".repeat(5000)])
			expect(
				await failure(
					t.action(api.hands.update, {
						publicId,
						editToken: wrong,
						record: cash,
					}),
				),
			).toMatchObject({ code: "not_found" });
		expect((await t.query(api.hands.get, { publicId }))?.record).toEqual(mtt);

		await t.action(api.hands.update, { publicId, editToken, record: cash });
		const hand = await t.query(api.hands.get, { publicId });
		expect(hand?.record).toEqual(cash);
		const [doc] = await t.run((ctx) =>
			ctx.db
				.query("hands")
				.withIndex("by_publicId", (q) => q.eq("publicId", publicId))
				.collect(),
		);
		// The cash hand has no tournament: the copied field goes with it.
		expect(doc.tournamentId).toBeUndefined();
		expect(doc.stakes).toBe(`${cash.sb}/${cash.bb}`);
	});

	it("removes with the right token and refuses a wrong one", async () => {
		const t = setup();
		const { publicId, editToken } = await t.action(api.hands.create, {
			record: mtt,
		});
		const other = await t.action(api.hands.create, { record: mtt });
		expect(
			await failure(
				t.mutation(api.hands.remove, {
					publicId,
					editToken: other.editToken,
				}),
			),
		).toMatchObject({ code: "not_found" });
		expect(await t.query(api.hands.get, { publicId })).not.toBeNull();

		await t.mutation(api.hands.remove, { publicId, editToken });
		expect(await t.query(api.hands.get, { publicId })).toBeNull();
		// The other hand is untouched.
		expect(
			await t.query(api.hands.get, { publicId: other.publicId }),
		).not.toBeNull();
		// Removing again is the same miss as an unknown id.
		expect(
			await failure(t.mutation(api.hands.remove, { publicId, editToken })),
		).toMatchObject({ code: "not_found" });
	});

	it("says the same for a deleted id, an unknown one and a malformed one", async () => {
		const t = setup();
		const { publicId, editToken } = await t.action(api.hands.create, {
			record: mtt,
		});
		await t.mutation(api.hands.remove, { publicId, editToken });
		for (const id of [publicId, "0123456789abcdef", "../../etc", ""])
			expect(await t.query(api.hands.get, { publicId: id })).toBeNull();
	});

	it("rejects an invalid record, and stores nothing", async () => {
		const t = setup();
		const invalid: unknown[] = [
			null,
			"a hand",
			[],
			{},
			{ ...mtt, bb: -1 },
			{ ...mtt, seats: mtt.seats.slice(0, 1) },
			// Valid in shape, but not a hand that can be played.
			{ ...mtt, actions: mtt.actions.slice(1) },
		];
		for (const record of invalid)
			expect(
				await failure(t.action(api.hands.create, { record })),
			).toMatchObject({ code: "invalid" });
		const { publicId, editToken } = await t.action(api.hands.create, {
			record: mtt,
		});
		expect(
			await failure(
				t.action(api.hands.update, {
					publicId,
					editToken,
					record: { ...mtt, actions: mtt.actions.slice(1) },
				}),
			),
		).toMatchObject({ code: "invalid" });
		expect(await t.run((ctx) => ctx.db.query("hands").collect())).toHaveLength(
			1,
		);
	});

	it("rejects a record over 64 KB, raw text included", async () => {
		const t = setup();
		const source = mtt.source;
		if (!source) throw new Error("The fixture has a source");
		const big = {
			...mtt,
			source: { ...source, rawText: "x".repeat(MAX_RECORD_BYTES) },
		};
		expect(
			await failure(t.action(api.hands.create, { record: big })),
		).toMatchObject({ code: "too_large" });
		// Measured in UTF-8 bytes, not characters.
		const wide = {
			...mtt,
			source: { ...source, rawText: "é".repeat(MAX_RECORD_BYTES / 2) },
		};
		expect(
			await failure(t.action(api.hands.create, { record: wide })),
		).toMatchObject({ code: "too_large" });
		expect(await t.run((ctx) => ctx.db.query("hands").collect())).toHaveLength(
			0,
		);
	});

	it("rejects a record with more actions than a hand could have before replaying it", async () => {
		const t = setup();
		const checks = Array.from({ length: MAX_ACTIONS + 1 }, () => ({
			seat: mtt.seats[0].seat,
			street: "river",
			type: "check",
		}));
		const data = await failure(
			t.action(api.hands.create, { record: { ...mtt, actions: checks } }),
		);
		expect(data).toMatchObject({ code: "invalid" });
		expect((data as { message: string }).message).toContain(
			`${MAX_ACTIONS} actions`,
		);
	});

	it("checks an untrusted record only inside the time-capped mutation", async () => {
		const t = setup();
		await t.action(api.hands.create, { record: mtt });
		// Once, in `insert`; the action itself never runs the engine.
		expect(migrate).toHaveBeenCalledTimes(1);
		vi.mocked(migrate).mockClear();
		await failure(t.action(api.hands.create, { record: { ...mtt, bb: -1 } }));
		expect(migrate).toHaveBeenCalledTimes(1);
	});

	it("keeps only the fields the engine's schema knows", async () => {
		const t = setup();
		for (const record of [mtt, twice]) {
			const source = record.source;
			if (!source) throw new Error("The fixture has a source");
			const junk = {
				...record,
				junk: "x".repeat(1000),
				seats: record.seats.map((s) => ({ ...s, junk: 1 })),
				actions: record.actions.map((a) => ({ ...a, junk: 1 })),
				board: { ...record.board, junk: 1 },
				...(record.secondBoard && {
					secondBoard: { ...record.secondBoard, junk: 1 },
				}),
				...(record.showdown && {
					showdown: record.showdown.map((s) => ({ ...s, junk: 1 })),
				}),
				...(record.deductions && {
					deductions: record.deductions.map((d) => ({ ...d, junk: 1 })),
				}),
				...(record.tournament && {
					tournament: { ...record.tournament, junk: 1 },
				}),
				source: { ...source, junk: 1 },
			};
			const { publicId } = await t.action(api.hands.create, { record: junk });
			const hand = await t.query(api.hands.get, { publicId });
			expect(hand?.record).toEqual(record);
			expect(JSON.stringify(hand)).not.toContain("junk");
		}
		// Every level that can carry junk was given some.
		expect(twice.secondBoard).toBeDefined();
		expect(twice.showdown?.length).toBeGreaterThan(0);
		expect(twice.deductions?.length).toBeGreaterThan(0);
		expect(mtt.tournament).toBeDefined();
	});

	it("saves and serves a GGPoker hand with a second board and the rake's parts", async () => {
		const t = setup();
		const { publicId } = await t.action(api.hands.create, { record: twice });
		expect((await t.query(api.hands.get, { publicId }))?.record).toEqual(twice);
	});

	it("stores a version 1 record as version 2, and serves it so it replays", async () => {
		const t = setup();
		for (const record of [mtt, twice]) {
			const old = asVersion1(record);
			const { publicId } = await t.action(api.hands.create, { record: old });
			const [doc] = await t.run((ctx) =>
				ctx.db
					.query("hands")
					.withIndex("by_publicId", (q) => q.eq("publicId", publicId))
					.collect(),
			);
			// Read back out of the raw text: the same record the importer makes.
			expect(doc.record).toEqual(record);
			expect(doc.bytes).toBe(bytes(record));
			const served = (await t.query(api.hands.get, { publicId }))?.record;
			expect(served).toEqual(record);
			expect(served?.version).toBe(2);
			if (!served) throw new Error("The hand is served");
			expect(validate(served)).toEqual([]);
			expect(replay(served).length).toBeGreaterThan(1);
		}
		expect(twice.tableName).toBeDefined();
		expect(twice.source?.headerTime).toBeDefined();
	});

	it("saves, serves and updates a record without the original text", async () => {
		const t = setup();
		for (const record of [withoutRawText(mtt), withoutRawText(twice)]) {
			const saved = await t.action(api.hands.create, { record });
			const served = (
				await t.query(api.hands.get, { publicId: saved.publicId })
			)?.record;
			expect(served).toEqual(record);
			expect(served?.source && "rawText" in served.source).toBe(false);
			expect(replay(record).length).toBeGreaterThan(1);
			await t.action(api.hands.update, { ...saved, record: cash });
			await t.action(api.hands.update, { ...saved, record });
			expect(
				(await t.query(api.hands.get, { publicId: saved.publicId }))?.record,
			).toEqual(record);
		}
		// A version 1 record without it is still read, with nothing to copy out.
		const { publicId } = await t.action(api.hands.create, {
			record: asVersion1(mtt, null),
		});
		const served = (await t.query(api.hands.get, { publicId }))?.record;
		expect(served?.version).toBe(2);
		expect(served?.tableName).toBeUndefined();
		expect(served?.source?.headerTime).toBeUndefined();
		expect(served?.source?.rawText).toBeUndefined();
	});

	it("measures a version 1 record again as it will be stored", async () => {
		const t = setup();
		// The header's time and the table's name are copied out of the raw
		// text, so a record under the limit as sent can be over it as stored.
		const raw = mtt.source?.rawText ?? "";
		const [first, second, ...rest] = raw.split("\n");
		const pad = "x".repeat(MAX_RECORD_BYTES / 4);
		const grown = [
			`${first}${pad}`,
			second.replace(/^Table '([^']+)'/, `Table '$1${pad}'`),
			...rest,
		].join("\n");
		const old = asVersion1(mtt, grown);
		expect(bytes(old)).toBeLessThanOrEqual(MAX_RECORD_BYTES);
		// As stored it would be over: the pad three times.
		expect(bytes(migrate(old))).toBeGreaterThan(MAX_RECORD_BYTES);
		vi.mocked(migrate).mockClear();
		expect(await failure(t.action(api.hands.create, { record: old }))).toEqual({
			code: "too_large",
			message: `The hand is larger than ${MAX_RECORD_BYTES / 1024} KiB, so it can't be saved.`,
		});
		expect(await t.run((ctx) => ctx.db.query("hands").collect())).toHaveLength(
			0,
		);
		// The same text, one pad shorter, is stored.
		const smaller = asVersion1(
			mtt,
			[`${first}${pad}`, second, ...rest].join("\n"),
		);
		const { publicId } = await t.action(api.hands.create, { record: smaller });
		expect(
			(await t.query(api.hands.get, { publicId }))?.record.source?.headerTime,
		).toContain(pad);
	});

	it("keeps the error message short however many problems the record has", async () => {
		const t = setup();
		const seats = Array.from({ length: 8192 }, () => ({}));
		const data = await failure(
			t.action(api.hands.create, {
				record: { ...mtt, seats, showdown: seats },
			}),
		);
		expect(data).toMatchObject({ code: "invalid" });
		expect((data as { message: string }).message.length).toBeLessThan(600);
	});

	it("cuts each problem in the error message to 80 characters", async () => {
		const t = setup();
		// No message of the engine is that long yet; one that is gets cut.
		vi.mocked(migrate).mockImplementationOnce(() => {
			throw new Error(`a: ${"x".repeat(5000)}; b: short`);
		});
		const data = await failure(t.action(api.hands.create, { record: mtt }));
		expect(data).toEqual({
			code: "invalid",
			message: `The hand is not a valid record: a: ${"x".repeat(76)}…; b: short`,
		});
	});

	it("says the same for every miss, in update and remove alike", async () => {
		const t = setup();
		const mine = await t.action(api.hands.create, { record: mtt });
		const other = await t.action(api.hands.create, { record: mtt });
		const misses = [
			{ publicId: "0123456789abcdef", editToken: mine.editToken },
			{ publicId: "../../etc", editToken: mine.editToken },
			{ publicId: "", editToken: "" },
			{ publicId: mine.publicId, editToken: "not a token" },
			{ publicId: mine.publicId, editToken: "A".repeat(43) },
			{ publicId: mine.publicId, editToken: other.editToken },
		];
		const seen: unknown[] = [];
		for (const miss of misses) {
			seen.push(
				await failure(t.action(api.hands.update, { ...miss, record: cash })),
			);
			seen.push(await failure(t.mutation(api.hands.remove, miss)));
		}
		expect(seen[0]).toMatchObject({ code: "not_found" });
		for (const data of seen) expect(data).toEqual(seen[0]);
	});

	describe("the guard", () => {
		it("counts the bytes stored, and gives them back on remove", async () => {
			const t = setup();
			const a = await t.action(api.hands.create, { record: mtt });
			const b = await t.action(api.hands.create, { record: cash });
			expect(await usage(t)).toMatchObject({
				savesThisHour: 2,
				bytes: bytes(mtt) + bytes(cash),
			});
			await t.mutation(api.hands.remove, a);
			expect((await usage(t))?.bytes).toBe(bytes(cash));
			await t.mutation(api.hands.remove, b);
			expect((await usage(t))?.bytes).toBe(0);
			// A failed remove gives nothing back.
			await failure(t.mutation(api.hands.remove, b));
			expect((await usage(t))?.bytes).toBe(0);
		});

		it("accounts for a change of size in update", async () => {
			const t = setup();
			const saved = await t.action(api.hands.create, { record: mtt });
			await t.action(api.hands.update, { ...saved, record: cash });
			expect(await usage(t)).toMatchObject({
				savesThisHour: 2,
				bytes: bytes(cash),
			});
			await t.action(api.hands.update, { ...saved, record: mtt });
			expect((await usage(t))?.bytes).toBe(bytes(mtt));
		});

		it(`refuses a save past ${MAX_SAVES_PER_HOUR} an hour, and keeps links working`, async () => {
			const t = setup();
			const saved = await t.action(api.hands.create, { record: mtt });
			await setUsage(t, {
				savesThisHour: MAX_SAVES_PER_HOUR,
				bytes: bytes(mtt),
			});
			const data = await failure(t.action(api.hands.create, { record: cash }));
			expect(data).toEqual(BUSY);
			expect(BUSY.message).toContain("within the hour");
			expect(
				await failure(t.action(api.hands.update, { ...saved, record: cash })),
			).toEqual(data);
			expect(
				await t.run((ctx) => ctx.db.query("hands").collect()),
			).toHaveLength(1);
			expect(
				(await t.query(api.hands.get, { publicId: saved.publicId }))?.record,
			).toEqual(mtt);
			// Deleting still works, and gives the bytes back.
			await t.mutation(api.hands.remove, saved);
			expect((await usage(t))?.bytes).toBe(0);
		});

		it("starts counting again in a new hour", async () => {
			const t = setup();
			const now = Date.now();
			await setUsage(t, {
				hourStart: now - (now % HOUR) - HOUR,
				savesThisHour: MAX_SAVES_PER_HOUR,
			});
			await t.action(api.hands.create, { record: mtt });
			expect((await usage(t))?.savesThisHour).toBe(1);
		});

		it("counts an invalid record against the hour, and stores nothing", async () => {
			const t = setup();
			await failure(t.action(api.hands.create, { record: { ...mtt, bb: -1 } }));
			await failure(t.action(api.hands.create, { record: "x".repeat(70_000) }));
			expect(await usage(t)).toMatchObject({ savesThisHour: 2, bytes: 0 });
			expect(
				await t.run((ctx) => ctx.db.query("hands").collect()),
			).toHaveLength(0);
		});

		it(`refuses a save that would take the total past ${MAX_TOTAL_BYTES / 1024 / 1024} MiB`, async () => {
			const t = setup();
			await setUsage(t, { bytes: MAX_TOTAL_BYTES - bytes(mtt) + 1 });
			expect(
				await failure(t.action(api.hands.create, { record: mtt })),
			).toEqual(FULL);
			// Waiting doesn't help, so the message doesn't say to try again.
			expect(FULL.message).not.toMatch(/try again/i);
			expect(
				await t.run((ctx) => ctx.db.query("hands").collect()),
			).toHaveLength(0);
			// The refused save still counts against the hour.
			expect(await usage(t)).toMatchObject({
				savesThisHour: 1,
				bytes: MAX_TOTAL_BYTES - bytes(mtt) + 1,
			});
			// Exactly at the ceiling is allowed.
			await setUsage(t, { bytes: MAX_TOTAL_BYTES - bytes(mtt) });
			const saved = await t.action(api.hands.create, { record: mtt });
			expect((await usage(t))?.bytes).toBe(MAX_TOTAL_BYTES);
			// An update that grows the hand is refused at the ceiling too.
			expect(
				await failure(
					t.action(api.hands.update, {
						...saved,
						record: {
							...mtt,
							source: { ...mtt.source, rawText: `${mtt.source?.rawText} ` },
						},
					}),
				),
			).toEqual(FULL);
			// One that shrinks it is not.
			await t.action(api.hands.update, { ...saved, record: cash });
			expect((await usage(t))?.bytes).toBe(
				MAX_TOTAL_BYTES - bytes(mtt) + bytes(cash),
			);
		});

		it("keeps the ceilings at their defaults", () => {
			expect(MAX_RECORD_BYTES).toBe(64 * 1024);
			expect(MAX_SAVES_PER_HOUR).toBe(300);
			// 200 MiB, by the owner's decision on issue #51.
			expect(MAX_TOTAL_BYTES).toBe(209_715_200);
		});
	});
});
