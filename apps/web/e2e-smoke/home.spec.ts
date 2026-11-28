import { expect, test } from "@playwright/test";

test("production home page loads", async ({ page }) => {
	await page.goto("/");
	await expect(
		page.getByRole("heading", { name: "Every hand has a story." }),
	).toBeVisible();
	await expect(page.getByRole("link", { name: "Get started" })).toBeVisible();
});
