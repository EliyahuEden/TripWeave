import type { Page } from "@playwright/test";

/** Checks, proposals and draft tools sit behind one disclosure under the chat composer. */
export async function openTools(page: Page) {
  const tools = page.locator("details.tp-more-tools").first();
  if (!(await tools.evaluate(element => (element as HTMLDetailsElement).open))) await tools.locator("> summary").click();
}
