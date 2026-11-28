import { readFileSync } from "node:fs";
import { type HandRecord, parsePokerStars } from "@hand-replayer/engine";
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "../convex/_generated/api";
import { MAX_ACTIONS, MAX_RECORD_BYTES, sha256 } from "../convex/hands";
import schema from "../convex/schema";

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
					t.mutation(api.hands.update, {
						publicId,
						editToken: wrong,
						record: cash,
					}),
				),
			).toMatchObject({ code: "not_found" });
		expect((await t.query(api.hands.get, { publicId }))?.record).toEqual(mtt);

		await t.mutation(api.hands.update, { publicId, editToken, record: cash });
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
				t.mutation(api.hands.update, {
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

	it("rejects a record over 256 KB, raw text included", async () => {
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
});
