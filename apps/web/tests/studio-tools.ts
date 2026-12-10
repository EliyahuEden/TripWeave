import type { Page } from "@playwright/test";

/** Checks, proposals and draft tools sit behind one disclosure under the chat composer. */
export async function openTools(page: Page) {
  const tools = page.locator("details.tp-more-tools").first();
  if (!(await tools.evaluate(element => (element as HTMLDetailsElement).open))) await tools.locator("> summary").click();
}

/** Shows one studio panel on a phone, where the panels are tabs. Wider layouts show every panel, so nothing to do.
 * Deciding from the viewport (not from whether the switcher is on screen yet) keeps a slow first render from
 * silently skipping the switch. */
export async function showView(page: Page, name: "AI" | "List" | "Map") {
  if ((page.viewportSize()?.width ?? 1440) > 720) return;
  await page.getByRole("group", { name: "Studio view" }).getByRole("button", { name, exact: true }).click();
}
