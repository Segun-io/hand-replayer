import { expect, type Page } from "@playwright/test";

/**
 * Opens the paste view, at `/replay`, and waits until its script has come
 * alive. Gives back the paste box. Every test that needs a pasted hand
 * starts here; the way to it from the start screen at `/` has its own tests
 * (start.spec.ts).
 */
export async function openPaste(page: Page) {
	await page.goto("/replay");
	const box = page.getByLabel("Hand history");
	await expect(box).toHaveAttribute("data-ready", "true");
	return box;
}

/** Opens the start screen, at `/`, and waits until its script has come alive. */
export async function openStart(page: Page) {
	await page.goto("/");
	await expect(page.locator("main")).toHaveAttribute("data-ready", "true");
}

/**
 * The start screen's heading, which only screen readers are given (issue
 * #162): on the page only at `/`.
 */
export const startScreen = (page: Page) =>
	page.getByRole("heading", { level: 1, name: "Start a hand", exact: true });
