import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The page's undo history is shared by every field, so an undo or a redo the
// page asks the browser for can take back an edit in a field the user wasn't
// typing in (review of #100, N3 and N9). The editor never asks for one: what
// doesn't fit of an input is refused before it goes in, or the note is
// written. This holds every file of the web app to that.
const src = join(import.meta.dirname, "..");
// The packages the page draws with run in it too (review of #100, N18).
const packages = ["ui", "table"].map((name) =>
	join(import.meta.dirname, "../../../../packages", name, "src"),
);
// execCommand("undo"), execCommand('redo'), and the editor's own `command`
// helper called with either.
const COMMAND = /\b(?:execCommand|command)\s*\(\s*["'`](?:undo|redo)["'`]/i;
// An undo or a redo input made by the page itself, its options over any
// number of lines.
const EVENT = /new\s+InputEvent\s*\([\s\S]{0,400}?history(?:Undo|Redo)/;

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
	// A rule on the words of a call can be passed by another spelling of it
	// (`document["execCommand"]`, a name held in a variable). So the browser's
	// editing commands are reached from one place only, `command` in
	// `actions.tsx`, whose type takes `insertText` and nothing else.
	it("is reached from one function only, which can only insert text", () => {
		const files = [src, ...packages].flatMap(sources);
		const own = join(src, "editor/actions.tsx");
		const outside = files.flatMap((file) => {
			let text = readFileSync(file, "utf8");
			if (file === own) {
				const start = text.indexOf("function command(");
				const end = text.indexOf("\n}\n", start);
				expect(start).toBeGreaterThan(0);
				expect(text.slice(start, end)).toMatch(
					/^function command\(name: "insertText", value: string\): boolean \{/,
				);
				expect(text.slice(start, end)).toContain("document.execCommand(");
				text = text.slice(0, start) + text.slice(end);
			}
			// Comments may name it; code may not.
			const code = text.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
			return /execCommand/.test(code) ? [file] : [];
		});
		expect(outside).toEqual([]);
	});

	it("is never stepped through by the page", () => {
		const files = [src, ...packages].flatMap(sources);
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
		expect(
			EVENT.test(
				'new InputEvent("beforeinput", {\n\tdata: String(1),\n\tinputType: "historyRedo",\n})',
			),
		).toBe(true);
	});
});
