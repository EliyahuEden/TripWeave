import { expect, test } from "@playwright/test";
import type { Trip } from "../../app/types";

async function twoDayTrip(page: import("@playwright/test").Page) {
  expect((await page.request.post("/api/v1/auth/guest")).status()).toBe(201);
  let trip = await (await page.request.post("/api/v1/trips", { data: {
    name: "Lisbon weekend", destinations: ["Lisbon"], start_date: "2027-05-10", end_date: "2027-05-12", timezone: "Europe/Lisbon" } })).json() as Trip;
  for (const day of ["2027-05-10", "2027-05-11"]) for (const [start_time, name] of [["10:00", "Garden"], ["14:00", "Tower"]])
    trip = await (await page.request.post(`/api/v1/trips/${trip.id}/activities`, { data: {
      revision: trip.revision, day, start_time, duration_minutes: 60, place: { name: `${name} ${day}`, category: "Nature", latitude: 38.71, longitude: -9.14 } } })).json() as Trip;
  return trip;
}

async function openAssistant(page: import("@playwright/test").Page, tripId: string) {
  await page.goto(`/trips/${tripId}/studio`);
  const view = page.getByRole("group", { name: "Studio view" }).getByRole("button", { name: "AI", exact: true });
  if (await view.isVisible()) await view.click();
  return page.getByRole("region", { name: "AI trip assistant" });
}

test("one stop of a held proposal can be left out", async ({ page }) => {
  const trip = await twoDayTrip(page);
  const panel = await openAssistant(page, trip.id);
  await panel.getByLabel("Message the AI assistant").fill("Clear days 1 and 2");
  await panel.getByRole("button", { name: "Send message" }).click();
  await panel.getByText("Review these changes").waitFor({ timeout: 20000 });
  const stop = panel.getByRole("region", { name: "Changes on day 1" }).getByRole("listitem").filter({ hasText: "Tower 2027-05-10" });
  await stop.getByLabel("Remove").uncheck();
  await panel.getByRole("button", { name: "Apply changes" }).click();
  await expect.poll(async () => ((await (await page.request.get("/api/v1/trips/" + trip.id)).json()) as Trip).activities.map(a => a.place.name))
    .toEqual(["Tower 2027-05-10"]);
});

test("with the AI on, the studio keeps one place to ask for a plan", async ({ page }) => {
  const trip = await twoDayTrip(page);
  await openAssistant(page, trip.id);
  await expect(page.locator("details.tp-more-tools > summary")).toHaveText("Schedule check");
  await expect(page.getByRole("button", { name: "Run planner" })).toHaveCount(0);
  await expect(page.getByText("Draft trip days")).toHaveCount(0);
});
