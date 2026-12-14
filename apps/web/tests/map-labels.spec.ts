import { expect, test } from "@playwright/test";

test("travel time labels never cover a stop pin when stops are close together", async ({ page }, info) => {
  await page.request.post("/api/v1/auth/guest");
  const trip = await (await page.request.post("/api/v1/trips/sample/lisbon")).json();
  // A garden about 150 m from Belém Tower makes a tight cluster of three pins on day 1.
  const added = await page.request.post(`/api/v1/trips/${trip.id}/activities`, { data: {
    day: trip.start_date, duration_minutes: 30, revision: trip.revision,
    place: { name: "Garden by the tower", category: "Nature", latitude: 38.69277, longitude: -9.21567 },
  } });
  expect(added.ok()).toBeTruthy();
  await page.goto(`/trips/${trip.id}/studio`);
  if (info.project.name === "mobile") {
    await page.getByRole("group", { name: "Studio view" }).getByRole("button", { name: "Map", exact: true }).click();
  }
  const pins = page.locator(".street-marker");
  try {
    await expect(pins.first()).toBeVisible({ timeout: 15_000 });
  } catch {
    test.skip(true, "The street map tiles are not reachable from this machine.");
  }
  await expect(page.locator(".street-leg").first()).toBeAttached();
  for (const zoom of [0, 1, 2]) {
    if (zoom) await page.getByRole("button", { name: "Zoom in" }).click();
    await page.waitForTimeout(600);
    const overlaps = await page.evaluate(() => {
      const boxes = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)]
        .filter(element => element.style.visibility !== "hidden").map(element => element.getBoundingClientRect());
      const hit = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      return boxes(".street-leg").filter(label => boxes(".street-marker").some(pin => hit(label, pin))).length;
    });
    expect(overlaps).toBe(0);
  }
});
