import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "../convex/_generated/api";
import schema from "../convex/schema";

describe("hello query", () => {
	it("runs against an isolated Convex test backend", async () => {
		const t = convexTest(schema, {
			"../convex/_generated/api.js": () => import("../convex/_generated/api"),
			"../convex/hello.ts": () => import("../convex/hello"),
		});
		await expect(t.query(api.hello.hello, {})).resolves.toBe(
			"hand-replayer backend ready",
		);
	});
});
