import { expect, test } from "@playwright/test";
import type { Trip } from "../app/types";

test("a day can be copied into another day, and a whole trip into new dates", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The copy forms are the same on a phone; checked once on desktop.");
  await page.request.post("/api/v1/auth/guest");
  const trip = await (await page.request.post("/api/v1/trips/sample/lisbon")).json() as Trip;
  const first = trip.activities.filter(stop => stop.day === trip.start_date).map(stop => stop.place.name);
  await page.goto(`/trips/${trip.id}/studio?day=${trip.start_date}`);
  await page.getByText("Copy this day").click();
  await page.getByLabel("Day", { exact: true }).selectOption({ index: 0 });
  await page.getByRole("button", { name: "Copy day" }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Copied to / })).toBeVisible();
  const after = await (await page.request.get(`/api/v1/trips/${trip.id}`)).json() as Trip;
  const second = after.activities.filter(stop => stop.day === trip.end_date).map(stop => stop.place.name);
  expect(second).toEqual(expect.arrayContaining(first));
  await page.getByRole("button", { name: "Undo edit" }).click();
  await expect.poll(async () => ((await (await page.request.get(`/api/v1/trips/${trip.id}`)).json()) as Trip).activities.length)
    .toBe(trip.activities.length);

  await page.getByRole("button", { name: "Overview", exact: true }).click();
  const form = page.locator(".copy-tool", { hasText: "Copy this trip" });
  await form.getByText("Copy this trip").click();
  await form.getByLabel("Name").fill("Lisbon next spring");
  await form.getByLabel("First day").fill("2028-04-03");
  await form.getByRole("button", { name: "Copy trip" }).click();
  await page.waitForURL(url => url.pathname.endsWith("/studio") && !url.pathname.includes(trip.id));
  await expect(page).toHaveURL(/day=2028-04-03/);
  await expect(page.getByRole("heading", { level: 1, name: "Lisbon next spring" })).toBeVisible();
});
