import { expect, test } from "@playwright/test";

test("the printable itinerary lists every day's stops, one day per printed page", async ({ page }, info) => {
  await page.request.post("/api/v1/auth/guest");
  const trip = await (await page.request.post("/api/v1/trips/sample/lisbon")).json();
  await page.goto(`/trips/${trip.id}/today?day=${trip.start_date}`);
  await page.getByRole("link", { name: "Print itinerary" }).click();
  await expect(page).toHaveURL(new RegExp(`/trips/${trip.id}/print$`));
  await expect(page.getByRole("heading", { level: 1, name: trip.name })).toBeVisible();
  const days = page.locator(".print-day");
  await expect(days).toHaveCount(2);
  await expect(days.first().getByRole("heading", { level: 2 })).toHaveText(/^Day 1 · /);
  for (const stop of trip.activities.filter((item: { day: string }) => item.day === trip.start_date))
    await expect(days.first()).toContainText(stop.place.name);
  await expect(days.first().locator(".print-meta")).toContainText(/Sunrise \d\d:\d\d, sunset \d\d:\d\d/);
  if (info.project.name !== "desktop") return;
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".print-actions")).toBeHidden();
  expect(await days.nth(1).evaluate(node => getComputedStyle(node).breakBefore)).toBe("page");
});
