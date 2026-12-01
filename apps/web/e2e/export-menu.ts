import { expect, type Page } from "@playwright/test";

/**
 * Opens an export's dialog from the top bar's "Export" menu, where the bar
 * is 768px or wider (issue #157; docs/design/replayer.md, "Top bar").
 */
export async function chooseExport(page: Page, item: "Text" | "Video") {
	await page
		.locator("header")
		.getByRole("button", { name: "Export", exact: true })
		.click();
	const menu = page.getByRole("menu");
	await menu.getByRole("menuitem", { name: item, exact: true }).click();
	await expect(menu).toHaveCount(0);
}
