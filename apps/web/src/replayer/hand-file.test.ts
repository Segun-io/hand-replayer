import { describe, expect, test } from "vitest";
import { fileProblem, MAX_FILE_BYTES, readHandFile } from "./hand-file";

describe("fileProblem", () => {
	test("takes a .txt file whatever type the system gives it, and text/plain by any name", () => {
		expect(fileProblem({ name: "hands.txt", type: "", size: 10 })).toBeNull();
		expect(
			fileProblem({
				name: "HANDS.TXT",
				type: "application/octet-stream",
				size: 10,
			}),
		).toBeNull();
		expect(
			fileProblem({ name: "session", type: "text/plain", size: 10 }),
		).toBeNull();
	});

	test("turns down a file that isn't text, by its name", () => {
		expect(
			fileProblem({ name: "table.png", type: "image/png", size: 10 }),
		).toBe("“table.png” isn’t a text file. Choose a .txt hand history.");
		expect(fileProblem({ name: "hands.zip", type: "", size: 10 })).toMatch(
			/isn’t a text file/,
		);
	});

	test("reads a file up to the limit and turns down a larger one with both sizes", () => {
		expect(
			fileProblem({ name: "a.txt", type: "text/plain", size: MAX_FILE_BYTES }),
		).toBeNull();
		expect(
			fileProblem({
				name: "a.txt",
				type: "text/plain",
				size: 25.5 * 1024 * 1024,
			}),
		).toBe("“a.txt” is 25.5 MB. A file of at most 20 MB can be read.");
	});
});

describe("readHandFile", () => {
	test("gives the text with the line ends a paste gives, and the BOM left out", async () => {
		const file = new File(["﻿Line 1\r\nLine 2\rLine 3\n"], "h.txt", {
			type: "text/plain",
		});
		expect(await readHandFile(file)).toEqual({
			text: "Line 1\nLine 2\nLine 3\n",
		});
	});

	test("turns down binary data under a .txt name", async () => {
		const file = new File(
			[new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1])],
			"x.txt",
		);
		expect(await readHandFile(file)).toEqual({
			problem: "“x.txt” isn’t a text file. Choose a .txt hand history.",
		});
	});

	test("never reads a file it turns down", async () => {
		const file = new File(["text"], "x.png", { type: "image/png" });
		file.text = () => {
			throw new Error("read");
		};
		expect(await readHandFile(file)).toEqual({
			problem: "“x.png” isn’t a text file. Choose a .txt hand history.",
		});
	});
});
