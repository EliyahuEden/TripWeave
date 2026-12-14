import { expect, test } from "@playwright/test";
import type { Trip } from "../app/types";

test("flags two long lunches and a transfer with too little time, without changing the day", async ({ page }) => {
  expect((await page.request.post("/api/v1/auth/guest")).status()).toBe(201);
  let trip = await (await page.request.post("/api/v1/trips", { data: {
    name: "Two lunches", destinations: ["Lisbon"], start_date: "2027-05-10", end_date: "2027-05-11", timezone: "Europe/Lisbon",
  } })).json() as Trip;
  for (const [name, start_time, latitude] of [["Long lunch", "12:00", 38.71], ["Second lunch", "13:20", 38.76]] as const) {
    trip = await (await page.request.post(`/api/v1/trips/${trip.id}/activities`, { data: {
      revision: trip.revision, day: "2027-05-10", start_time, duration_minutes: 75,
      place: { name, category: "Food", latitude, longitude: -9.14 },
    } })).json() as Trip;
  }
  await page.goto(`/trips/${trip.id}/studio`);
  await expect(page.getByText("Two lunches: Long lunch at 12:00 and Second lunch at 13:20.", { exact: false })).toBeVisible();
  await expect(page.getByText(/5 min from Long lunch to Second lunch, 5\.6 km apart/)).toBeVisible();
  // Without the AI there is nothing to ask, and nothing was removed on the traveller's behalf.
  await expect(page.getByRole("button", { name: "Find something else" })).toHaveCount(0);
  const saved = await (await page.request.get(`/api/v1/trips/${trip.id}`)).json() as Trip;
  expect(saved.activities).toHaveLength(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
