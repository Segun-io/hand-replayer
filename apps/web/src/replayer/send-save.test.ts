import { ConvexError } from "convex/values";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
	newEditToken,
	SAVE_TIME_LIMIT,
	SaveNotSent,
	SaveUnanswered,
	sendSave,
} from "./send-save";

const offline = (value: boolean | undefined) =>
	vi.stubGlobal("navigator", { onLine: value });

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe("newEditToken", () => {
	test("is 32 random bytes as base64url, as the server's tokens are", () => {
		const tokens = Array.from({ length: 200 }, newEditToken);
		for (const token of tokens) {
			// In the one form `hands:create` accepts: the last character's 2
			// spare bits clear.
			expect(token).toMatch(/^[0-9A-Za-z_-]{42}[AEIMQUYcgkosw048]$/);
			const base64 = token.replaceAll("-", "+").replaceAll("_", "/");
			expect(atob(`${base64}=`)).toHaveLength(32);
		}
		expect(new Set(tokens).size).toBe(tokens.length);
	});
});

describe("sendSave", () => {
	test("gives the answer that comes in time", async () => {
		await expect(sendSave(async () => "saved")).resolves.toBe("saved");
	});

	test("offline: sends nothing", async () => {
		offline(false);
		const send = vi.fn(async () => "saved");
		await expect(sendSave(send)).rejects.toBeInstanceOf(SaveNotSent);
		expect(send).not.toHaveBeenCalled();
	});

	test("a browser that doesn't say whether it is online sends", async () => {
		offline(undefined);
		await expect(sendSave(async () => "saved")).resolves.toBe("saved");
	});

	test("no answer: gives up at the limit, and aborts the request", async () => {
		vi.useFakeTimers();
		let signal: AbortSignal | undefined;
		const result = sendSave((s) => {
			signal = s;
			return new Promise<never>(() => {});
		});
		const settled = vi.fn();
		result.catch(settled);
		await vi.advanceTimersByTimeAsync(SAVE_TIME_LIMIT - 1);
		expect(settled).not.toHaveBeenCalled();
		expect(signal?.aborted).toBe(false);
		await vi.advanceTimersByTimeAsync(1);
		await expect(result).rejects.toBeInstanceOf(SaveUnanswered);
		expect(signal?.aborted).toBe(true);
	});

	test("an answer after the limit changes nothing, and its failure is not thrown", async () => {
		vi.useFakeTimers();
		let fail: (error: unknown) => void = () => {};
		const result = sendSave(
			() =>
				new Promise<never>((_, reject) => {
					fail = reject;
				}),
			100,
		);
		const caught = result.catch((error) => error);
		await vi.advanceTimersByTimeAsync(100);
		expect(await caught).toBeInstanceOf(SaveUnanswered);
		// Would be an unhandled rejection, which fails the run, if nothing held
		// it: the race in `sendSave` does.
		fail(new Error("Connection lost while action was in flight"));
		await vi.advanceTimersByTimeAsync(0);
	});

	test("a request that failed on the way: no answer", async () => {
		await expect(
			sendSave(async () => {
				throw new TypeError("Failed to fetch");
			}),
		).rejects.toBeInstanceOf(SaveUnanswered);
	});

	test("the server's refusal and other errors come through as they are", async () => {
		const refusal = new ConvexError({ code: "busy", message: "Busy" });
		await expect(
			sendSave(async () => {
				throw refusal;
			}),
		).rejects.toBe(refusal);
		const lost = new Error("Connection lost while action was in flight");
		await expect(
			sendSave(async () => {
				throw lost;
			}),
		).rejects.toBe(lost);
	});
});
