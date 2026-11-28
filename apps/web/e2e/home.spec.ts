import { expect, test } from "@playwright/test";

test("home page renders", async ({ page }) => {
	await page.goto("/");
	await expect(
		page.getByRole("heading", { name: "Every hand has a story." }),
	).toBeVisible();
	await expect(page.getByRole("link", { name: "Get started" })).toBeVisible();
	await expect(page.getByRole("status")).toHaveText(
		"hand-replayer backend ready",
	);
	await expect(page.getByRole("link", { name: "Get started" })).toHaveCSS(
		"background-color",
		"oklch(0.205 0 0)",
	);
});
