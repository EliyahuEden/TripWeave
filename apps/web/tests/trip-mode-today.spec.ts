import { expect, test, type Page } from "@playwright/test";
import type { Trip } from "../app/types";

// A one-day Lisbon trip for today, with stops one and three hours from now, so trip mode treats them as upcoming.
async function today(page: Page, extra: { name: string; offset: number; locked?: boolean }[] = []) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Lisbon", year: "numeric", month: "2-digit",
    day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date()).map(part => [part.type, part.value]));
  const hour = Number(parts.hour);
  test.skip(hour >= 19, "Needs room later today in Lisbon.");
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  expect((await page.request.post("/api/v1/auth/guest")).status()).toBe(201);
  let trip = await (await page.request.post("/api/v1/trips", { data: {
    name: "Lisbon today", destinations: ["Lisbon"], start_date: date, end_date: date, timezone: "Europe/Lisbon" } })).json() as Trip;
  for (const stop of [{ name: "Tile Museum", offset: 1 }, { name: "Time Out Market", offset: 3 }, ...extra]) {
    const added = await page.request.post(`/api/v1/trips/${trip.id}/activities`, { data: { day: date, duration_minutes: 60,
      start_time: `${String(hour + stop.offset).padStart(2, "0")}:00`, notes: "", locked: stop.locked ?? false, revision: trip.revision,
      place: { name: stop.name, category: "Sightseeing" } } });
    expect(added.status()).toBe(201);
    trip = await added.json() as Trip;
  }
  return { trip, hour };
}

const clock = (hour: number, minutes = 0) => `${String(hour).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;

test("running late moves the rest of today, keeps bookings, and can be undone", async ({ page }) => {
  const { trip, hour } = await today(page, [{ name: "Fado booking", offset: 4, locked: true }]);
  await page.goto(`/trips/${trip.id}/today`);
  const late = page.getByRole("group", { name: "Running late" });
  await late.getByRole("button", { name: "+30 min" }).click();
  await expect(page.locator(".running-late [role=status]")).toHaveText(/^Moved 2 stops 30 min later\. 1 locked stop keeps its time\./);
  await expect(page.locator(".next-stop-heading time")).toHaveText(clock(hour + 1, 30));
  const list = page.locator(".access-list").first();
  await expect(list).toContainText(`${clock(hour + 3, 30)} · Time Out Market`);
  await expect(list).toContainText(`${clock(hour + 4)} · Fado booking`);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".next-stop-heading time")).toHaveText(clock(hour + 1));
  await expect(late).toBeVisible();
});

test("ticking off a stop moves trip mode on to the next one, and is kept on this device", async ({ page }) => {
  const { trip, hour } = await today(page);
  await page.goto(`/trips/${trip.id}/today`);
  await expect(page.locator(".next-stop-heading strong")).toHaveText("Tile Museum");
  await page.getByRole("button", { name: "Done at Tile Museum" }).first().click();
  await expect(page.locator(".next-stop-heading strong")).toHaveText("Time Out Market");
  await expect(page.locator(".next-stop-heading time")).toHaveText(clock(hour + 3));
  const tick = page.locator(".access-list .done-toggle", { has: page.locator("svg") }).first();
  await expect(tick).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(page.locator(".next-stop-heading strong")).toHaveText("Time Out Market");
  await page.getByRole("button", { name: "Done at Tile Museum" }).click();
  await expect(page.locator(".next-stop-heading strong")).toHaveText("Tile Museum");
});
