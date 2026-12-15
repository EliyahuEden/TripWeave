import { expect, test } from "@playwright/test";
import { showView } from "./studio-tools";
import type { Trip } from "../app/types";

test("pins for places a few metres apart stay tappable on the local map", async ({ page }) => {
  await page.route("**/tiles.openfreemap.org/**", route => route.abort());
  expect((await page.request.post("/api/v1/auth/guest")).status()).toBe(201);
  let trip = await (await page.request.post("/api/v1/trips", { data: {
    name: "Lisbon", destinations: ["Lisbon"], start_date: "2027-05-10", end_date: "2027-05-11", timezone: "Europe/Lisbon" } })).json() as Trip;
  for (const [name, latitude, longitude, start_time] of [["A", 38.7139, -9.1394, "10:00"], ["B", 38.71392, -9.13941, "11:30"], ["C", 38.71388, -9.13938, "13:00"], ["D", 38.7223, -9.1393, "15:00"]] as const)
    trip = await (await page.request.post(`/api/v1/trips/${trip.id}/activities`, { data: {
      revision: trip.revision, day: "2027-05-10", start_time, duration_minutes: 60, place: { name, category: "Nature", latitude, longitude } } })).json() as Trip;
  await page.goto(`/trips/${trip.id}/studio`);
  await showView(page, "Map");
  const pins = page.locator(".map-pin");
  await expect(pins).toHaveCount(4);
  const centres = await pins.evaluateAll(items => items.map(item => { const box = item.getBoundingClientRect(); return [box.x + box.width / 2, box.y + box.height / 2]; }));
  for (let first = 0; first < centres.length; first++) for (let second = first + 1; second < centres.length; second++)
    expect(Math.hypot(centres[first][0] - centres[second][0], centres[first][1] - centres[second][1])).toBeGreaterThanOrEqual(24);
});
