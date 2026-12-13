import { expect, test } from "@playwright/test";

test("stop cards are one Tab stop each, arrow keys go between them, and Alt with Down moves a stop", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Keyboard use is checked on the desktop layout.");
  await page.request.post("/api/v1/auth/guest");
  const trip = await (await page.request.post("/api/v1/trips/sample/lisbon")).json();
  await page.goto(`/trips/${trip.id}/studio`);
  await expect(page.getByRole("heading", { level: 1, name: trip.name })).toBeVisible();
  const cards = page.locator(".tp-timeline li[data-stop] .activity-select");
  expect(await cards.count()).toBeGreaterThan(1);
  // Links inside the cards are reached with the arrow keys, not Tab.
  expect(await page.locator(".tp-timeline [data-card-link]").evaluateAll(links => links.filter(link => (link as HTMLElement).tabIndex >= 0).length)).toBe(0);
  const names = () => page.locator(".tp-timeline li[data-stop] .activity-label strong").allTextContents();
  const before = await names();
  await cards.first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(cards.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(cards.first()).toBeFocused();
  await page.keyboard.press("Alt+ArrowDown");
  await expect.poll(names).toEqual([before[1], before[0], ...before.slice(2)]);
  await expect(page.locator(`.tp-timeline li[data-stop] .activity-select`).nth(1)).toBeFocused();
});
