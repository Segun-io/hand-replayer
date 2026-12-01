import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { openPaste, startScreen } from "./paste";

// Made-up hands (HRdoc_ players, hand numbers from 999000000000): never a
// copy of a real hand history.
const read = (path: string) =>
	readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
const mttText = read("docs/research/samples/pokerstars_mtt.txt");
const cashText = read("docs/research/samples/pokerstars_cash.txt");
/** Two hands, with the line ends a file saved on Windows has. */
const twoHands = `${mttText}\n\n${cashText}`.replace(/\n/g, "\r\n");

const table = (page: Page) => page.locator('canvas[data-ready="true"]');
const textFile = (name: string, text: string) => ({
	name,
	mimeType: "text/plain",
	buffer: Buffer.from(text, "utf8"),
});
/** The first bytes of a PNG: what a screenshot chosen by mistake starts with. */
const png = {
	name: "table.png",
	mimeType: "image/png",
	buffer: Buffer.from([
		0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48,
		0x44, 0x52,
	]),
};

/** Drops a file on the paste box, as a file dragged from the desktop is. */
async function dropFile(
	page: Page,
	file: { name: string; mimeType: string; buffer: Buffer },
) {
	const box = page.getByLabel("Hand history", { exact: true });
	const transfer = await page.evaluateHandle(
		({ name, mimeType, bytes }) => {
			const data = new DataTransfer();
			data.items.add(
				new File([new Uint8Array(bytes)], name, { type: mimeType }),
			);
			return data;
		},
		{ name: file.name, mimeType: file.mimeType, bytes: [...file.buffer] },
	);
	await box.dispatchEvent("dragenter", { dataTransfer: transfer });
	await box.dispatchEvent("dragover", { dataTransfer: transfer });
	// The box shows where the file will go while it is over it.
	await expect(box).toHaveAttribute("data-drop", "true");
	await box.dispatchEvent("drop", { dataTransfer: transfer });
}

test("the paste view offers a file and no Build a hand link", async ({
	page,
}) => {
	await openPaste(page);
	await expect(
		page.getByRole("button", { name: "Choose a file" }),
	).toBeVisible();
	await expect(page.getByRole("link", { name: "Build a hand" })).toHaveCount(0);
	await expect(page.getByText("Build a hand")).toHaveCount(0);
});

test("choosing a .txt file with one hand opens its replay", async ({
	page,
}) => {
	await openPaste(page);
	const chooser = page.waitForEvent("filechooser");
	await page.getByRole("button", { name: "Choose a file" }).click();
	await (await chooser).setFiles(textFile("hand.txt", mttText));
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await expect(
		page.getByRole("heading", { name: "Tournament #999000301" }),
	).toBeVisible();
	await expect(page.getByLabel(/^Hand 1 of/)).toHaveCount(0);
	// The text went through the paste box, as a paste does: back shows it.
	await page.goBack();
	await expect(page.getByLabel("Hand history", { exact: true })).toHaveValue(
		mttText,
	);
});

test("choosing a .txt file with several hands opens the first, with the hand picker", async ({
	page,
}) => {
	await openPaste(page);
	await page
		.locator('input[type="file"]')
		.setInputFiles(textFile("session.txt", twoHands));
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await expect(
		page.getByRole("heading", { name: "Tournament #999000301" }),
	).toBeVisible();
	await expect(
		page.getByLabel("Hand 1 of 2", { exact: true }).locator("option"),
	).toHaveText([/^1 · #999000000301 · /, /^2 · #999000000302 · /]);
	// No problem was found in the Windows line ends.
	await expect(page.getByText(/problems? in the text/)).toHaveCount(0);
});

test("dropping a .txt file on the box opens its replay, and several hands give the picker", async ({
	page,
}) => {
	await openPaste(page);
	await dropFile(page, textFile("hand.txt", mttText));
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await expect(
		page.getByRole("heading", { name: "Tournament #999000301" }),
	).toBeVisible();

	await page.getByRole("button", { name: "New hand" }).click();
	await dropFile(page, textFile("session.txt", twoHands));
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await expect(page.getByLabel("Hand 1 of 2", { exact: true })).toBeVisible();
});

test("a file that isn't text is turned down with a message, and nothing changes", async ({
	page,
}) => {
	const box = await openPaste(page);
	await box.fill("half a hand, typed");
	const url = page.url();

	await page.locator('input[type="file"]').setInputFiles(png);
	const alert = page.getByRole("alert");
	await expect(alert).toHaveText(
		"“table.png” isn’t a text file. Choose a .txt hand history.",
	);
	await expect(box).toHaveValue("half a hand, typed");
	await expect(table(page)).toHaveCount(0);
	expect(page.url()).toBe(url);

	// Dropped, the same.
	await box.fill("half a hand, typed again");
	await expect(alert).toHaveCount(0);
	await dropFile(page, png);
	// The mark goes with the drop.
	await expect(box).not.toHaveAttribute("data-drop");
	await expect(alert).toHaveText(
		"“table.png” isn’t a text file. Choose a .txt hand history.",
	);
	await expect(box).toHaveValue("half a hand, typed again");
	await expect(table(page)).toHaveCount(0);

	// The next file that is a hand history takes its place.
	await page
		.locator('input[type="file"]')
		.setInputFiles(textFile("hand.txt", mttText));
	await expect(table(page)).toHaveAttribute("data-step", "0");
});

/**
 * Holds the read of every file whose name starts with "slow" until the test
 * lets it go, so a test can act while a file is still being read.
 */
async function holdSlowReads(page: Page) {
	await page.addInitScript(() => {
		const text = File.prototype.text;
		const held: Array<() => void> = [];
		const reads: Array<Promise<string>> = [];
		const w = window as unknown as {
			heldReads: () => number;
			releaseReads: () => Promise<void>;
		};
		w.heldReads = () => held.length;
		// Lets every held read finish, waits until each one has given the page
		// its text, then lets the page's own updates run before the test looks.
		w.releaseReads = async () => {
			for (const go of held.splice(0)) go();
			await Promise.allSettled(reads.splice(0));
			for (let i = 0; i < 2; i++)
				await new Promise((done) => setTimeout(done, 0));
			await new Promise((done) => requestAnimationFrame(() => done(null)));
		};
		File.prototype.text = function (this: File) {
			if (!this.name.startsWith("slow")) return text.call(this);
			const read = new Promise<void>((go) => held.push(go)).then(() =>
				text.call(this),
			);
			reads.push(read);
			return read;
		};
	});
}
const heldReads = (page: Page) =>
	page.waitForFunction(
		() => (window as unknown as { heldReads: () => number }).heldReads() > 0,
	);
const releaseReads = (page: Page) =>
	page.evaluate(() =>
		(window as unknown as { releaseReads: () => Promise<void> }).releaseReads(),
	);

test("a file read that ends after the text was changed is dropped", async ({
	page,
}) => {
	await holdSlowReads(page);
	const box = await openPaste(page);
	const url = page.url();
	await page
		.locator('input[type="file"]')
		.setInputFiles(textFile("slow.txt", mttText));
	await heldReads(page);
	await box.fill("newer typed text");
	await releaseReads(page);
	await expect(box).toHaveValue("newer typed text");
	await expect(table(page)).toHaveCount(0);
	expect(page.url()).toBe(url);
});

test("a file read that ends after another file was read is dropped", async ({
	page,
}) => {
	await holdSlowReads(page);
	await openPaste(page);
	const picker = page.locator('input[type="file"]');
	await picker.setInputFiles(textFile("slow.txt", mttText));
	await heldReads(page);
	await picker.setInputFiles(textFile("hand.txt", cashText));
	await expect(
		page.getByRole("heading", { name: "$0.02/$0.05 cash game" }),
	).toBeVisible();
	await releaseReads(page);
	await expect(
		page.getByRole("heading", { name: "$0.02/$0.05 cash game" }),
	).toBeVisible();
	await expect(
		page.getByRole("heading", { name: "Tournament #999000301" }),
	).toHaveCount(0);
});

test("a file read that ends after leaving the view is dropped", async ({
	page,
}) => {
	await holdSlowReads(page);
	await openPaste(page);
	await page
		.locator('input[type="file"]')
		.setInputFiles(textFile("slow.txt", mttText));
	await heldReads(page);
	await page.getByRole("link", { name: "Hand Replayer" }).click();
	await expect(startScreen(page)).toBeVisible();
	await releaseReads(page);
	await expect(startScreen(page)).toBeVisible();
	expect(new URL(page.url()).pathname).toBe("/");
});
