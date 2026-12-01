import { readFileSync } from "node:fs";
import {
	CASH_CURRENCIES,
	fingerprint,
	type HandRecord,
	migrate,
	parseGGPoker,
	parsePokerStars,
	replay,
	validate,
} from "@hand-replayer/engine";
import { convexTest } from "convex-test";
import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	onTestFinished,
	vi,
} from "vitest";
import { api } from "../convex/_generated/api";
import {
	BAD_EDIT_TOKEN,
	BUSY,
	CHECK_MISCONFIGURED,
	CHECK_UNAVAILABLE,
	FULL,
	MAX_ACTIONS,
	MAX_RECORD_BYTES,
	MAX_SAVES_PER_HOUR,
	MAX_TOTAL_BYTES,
	MAX_TURNSTILE_TOKEN_LENGTH,
	SITEVERIFY_TIMEOUT_MS,
	STALE,
	sha256,
	TOKEN_USED,
	UNVERIFIED,
} from "../convex/hands";
import schema from "../convex/schema";

// Counts how often the engine reads an untrusted record, to prove where.
vi.mock("@hand-replayer/engine", async (original) => {
	const engine = await original<typeof import("@hand-replayer/engine")>();
	return { ...engine, migrate: vi.fn(engine.migrate) };
});
beforeEach(() => {
	vi.mocked(migrate).mockClear();
	// Cloudflare's published test secret that always passes. A stand-in for
	// siteverify answers as Cloudflare does for it (below); the real endpoint
	// is called by the Playwright tests, through the local backend.
	vi.stubEnv("TURNSTILE_SECRET_KEY", PASS_SECRET);
	siteverify.mockImplementation(cloudflare);
	vi.stubGlobal("fetch", siteverify);
});
afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	siteverify.mockReset();
});

/** Cloudflare's published Turnstile test keys (developers.cloudflare.com/turnstile/troubleshooting/testing/). */
const PASS_SECRET = "1x0000000000000000000000000000000AA";
const FAIL_SECRET = "2x0000000000000000000000000000000AA";
const SPENT_SECRET = "3x0000000000000000000000000000000AA";
/** The token the test site keys give. */
const PASS = "XXXX.DUMMY.TOKEN.XXXX";
const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

const answer = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});
/**
 * siteverify as it answers for the three test secrets. Measured on
 * 2026-11-28: the always-pass secret accepts any token, not only the dummy
 * one as the docs say, and an unknown secret gets HTTP 400 with
 * `invalid-input-secret`.
 */
async function cloudflare(url: string | URL | Request, init?: RequestInit) {
	expect(String(url)).toBe(SITEVERIFY);
	const secret = new URLSearchParams(String(init?.body)).get("secret");
	if (secret === PASS_SECRET)
		return answer({
			challenge_ts: "2026-11-28T20:16:01.869Z",
			"error-codes": [],
			hostname: "example.com",
			metadata: { result_with_testing_key: true },
			success: true,
		});
	if (secret === FAIL_SECRET)
		return answer({
			"error-codes": ["invalid-input-response"],
			success: false,
		});
	if (secret === SPENT_SECRET)
		return answer({ "error-codes": ["timeout-or-duplicate"], success: false });
	return answer(
		{
			"error-codes": [secret ? "invalid-input-secret" : "missing-input-secret"],
			success: false,
		},
		400,
	);
}
const siteverify = vi.fn(cloudflare);

// Vite's `import.meta.glob`, which reads the backend's source below.
declare global {
	interface ImportMeta {
		glob(
			pattern: string,
			options: { query: "?raw"; import: "default"; eager: true },
		): Record<string, unknown>;
	}
}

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
	it("reports an empty counter when the usage document is missing", async () => {
		const t = setup();
		await expect(t.query(api.hands.storageCapacity, {})).resolves.toEqual({
			bytes: 0,
			ceiling: MAX_TOTAL_BYTES,
			percentage: 0,
		});
	});

	it("fails visibly if more than one usage document exists", async () => {
		const t = setup();
		await t.run(async (ctx) => {
			await ctx.db.insert("usage", {
				hourStart: 0,
				savesThisHour: 0,
				bytes: 0,
			});
			await ctx.db.insert("usage", {
				hourStart: 1,
				savesThisHour: 0,
				bytes: 0,
			});
		});
		// `.unique()` rejects duplicate counters; this is intentional because
		// save mutations use the same uniqueness invariant and should fail visibly.
		await expect(t.query(api.hands.storageCapacity, {})).rejects.toThrow();
	});

	it("reports only the saved-record storage counters", async () => {
		const t = setup();
		await setUsage(t, { bytes: MAX_TOTAL_BYTES * 0.8 });
		const status = await t.query(api.hands.storageCapacity, {});
		expect(status).toEqual({
			bytes: MAX_TOTAL_BYTES * 0.8,
			ceiling: MAX_TOTAL_BYTES,
			percentage: 80,
		});
		expect(
			Object.values(status).every((value) => typeof value === "number"),
		).toBe(true);
	});

	it("creates a hand and gets it back by its public id", async () => {
		const t = setup();
		const { publicId, editToken } = await t.action(api.hands.create, {
			turnstileToken: PASS,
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

	it.each(CASH_CURRENCIES.map((c) => c.code))(
		"saves a cash hand in %s and gets back the same record (#106)",
		async (currency) => {
			const t = setup();
			// A hand as the editor builds it: no source, in this currency.
			const { source: _source, ...built } = cash;
			const record: HandRecord = { ...built, currency };
			const { publicId } = await t.action(api.hands.create, {
				turnstileToken: PASS,
				record,
			});
			const hand = await t.query(api.hands.get, { publicId });
			expect(hand?.record).toEqual(record);
			expect(fingerprint(hand?.record as HandRecord)).toBe(fingerprint(record));
		},
	);

	it("stores the query fields", async () => {
		const t = setup();
		const { publicId } = await t.action(api.hands.create, {
			turnstileToken: PASS,
			record: mtt,
		});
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
		const { editToken } = await t.action(api.hands.create, {
			turnstileToken: PASS,
			record: mtt,
		});
		const docs = await t.run((ctx) => ctx.db.query("hands").collect());
		expect(docs).toHaveLength(1);
		expect(JSON.stringify(docs)).not.toContain(editToken);
		expect(docs[0].editTokenHash).toBe(await sha256(editToken));
	});

	it("gives every hand its own id and token", async () => {
		const t = setup();
		const a = await t.action(api.hands.create, {
			turnstileToken: PASS,
			record: mtt,
		});
		const b = await t.action(api.hands.create, {
			turnstileToken: PASS,
			record: mtt,
		});
		expect(a.publicId).not.toBe(b.publicId);
		expect(a.editToken).not.toBe(b.editToken);
	});

	it("updates with the right token and refuses a wrong one", async () => {
		const t = setup();
		const { publicId, editToken } = await t.action(api.hands.create, {
			turnstileToken: PASS,
			record: mtt,
		});
		const other = await t.action(api.hands.create, {
			turnstileToken: PASS,
			record: mtt,
		});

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

	it("copies the record's session id out, and finds the hand by it (#167)", async () => {
		const t = setup();
		const session = { id: "a1B2c3D4e5F6g7H8", name: "Cash, Mon 30 Nov" };
		const sessionDoc = (publicId: string) =>
			t.run((ctx) =>
				ctx.db
					.query("hands")
					.withIndex("by_publicId", (q) => q.eq("publicId", publicId))
					.unique(),
			);
		const inSession = (id: string) =>
			t.run((ctx) =>
				ctx.db
					.query("hands")
					.withIndex("by_sessionId", (q) => q.eq("sessionId", id))
					.collect(),
			);

		// Created with a session: stored with the record, and copied out.
		const withOne = await t.action(api.hands.create, {
			turnstileToken: PASS,
			record: { ...cash, session },
		});
		expect(
			(await t.query(api.hands.get, { publicId: withOne.publicId }))?.record,
		).toEqual({ ...cash, session });
		expect((await sessionDoc(withOne.publicId))?.sessionId).toBe(session.id);

		// Created without one: no field at all.
		const without = await t.action(api.hands.create, {
			turnstileToken: PASS,
			record: cash,
		});
		const plain = await sessionDoc(without.publicId);
		expect(plain).not.toHaveProperty("sessionId");
		expect(
			(await t.query(api.hands.get, { publicId: without.publicId }))?.record,
		).not.toHaveProperty("session");

		expect((await inSession(session.id)).map((d) => d.publicId)).toEqual([
			withOne.publicId,
		]);

		// Updated into the session, then out of it.
		await t.action(api.hands.update, {
			publicId: without.publicId,
			editToken: without.editToken,
			record: { ...mtt, session },
		});
		expect((await sessionDoc(without.publicId))?.sessionId).toBe(session.id);
		expect((await inSession(session.id)).map((d) => d.publicId).sort()).toEqual(
			[withOne.publicId, without.publicId].sort(),
		);
		await t.action(api.hands.update, {
			publicId: withOne.publicId,
			editToken: withOne.editToken,
			record: cash,
		});
		expect(await sessionDoc(withOne.publicId)).not.toHaveProperty("sessionId");
		expect((await inSession(session.id)).map((d) => d.publicId)).toEqual([
			without.publicId,
		]);
		// Nothing else in the session but its id and name is kept.
		await t.action(api.hands.update, {
			publicId: without.publicId,
			editToken: without.editToken,
			record: { ...mtt, session: { ...session, kind: "cash" } },
		});
		expect(
			(await t.query(api.hands.get, { publicId: without.publicId }))?.record,
		).toEqual({ ...mtt, session });
	});

	it("refuses a record whose session isn't one, and stores nothing (#167)", async () => {
		const t = setup();
		const failed = await failure(
			t.action(api.hands.create, {
				turnstileToken: PASS,
				record: { ...cash, session: { id: "short", name: "" } },
			}),
		);
		expect(failed).toMatchObject({ code: "invalid" });
		expect(JSON.stringify(failed)).toContain("session");
		expect(await t.run((ctx) => ctx.db.query("hands").collect())).toEqual([]);
	});

	describe("an update from an editor opened on an older version", () => {
		/** A hand saved, opened in two places, and saved from the first. */
		async function savedTwice(t: ReturnType<typeof setup>) {
			const saved = await t.action(api.hands.create, {
				turnstileToken: PASS,
				record: mtt,
			});
			const opened = await t.query(api.hands.get, { publicId: saved.publicId });
			if (!opened) throw new Error("The hand was saved");
			await t.action(api.hands.update, {
				...saved,
				record: cash,
				updatedAt: opened.updatedAt,
			});
			const now = await t.query(api.hands.get, { publicId: saved.publicId });
			if (!now) throw new Error("The hand was saved");
			return { saved, opened, now };
		}
		const docs = (t: ReturnType<typeof setup>) =>
			t.run(async (ctx) => ({
				hands: await ctx.db.query("hands").collect(),
				usage: await ctx.db.query("usage").unique(),
			}));

		it("is refused with its own code and changes nothing", async () => {
			const t = setup();
			const { saved, opened, now } = await savedTwice(t);
			expect(now.updatedAt).toBeGreaterThan(opened.updatedAt);
			const before = await docs(t);
			expect(
				await failure(
					t.action(api.hands.update, {
						...saved,
						record: mtt,
						updatedAt: opened.updatedAt,
					}),
				),
			).toEqual({ ...STALE, updatedAt: now.updatedAt });
			// Not the hand, its size, the bytes counted or the hour's count.
			expect(await docs(t)).toEqual(before);
			expect(before.usage?.savesThisHour).toBe(2);
		});

		it("is refused when the updatedAt sent is newer than the stored one", async () => {
			// The version must be the stored one exactly, not merely as new.
			const t = setup();
			const { saved, now } = await savedTwice(t);
			const before = await docs(t);
			expect(
				await failure(
					t.action(api.hands.update, {
						...saved,
						record: mtt,
						updatedAt: now.updatedAt + 1,
					}),
				),
			).toEqual({ ...STALE, updatedAt: now.updatedAt });
			expect(await docs(t)).toEqual(before);
		});

		it("is refused before the record is looked at", async () => {
			const t = setup();
			const { saved, opened } = await savedTwice(t);
			const before = await docs(t);
			for (const record of [{}, "x".repeat(MAX_RECORD_BYTES + 1)])
				expect(
					await failure(
						t.action(api.hands.update, {
							...saved,
							record,
							updatedAt: opened.updatedAt,
						}),
					),
				).toMatchObject({ code: "stale" });
			expect(await docs(t)).toEqual(before);
		});

		it("saves with the updatedAt now stored", async () => {
			const t = setup();
			const { saved, now } = await savedTwice(t);
			await t.action(api.hands.update, {
				...saved,
				record: mtt,
				updatedAt: now.updatedAt,
			});
			const hand = await t.query(api.hands.get, { publicId: saved.publicId });
			expect(hand?.record).toEqual(mtt);
			expect(hand?.updatedAt).toBeGreaterThan(now.updatedAt);
			expect(await usage(t)).toMatchObject({
				savesThisHour: 3,
				bytes: bytes(mtt),
			});
		});

		it("saves without an updatedAt, as before", async () => {
			const t = setup();
			const { saved } = await savedTwice(t);
			await t.action(api.hands.update, { ...saved, record: mtt });
			expect(
				(await t.query(api.hands.get, { publicId: saved.publicId }))?.record,
			).toEqual(mtt);
			expect(await usage(t)).toMatchObject({
				savesThisHour: 3,
				bytes: bytes(mtt),
			});
		});

		it("gets not_found with a wrong token, whatever the updatedAt", async () => {
			const t = setup();
			const { saved, opened, now } = await savedTwice(t);
			const other = await t.action(api.hands.create, {
				turnstileToken: PASS,
				record: mtt,
			});
			const before = await docs(t);
			const seen: unknown[] = [];
			for (const editToken of [other.editToken, "A".repeat(43), "junk"])
				for (const updatedAt of [opened.updatedAt, now.updatedAt, 0, undefined])
					seen.push(
						await failure(
							t.action(api.hands.update, {
								publicId: saved.publicId,
								editToken,
								record: mtt,
								updatedAt,
							}),
						),
					);
			expect(seen[0]).toMatchObject({ code: "not_found" });
			for (const data of seen) expect(data).toEqual(seen[0]);
			expect(await docs(t)).toEqual(before);
		});

		it("gives two saves in one millisecond different updatedAts", async () => {
			vi.useFakeTimers({ toFake: ["Date"] });
			onTestFinished(() => {
				vi.useRealTimers();
			});
			const t = setup();
			const saved = await t.action(api.hands.create, {
				turnstileToken: PASS,
				record: mtt,
			});
			const first = await t.query(api.hands.get, { publicId: saved.publicId });
			await t.action(api.hands.update, { ...saved, record: cash });
			const second = await t.query(api.hands.get, { publicId: saved.publicId });
			expect(second?.updatedAt).toBe((first?.updatedAt ?? 0) + 1);
			expect(
				await failure(
					t.action(api.hands.update, {
						...saved,
						record: mtt,
						updatedAt: first?.updatedAt,
					}),
				),
			).toMatchObject({ code: "stale" });
		});
	});

	it("removes with the right token and refuses a wrong one", async () => {
		const t = setup();
		const { publicId, editToken } = await t.action(api.hands.create, {
			turnstileToken: PASS,
			record: mtt,
		});
		const other = await t.action(api.hands.create, {
			turnstileToken: PASS,
			record: mtt,
		});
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
			turnstileToken: PASS,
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
				await failure(
					t.action(api.hands.create, { turnstileToken: PASS, record }),
				),
			).toMatchObject({ code: "invalid" });
		const { publicId, editToken } = await t.action(api.hands.create, {
			turnstileToken: PASS,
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
		vi.mocked(migrate).mockClear();
		expect(
			await failure(
				t.action(api.hands.create, { turnstileToken: PASS, record: big }),
			),
		).toMatchObject({ code: "too_large" });
		expect(migrate).not.toHaveBeenCalled();
		// Measured in UTF-8 bytes, not characters.
		const wide = {
			...mtt,
			source: { ...source, rawText: "é".repeat(MAX_RECORD_BYTES / 2) },
		};
		vi.mocked(migrate).mockClear();
		expect(
			await failure(
				t.action(api.hands.create, { turnstileToken: PASS, record: wide }),
			),
		).toMatchObject({ code: "too_large" });
		expect(migrate).not.toHaveBeenCalled();
		expect(await t.run((ctx) => ctx.db.query("hands").collect())).toHaveLength(
			0,
		);
	});

	it("refuses an oversized update before migrate runs", async () => {
		const t = setup();
		const saved = await t.action(api.hands.create, {
			turnstileToken: PASS,
			record: mtt,
		});
		const current = await t.query(api.hands.get, { publicId: saved.publicId });
		if (!current) throw new Error("The saved hand is served");
		const source = mtt.source;
		if (!source) throw new Error("The fixture has a source");
		const big = {
			...mtt,
			source: { ...source, rawText: "x".repeat(MAX_RECORD_BYTES) },
		};
		vi.mocked(migrate).mockClear();
		expect(
			await failure(
				t.action(api.hands.update, {
					...saved,
					record: big,
					updatedAt: current.updatedAt,
				}),
			),
		).toMatchObject({ code: "too_large" });
		expect(migrate).not.toHaveBeenCalled();
		expect(
			(await t.query(api.hands.get, { publicId: saved.publicId }))?.record,
		).toEqual(mtt);
	});

	it("rejects a record with more actions than a hand could have before replaying it", async () => {
		const t = setup();
		const checks = Array.from({ length: MAX_ACTIONS + 1 }, () => ({
			seat: mtt.seats[0].seat,
			street: "river",
			type: "check",
		}));
		const data = await failure(
			t.action(api.hands.create, {
				turnstileToken: PASS,
				record: { ...mtt, actions: checks },
			}),
		);
		expect(data).toMatchObject({ code: "invalid" });
		expect((data as { message: string }).message).toContain(
			`${MAX_ACTIONS} actions`,
		);
	});

	it("checks an untrusted record only inside the time-capped mutation", async () => {
		const t = setup();
		await t.action(api.hands.create, { turnstileToken: PASS, record: mtt });
		// Once, in `insert`; the action itself never runs the engine.
		expect(migrate).toHaveBeenCalledTimes(1);
		vi.mocked(migrate).mockClear();
		await failure(
			t.action(api.hands.create, {
				turnstileToken: PASS,
				record: { ...mtt, bb: -1 },
			}),
		);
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
				actions: record.actions.map((a) => ({
					...a,
					junk: 1,
					...(a.type === "call" && { kind: { deep: [{ x: "JUNK" }] } }),
				})),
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
			// The engine ignores the unexpected field; storage must remove it.
			expect(validate(junk)).toEqual([]);
			const { publicId } = await t.action(api.hands.create, {
				turnstileToken: PASS,
				record: junk,
			});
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

	it("refuses an amount on a fold before anything is dropped", async () => {
		// The record is validated as it was sent, and only then cleaned for
		// storing: cleaning also takes a fold's amount away, so validating the
		// cleaned copy would let this record in (review of #83, N2).
		const t = setup();
		const fold = mtt.actions.findIndex((a) => a.type === "fold");
		expect(fold).toBeGreaterThanOrEqual(0);
		const record = {
			...mtt,
			actions: mtt.actions.map((a, i) =>
				i === fold ? { ...a, amount: 5 } : a,
			),
		};
		expect(
			await failure(
				t.action(api.hands.create, { turnstileToken: PASS, record }),
			),
		).toMatchObject({ code: "invalid" });
		expect(await t.run((ctx) => ctx.db.query("hands").collect())).toEqual([]);
	});

	it("serves a hand stored before non-post kinds were dropped and still edits it", async () => {
		const t = setup();
		const saved = await t.action(api.hands.create, {
			turnstileToken: PASS,
			record: mtt,
		});
		const oldRecord = {
			...mtt,
			actions: mtt.actions.map((a) =>
				a.type === "call" ? { ...a, kind: { deep: [{ x: "JUNK" }] } } : a,
			),
		};
		expect(fingerprint(oldRecord)).toBe(mtt.source?.fingerprint);
		const oldBytes = bytes(oldRecord);
		await t.run(async (ctx) => {
			const doc = await ctx.db
				.query("hands")
				.withIndex("by_publicId", (q) => q.eq("publicId", saved.publicId))
				.unique();
			if (!doc) throw new Error("The saved hand exists");
			await ctx.db.patch(doc._id, { record: oldRecord, bytes: oldBytes });
			const counter = await ctx.db.query("usage").unique();
			if (!counter) throw new Error("The usage counter exists");
			await ctx.db.patch(counter._id, {
				bytes: counter.bytes + oldBytes - bytes(mtt),
			});
		});
		const opened = await t.query(api.hands.get, { publicId: saved.publicId });
		expect(opened?.record).toEqual(oldRecord);
		await t.action(api.hands.update, {
			...saved,
			record: oldRecord,
			updatedAt: opened?.updatedAt,
		});
		expect(
			(await t.query(api.hands.get, { publicId: saved.publicId }))?.record,
		).toEqual(mtt);
	});

	it("saves and serves a GGPoker hand with a second board and the rake's parts", async () => {
		const t = setup();
		const { publicId } = await t.action(api.hands.create, {
			turnstileToken: PASS,
			record: twice,
		});
		expect((await t.query(api.hands.get, { publicId }))?.record).toEqual(twice);
	});

	it("stores a version 1 record as version 2, and serves it so it replays", async () => {
		const t = setup();
		for (const record of [mtt, twice]) {
			const old = asVersion1(record);
			const { publicId } = await t.action(api.hands.create, {
				turnstileToken: PASS,
				record: old,
			});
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
			const saved = await t.action(api.hands.create, {
				turnstileToken: PASS,
				record,
			});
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
			turnstileToken: PASS,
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
		expect(
			await failure(
				t.action(api.hands.create, { turnstileToken: PASS, record: old }),
			),
		).toEqual({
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
		const { publicId } = await t.action(api.hands.create, {
			turnstileToken: PASS,
			record: smaller,
		});
		expect(
			(await t.query(api.hands.get, { publicId }))?.record.source?.headerTime,
		).toContain(pad);
	});

	it("keeps the error message short however many problems the record has", async () => {
		const t = setup();
		const seats = Array.from({ length: 8192 }, () => ({}));
		const data = await failure(
			t.action(api.hands.create, {
				turnstileToken: PASS,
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
		const data = await failure(
			t.action(api.hands.create, { turnstileToken: PASS, record: mtt }),
		);
		expect(data).toEqual({
			code: "invalid",
			message: `The hand is not a valid record: a: ${"x".repeat(76)}…; b: short`,
		});
	});

	it("says the same for every miss, in update and remove alike", async () => {
		const t = setup();
		const mine = await t.action(api.hands.create, {
			turnstileToken: PASS,
			record: mtt,
		});
		const other = await t.action(api.hands.create, {
			turnstileToken: PASS,
			record: mtt,
		});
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

	describe("a save sent again with the edit token the page made (#129)", () => {
		/** 32 random bytes as base64url, as the page makes them. */
		const newToken = () =>
			btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
				.replaceAll("+", "-")
				.replaceAll("/", "_")
				.replace(/=+$/, "");
		const hands = (t: ReturnType<typeof setup>) =>
			t.run((ctx) => ctx.db.query("hands").collect());
		const save = (
			t: ReturnType<typeof setup>,
			record: unknown,
			editToken?: string,
		) =>
			t.action(api.hands.create, {
				turnstileToken: PASS,
				record,
				...(editToken === undefined ? {} : { editToken }),
			});

		it("stores the hand under the token sent, kept only as its SHA-256", async () => {
			const t = setup();
			const editToken = newToken();
			const saved = await save(t, mtt, editToken);
			expect(saved.editToken).toBe(editToken);
			const docs = await hands(t);
			expect(docs).toHaveLength(1);
			expect(docs[0].publicId).toBe(saved.publicId);
			expect(docs[0].editTokenHash).toBe(await sha256(editToken));
			expect(JSON.stringify(docs)).not.toContain(editToken);
			// The token the page made edits and deletes the hand.
			await t.action(api.hands.update, {
				publicId: saved.publicId,
				editToken,
				record: cash,
			});
			expect(
				(await t.query(api.hands.get, { publicId: saved.publicId }))?.record,
			).toEqual(cash);
		});

		it("gives the same hand to the same token and record, counted once", async () => {
			const t = setup();
			const editToken = newToken();
			const first = await save(t, mtt, editToken);
			const counted = await usage(t);
			expect(counted).toMatchObject({ savesThisHour: 1, bytes: bytes(mtt) });
			const [stored] = await hands(t);
			vi.mocked(migrate).mockClear();

			// The same record with its keys in another order, or with a field the
			// engine doesn't know (which isn't stored), is the same record.
			const reordered = Object.fromEntries(Object.entries(mtt).reverse());
			for (const record of [mtt, reordered, { ...mtt, notAField: 1 }]) {
				const again = await save(t, record, editToken);
				expect(again).toEqual(first);
			}
			// Each call still asked Cloudflare, and checked the record only in
			// the mutation.
			expect(siteverify).toHaveBeenCalledTimes(4);
			expect(migrate).toHaveBeenCalled();
			// One hand, written once, and counted once against the hour and
			// the total.
			expect(await hands(t)).toEqual([stored]);
			expect(await usage(t)).toEqual(counted);
		});

		it("gives the hand to a retry of a record stored at an older version, sent in either form", async () => {
			// The stored record is brought to the engine's version before it is
			// compared, and a migrated record's keys come in another order than
			// an imported one's: the comparison mustn't depend on it.
			for (const record of [mtt, twice]) {
				for (const sentFirst of [record, asVersion1(record)]) {
					const t = setup();
					const editToken = newToken();
					const first = await save(t, sentFirst, editToken);
					// The document as a backend at version 1 stored it.
					await t.run(async (ctx) => {
						const doc = await ctx.db.query("hands").unique();
						if (!doc) throw new Error("The hand is stored");
						await ctx.db.patch(doc._id, { record: asVersion1(record) });
					});
					const [stored] = await hands(t);
					const counted = await usage(t);
					for (const again of [record, asVersion1(record)])
						expect(await save(t, again, editToken)).toEqual(first);
					expect(await hands(t)).toEqual([stored]);
					expect(await usage(t)).toEqual(counted);
				}
			}
		});

		it("refuses every retry once this hour's saves are used up, before the record is looked at", async () => {
			const t = setup();
			const editToken = newToken();
			const first = await save(t, mtt, editToken);
			const now = Date.now();
			await setUsage(t, {
				savesThisHour: MAX_SAVES_PER_HOUR,
				bytes: bytes(mtt),
			});
			const full = await usage(t);
			vi.mocked(migrate).mockClear();
			// A retry passes the hour's guard as a first save does: the same
			// record, another one and junk are all refused as busy, unread.
			expect(await failure(save(t, cash, newToken()))).toEqual(BUSY);
			for (const record of [mtt, cash, { junk: true }])
				expect(await failure(save(t, record, editToken))).toEqual(BUSY);
			expect(migrate).not.toHaveBeenCalled();
			expect(await usage(t)).toEqual(full);
			// In the next hour the same record gets its hand, and counts nothing.
			await setUsage(t, {
				hourStart: now - (now % HOUR) - HOUR,
				savesThisHour: MAX_SAVES_PER_HOUR,
				bytes: bytes(mtt),
			});
			const lastHour = await usage(t);
			expect(await save(t, mtt, editToken)).toEqual(first);
			expect(await usage(t)).toEqual(lastHour);
		});

		it("refuses the same token with another record, counted like a bad record, and keeps the first hand", async () => {
			const t = setup();
			const editToken = newToken();
			const first = await save(t, mtt, editToken);
			const [stored] = await hands(t);
			const others = [cash, { ...mtt, bb: mtt.bb * 2 }, { junk: true }];
			for (const other of others)
				expect(await failure(save(t, other, editToken))).toEqual(TOKEN_USED);
			expect(await hands(t)).toEqual([stored]);
			// Each refusal counts against the hour; nothing is added to the total.
			expect(await usage(t)).toMatchObject({
				savesThisHour: 1 + others.length,
				bytes: bytes(mtt),
			});
			expect(
				(await t.query(api.hands.get, { publicId: first.publicId }))?.record,
			).toEqual(mtt);
		});

		it("stops refused retries at the hour's ceiling, as it stops bad first saves", async () => {
			const t = setup();
			const editToken = newToken();
			await save(t, mtt, editToken);
			await setUsage(t, {
				savesThisHour: MAX_SAVES_PER_HOUR - 1,
				bytes: bytes(mtt),
			});
			expect(await failure(save(t, cash, editToken))).toEqual(TOKEN_USED);
			expect((await usage(t))?.savesThisHour).toBe(MAX_SAVES_PER_HOUR);
			vi.mocked(migrate).mockClear();
			expect(await failure(save(t, cash, editToken))).toEqual(BUSY);
			expect(migrate).not.toHaveBeenCalled();
			expect((await usage(t))?.savesThisHour).toBe(MAX_SAVES_PER_HOUR);
		});

		it("makes two hands of two saves with their own tokens, same record or not", async () => {
			const t = setup();
			const a = await save(t, mtt, newToken());
			const b = await save(t, mtt, newToken());
			const c = await save(t, cash, newToken());
			expect(new Set([a.publicId, b.publicId, c.publicId]).size).toBe(3);
			expect(await hands(t)).toHaveLength(3);
			expect(await usage(t)).toMatchObject({
				savesThisHour: 3,
				bytes: 2 * bytes(mtt) + bytes(cash),
			});
		});

		it("makes a hand again once the first was deleted", async () => {
			const t = setup();
			const editToken = newToken();
			const first = await save(t, mtt, editToken);
			await t.mutation(api.hands.remove, {
				publicId: first.publicId,
				editToken,
			});
			const again = await save(t, mtt, editToken);
			expect(again.publicId).not.toBe(first.publicId);
			expect(await hands(t)).toHaveLength(1);
			expect(await usage(t)).toMatchObject({
				savesThisHour: 2,
				bytes: bytes(mtt),
			});
		});

		it("refuses a token that isn't 32 bytes as base64url, after the person check", async () => {
			const t = setup();
			// The 43rd character holds the last 4 bits of the 32 bytes and 2
			// bits that must be 0: "A" ends in 0 bits, "B" doesn't, so a token
			// ending in "B" is no 32 bytes' base64url, only a string that looks
			// like one.
			const canonical = `${newToken().slice(0, 42)}A`;
			const trailingBits = `${canonical.slice(0, 42)}B`;
			for (const editToken of [
				"",
				"short",
				`${newToken()}=`,
				"+".repeat(43),
				trailingBits,
				`${newToken()}A`,
			])
				expect(await failure(save(t, mtt, editToken))).toEqual(BAD_EDIT_TOKEN);
			expect(await hands(t)).toHaveLength(0);
			expect(await usage(t)).toBeNull();
			expect(migrate).not.toHaveBeenCalled();
			// The person check still comes first.
			vi.stubEnv("TURNSTILE_SECRET_KEY", FAIL_SECRET);
			expect(await failure(save(t, mtt, "short"))).toEqual(UNVERIFIED);
			// The same token with its last bits clear is one.
			vi.stubEnv("TURNSTILE_SECRET_KEY", PASS_SECRET);
			expect((await save(t, mtt, canonical)).editToken).toBe(canonical);
		});

		it("without a token, makes one and a new hand each time, as before", async () => {
			const t = setup();
			const a = await save(t, mtt);
			const b = await save(t, mtt);
			expect(a.publicId).not.toBe(b.publicId);
			expect(a.editToken).not.toBe(b.editToken);
			// 32 bytes as base64url, its last 2 bits clear.
			for (const { editToken } of [a, b])
				expect(editToken).toMatch(/^[0-9A-Za-z_-]{42}[AEIMQUYcgkosw048]$/);
			const docs = await hands(t);
			expect(docs.map((d) => d.editTokenHash).sort()).toEqual(
				[await sha256(a.editToken), await sha256(b.editToken)].sort(),
			);
			expect(await usage(t)).toMatchObject({
				savesThisHour: 2,
				bytes: 2 * bytes(mtt),
			});
		});
	});

	describe("the guard", () => {
		it("counts the bytes stored, and gives them back on remove", async () => {
			const t = setup();
			const a = await t.action(api.hands.create, {
				turnstileToken: PASS,
				record: mtt,
			});
			const b = await t.action(api.hands.create, {
				turnstileToken: PASS,
				record: cash,
			});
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
			const saved = await t.action(api.hands.create, {
				turnstileToken: PASS,
				record: mtt,
			});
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
			const saved = await t.action(api.hands.create, {
				turnstileToken: PASS,
				record: mtt,
			});
			await setUsage(t, {
				savesThisHour: MAX_SAVES_PER_HOUR,
				bytes: bytes(mtt),
			});
			const data = await failure(
				t.action(api.hands.create, { turnstileToken: PASS, record: cash }),
			);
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
			await t.action(api.hands.create, { turnstileToken: PASS, record: mtt });
			expect((await usage(t))?.savesThisHour).toBe(1);
		});

		it("counts an invalid record against the hour, and stores nothing", async () => {
			const t = setup();
			await failure(
				t.action(api.hands.create, {
					turnstileToken: PASS,
					record: { ...mtt, bb: -1 },
				}),
			);
			await failure(
				t.action(api.hands.create, {
					turnstileToken: PASS,
					record: "x".repeat(70_000),
				}),
			);
			expect(await usage(t)).toMatchObject({ savesThisHour: 2, bytes: 0 });
			expect(
				await t.run((ctx) => ctx.db.query("hands").collect()),
			).toHaveLength(0);
		});

		it(`refuses a save that would take the total past ${MAX_TOTAL_BYTES / 1024 / 1024} MiB`, async () => {
			const t = setup();
			await setUsage(t, { bytes: MAX_TOTAL_BYTES - bytes(mtt) + 1 });
			expect(
				await failure(
					t.action(api.hands.create, { turnstileToken: PASS, record: mtt }),
				),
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
			const saved = await t.action(api.hands.create, {
				turnstileToken: PASS,
				record: mtt,
			});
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
	describe("the person check (Turnstile)", () => {
		const hands = (t: ReturnType<typeof setup>) =>
			t.run((ctx) => ctx.db.query("hands").collect());

		/** Refused with `expected`, and nothing stored or counted. */
		async function refusedUncounted(
			t: ReturnType<typeof setup>,
			args: Record<string, unknown>,
			expected: unknown,
		) {
			expect(
				await failure(
					t.action(api.hands.create, { record: mtt, ...args } as never),
				),
			).toEqual(expected);
			expect(await hands(t)).toHaveLength(0);
			// Not even the usage document is made: no attempt was counted.
			expect(await usage(t)).toBeNull();
			// The record was never looked at.
			expect(migrate).not.toHaveBeenCalled();
		}

		it("saves with a token siteverify accepts, and sends it as the docs say", async () => {
			const t = setup();
			const saved = await t.action(api.hands.create, {
				record: mtt,
				turnstileToken: PASS,
			});
			expect(
				await t.query(api.hands.get, { publicId: saved.publicId }),
			).toMatchObject({
				record: mtt,
			});
			expect((await usage(t))?.savesThisHour).toBe(1);
			expect(siteverify).toHaveBeenCalledTimes(1);
			const [, init] = siteverify.mock.calls[0];
			expect(init?.method).toBe("POST");
			expect(init?.signal).toBeInstanceOf(AbortSignal);
			// Only the secret and the token: no invented `remoteip`.
			expect([...new URLSearchParams(String(init?.body)).keys()]).toEqual([
				"secret",
				"response",
			]);
		});

		it("refuses a save without a token, without asking Cloudflare or counting it", async () => {
			const t = setup();
			await refusedUncounted(t, {}, UNVERIFIED);
			await refusedUncounted(t, { turnstileToken: "" }, UNVERIFIED);
			expect(siteverify).not.toHaveBeenCalled();
		});

		it("refuses a token that isn't a string or is too long, without asking Cloudflare", async () => {
			const t = setup();
			for (const turnstileToken of [
				42,
				null,
				[PASS],
				{ token: PASS },
				"x".repeat(MAX_TURNSTILE_TOKEN_LENGTH + 1),
			])
				await refusedUncounted(t, { turnstileToken }, UNVERIFIED);
			expect(siteverify).not.toHaveBeenCalled();
		});

		it("refuses a token siteverify rejects, and doesn't count it", async () => {
			const t = setup();
			// The always-fail secret.
			vi.stubEnv("TURNSTILE_SECRET_KEY", FAIL_SECRET);
			await refusedUncounted(t, { turnstileToken: PASS }, UNVERIFIED);
			// An expired or already used token.
			vi.stubEnv("TURNSTILE_SECRET_KEY", SPENT_SECRET);
			await refusedUncounted(t, { turnstileToken: PASS }, UNVERIFIED);
			expect(siteverify).toHaveBeenCalledTimes(2);
		});

		it("refuses the save, uncounted, when the hour is used up and the token is bad", async () => {
			const t = setup();
			await setUsage(t, { savesThisHour: MAX_SAVES_PER_HOUR });
			vi.stubEnv("TURNSTILE_SECRET_KEY", FAIL_SECRET);
			expect(
				await failure(
					t.action(api.hands.create, { record: mtt, turnstileToken: PASS }),
				),
			).toEqual(UNVERIFIED);
		});

		it("fails closed when Cloudflare can't be reached", async () => {
			const t = setup();
			siteverify.mockImplementation(async () => {
				throw new TypeError("fetch failed");
			});
			await refusedUncounted(t, { turnstileToken: PASS }, CHECK_UNAVAILABLE);
		});

		it(`fails closed when Cloudflare doesn't answer within ${SITEVERIFY_TIMEOUT_MS / 1000} seconds`, async () => {
			const t = setup();
			vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
			try {
				let aborted = false;
				siteverify.mockImplementation(
					(_url, init) =>
						new Promise((_resolve, reject) => {
							init?.signal?.addEventListener("abort", () => {
								aborted = true;
								reject(new DOMException("aborted", "AbortError"));
							});
							// Lets the action reach its timer, then runs it out: not
							// before the full wait, and at it.
							queueMicrotask(() => {
								vi.advanceTimersByTime(SITEVERIFY_TIMEOUT_MS - 1);
								expect(aborted).toBe(false);
								vi.advanceTimersByTime(1);
							});
						}),
				);
				await refusedUncounted(t, { turnstileToken: PASS }, CHECK_UNAVAILABLE);
				expect(aborted).toBe(true);
			} finally {
				vi.useRealTimers();
			}
		});

		it("fails closed when Cloudflare answers with an error or not a verdict", async () => {
			const t = setup();
			for (const reply of [
				() => answer({ success: false, "error-codes": ["internal-error"] }),
				() => answer({ success: false, "error-codes": ["bad-request"] }, 400),
				() => answer({}, 500),
				() => answer({ success: true }, 500),
				() => answer({ success: true }, 400),
				() => new Response("<html>bad gateway</html>", { status: 200 }),
				() => answer(null),
				// Only `success === true` passes: nothing truthy, and not a
				// missing `success`.
				() => answer({}),
				() => answer({ "error-codes": [] }),
				() => answer({ success: "true" }),
				() => answer({ success: 1 }),
				() => answer({ success: [true] }),
				() => answer([{ success: true }]),
			]) {
				siteverify.mockImplementation(async () => reply());
				await refusedUncounted(t, { turnstileToken: PASS }, CHECK_UNAVAILABLE);
			}
		});

		it("tells a secret Cloudflare doesn't know from an outage, in the log and the code", async () => {
			const logged: string[] = [];
			const spies = (["warn", "error"] as const).map((level) =>
				vi.spyOn(console, level).mockImplementation((...args) => {
					logged.push(args.join(" "));
				}),
			);
			try {
				const t = setup();
				// Cloudflare answers this with HTTP 400 (measured).
				vi.stubEnv("TURNSTILE_SECRET_KEY", "not-a-secret-cloudflare-knows");
				await refusedUncounted(
					t,
					{ turnstileToken: PASS },
					CHECK_MISCONFIGURED,
				);
				expect(logged).toEqual([
					expect.stringContaining("HTTP 400, invalid-input-secret"),
				]);
				expect(logged[0]).toContain("Check the secret");
				logged.length = 0;
				siteverify.mockImplementation(async () => {
					throw new TypeError("fetch failed");
				});
				await refusedUncounted(t, { turnstileToken: PASS }, CHECK_UNAVAILABLE);
				expect(logged).toEqual([
					expect.stringContaining("couldn't be reached"),
				]);
				logged.length = 0;
				siteverify.mockImplementation(async () => answer({}, 503));
				await refusedUncounted(t, { turnstileToken: PASS }, CHECK_UNAVAILABLE);
				expect(logged).toEqual([expect.stringContaining("HTTP 503")]);
			} finally {
				for (const spy of spies) spy.mockRestore();
			}
		});

		it("refuses as misconfigured when the deployment has no secret", async () => {
			const t = setup();
			vi.stubEnv("TURNSTILE_SECRET_KEY", "");
			await refusedUncounted(t, { turnstileToken: PASS }, CHECK_MISCONFIGURED);
			expect(siteverify).not.toHaveBeenCalled();
		});

		it("never lets the secret or the token reach a reply, a log or the database", async () => {
			const secret = "0x4AAAAAAA-this-stands-in-for-the-real-secret";
			const token = "0.token-that-stands-in-for-a-real-one";
			const logged: unknown[] = [];
			const spies = (["log", "info", "warn", "error", "debug"] as const).map(
				(level) =>
					vi.spyOn(console, level).mockImplementation((...args) => {
						logged.push(args);
					}),
			);
			onTestFinished(() => {
				for (const spy of spies) spy.mockRestore();
			});
			const seen: unknown[] = [];
			const t = setup();
			vi.stubEnv("TURNSTILE_SECRET_KEY", secret);
			const replies = [
				async () => answer({ success: true, "error-codes": [] }),
				async () =>
					answer({ success: false, "error-codes": ["invalid-input-response"] }),
				async () =>
					answer({ success: false, "error-codes": ["invalid-input-secret"] }),
				async () =>
					answer(
						{ success: false, "error-codes": ["invalid-input-secret"] },
						400,
					),
				async () => answer({ echoed: secret }, 500),
				async () =>
					answer(
						{ success: false, "error-codes": [secret, token, "bad-request"] },
						400,
					),
				async () => new Response(`not json: ${secret} ${token}`),
				async () => {
					throw new TypeError(`fetch failed for ${secret} ${token}`);
				},
				async () => {
					throw new DOMException(`aborted ${secret} ${token}`, "AbortError");
				},
			];
			// A token the length guard refuses, before Cloudflare is asked.
			const tooLong = token.repeat(
				Math.ceil(MAX_TURNSTILE_TOKEN_LENGTH / token.length) + 1,
			);
			for (const [reply, turnstileToken] of [
				...replies.map((reply) => [reply, token] as const),
				[replies[0], tooLong] as const,
			]) {
				siteverify.mockImplementation(reply);
				try {
					seen.push(
						await t.action(api.hands.create, {
							record: mtt,
							turnstileToken,
						}),
					);
				} catch (error) {
					seen.push((error as { data?: unknown }).data, String(error));
				}
			}
			seen.push(
				await t.run(async (ctx) => [
					await ctx.db.query("hands").collect(),
					await ctx.db.query("usage").collect(),
				]),
			);
			expect(logged.length).toBeGreaterThan(0);
			const everything = JSON.stringify([seen, logged]);
			expect(everything).not.toContain(secret);
			expect(everything).not.toContain(token);
			// The one place the secret was sent: the body of the request to
			// Cloudflare's own address.
			for (const [url, init] of siteverify.mock.calls) {
				expect(String(url)).toBe(SITEVERIFY);
				expect(new URLSearchParams(String(init?.body)).get("secret")).toBe(
					secret,
				);
			}
		});

		it("reads the secret in one place: the check that `create` makes", () => {
			const sources = import.meta.glob("../convex/**/*.ts", {
				query: "?raw",
				import: "default",
				eager: true,
			}) as Record<string, string>;
			const reads = Object.entries(sources).flatMap(([file, text]) =>
				[...text.matchAll(/TURNSTILE_SECRET_KEY/g)].map((m) => ({
					file,
					line: text.slice(0, m.index).split("\n").length,
					text: text
						.split("\n")
						[text.slice(0, m.index).split("\n").length - 1].trim(),
				})),
			);
			// Read once, and named once more in the log line for a missing secret.
			expect(reads.map((r) => [r.file, r.text])).toEqual([
				[
					"../convex/hands.ts",
					"const secret = process.env.TURNSTILE_SECRET_KEY;",
				],
				[
					"../convex/hands.ts",
					'console.error("Saving is refused: TURNSTILE_SECRET_KEY is not set.");',
				],
			]);
			// Nothing else in the backend reads the environment.
			for (const [file, text] of Object.entries(sources))
				expect([...text.matchAll(/process\.env/g)].length, file).toBe(
					file === "../convex/hands.ts" ? 1 : 0,
				);
			// And the function that reads it is called only by `create`.
			const hands = sources["../convex/hands.ts"];
			expect([...hands.matchAll(/verifyPerson\(/g)]).toHaveLength(2);
			expect(hands).toMatch(
				/export const create\b[^=]*= action\(\{[\s\S]*?await verifyPerson\(turnstileToken\);/,
			);
		});
	});
});
