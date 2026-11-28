import { describe, expect, it } from "vitest";
import { ENGINE_VERSION } from "./index";

describe("engine scaffold", () => {
	it("exposes its initial version", () => {
		expect(ENGINE_VERSION).toBe(1);
	});
});
