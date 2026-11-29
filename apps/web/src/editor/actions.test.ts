import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The page's undo history is shared by every field, so an undo or a redo the
// page asks the browser for can take back an edit in a field the user wasn't
// typing in (review of #100, N3 and N9). The editor never asks for one: what
// doesn't fit of an input is refused before it goes in, or the note is
// written. This holds every file of the web app to that.
const src = join(import.meta.dirname, "..");
// execCommand("undo"), execCommand('redo'), and the editor's own `command`
// helper called with either.
const COMMAND = /\b(?:execCommand|command)\s*\(\s*["'`](?:undo|redo)["'`]/i;
// An undo or a redo input made by the page itself.
const EVENT = /new\s+InputEvent\s*\([^)]*history(?:Undo|Redo)/;

function sources(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) return sources(path);
		return /\.tsx?$/.test(entry.name) && !/\.test\.ts$/.test(entry.name)
			? [path]
			: [];
	});
}

describe("the browser's undo history", () => {
	it("is never stepped through by the page", () => {
		const files = sources(src);
		expect(files.length).toBeGreaterThan(10);
		const found = files.flatMap((file) => {
			const text = readFileSync(file, "utf8");
			return [COMMAND, EVENT]
				.filter((rule) => rule.test(text))
				.map((rule) => `${file}: ${rule}`);
		});
		expect(found).toEqual([]);
	});

	it("is caught by the rule", () => {
		const rule = COMMAND;
		expect(rule.test('document.execCommand("undo")')).toBe(true);
		expect(rule.test("document.execCommand( 'redo', false)")).toBe(true);
		expect(rule.test('command("undo")')).toBe(true);
		expect(rule.test('command("insertText", text)')).toBe(false);
		expect(
			EVENT.test('new InputEvent("beforeinput", { inputType: "historyUndo" })'),
		).toBe(true);
	});
});
