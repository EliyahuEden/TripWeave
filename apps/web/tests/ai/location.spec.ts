import { expect, test, type Page } from "@playwright/test";
import type { Trip } from "../../app/types";

// Visits without coordinates can be given a place from the map, one confirmed match at a time.

async function tripWithUnmapped(page: Page) {
  expect((await page.request.post("/api/v1/auth/guest")).status()).toBe(201);
  let trip = await (await page.request.post("/api/v1/trips", { data: {
    name: "Lisbon long weekend", destinations: ["Lisbon"], start_date: "2027-05-10", end_date: "2027-05-12",
    timezone: "Europe/Lisbon" } })).json() as Trip;
  for (const [name, start_time] of [["Alfama walk", "10:00"], ["Tram ride", "14:00"]]) {
    trip = await (await page.request.post(`/api/v1/trips/${trip.id}/activities`, { data: {
      revision: trip.revision, day: "2027-05-10", start_time, duration_minutes: 60, notes: "Bring water", locked: true,
      place: { name, category: "Sightseeing" } } })).json() as Trip;
  }
  return trip;
}

const read = async (page: Page, id: string) => await (await page.request.get("/api/v1/trips/" + id)).json() as Trip;

async function openMap(page: Page, id: string) {
  await page.goto(`/trips/${id}/studio`);
  const views = page.getByRole("group", { name: "Studio view" });
  await expect(page.getByRole("region", { name: "AI trip assistant" })).toBeAttached();
  if (await views.isVisible()) await views.getByRole("button", { name: "Map", exact: true }).click();
}

test("leads with unmapped visits, and adds a confirmed place without changing the visit", async ({ page }) => {
  const trip = await tripWithUnmapped(page);
  await openMap(page, trip.id);
  const lead = page.getByRole("region", { name: "Locations needed" });
  await expect(lead).toContainText("0 of 2 saved visits shown on the map");
  await expect(lead.getByText("Alfama walk")).toBeInViewport();

  const opener = lead.getByRole("button", { name: "Find a location for Alfama walk" });
  await opener.focus();
  await page.keyboard.press("Enter");
  await expect(lead.getByRole("heading", { name: "Find Alfama walk" })).toBeFocused();
  await lead.getByRole("button", { name: "Search" }).click();
  const matches = lead.getByRole("list", { name: "Matches near Lisbon" });
  await matches.getByRole("button", { name: /Riverside Garden/ }).click();
  await expect(lead.getByRole("heading", { name: "Use this place for Alfama walk?" })).toBeFocused();
  // Backing out saves nothing and returns the keyboard to where it was.
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
  expect((await read(page, trip.id)).revision).toBe(trip.revision);

  await opener.click();
  await lead.getByRole("button", { name: "Search" }).click();
  await matches.getByRole("button", { name: /Riverside Garden/ }).click();
  await lead.getByRole("button", { name: "Use this location" }).click();
  // One visit is mapped now: the map is back, with its credit, and the other visit is still listed.
  await expect(lead).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Show Alfama walk on itinerary/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /OpenStreetMap/ }).first()).toBeVisible();
  await expect(page.getByText("1 visit needs a location")).toBeVisible();

  const [before, after] = [trip, await read(page, trip.id)].map(value => value.activities.find(a => a.place.name === "Alfama walk")!);
  expect(after).toMatchObject({ id: before.id, start_time: before.start_time, duration_minutes: 60, notes: "Bring water", locked: true });
  expect(after.place.latitude).not.toBeNull();
  await page.reload();
  await openMap(page, trip.id);
  await expect(page.getByRole("button", { name: /Show Alfama walk on itinerary/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test("asks again when the trip changed while choosing", async ({ page }) => {
  const trip = await tripWithUnmapped(page);
  await openMap(page, trip.id);
  const lead = page.getByRole("region", { name: "Locations needed" });
  await lead.getByRole("button", { name: "Find a location for Tram ride" }).click();
  await lead.getByRole("button", { name: "Search" }).click();
  await lead.getByRole("list", { name: "Matches near Lisbon" }).getByRole("button").first().click();
  await page.request.post(`/api/v1/trips/${trip.id}/activities`, { data: {
    revision: trip.revision, day: "2027-05-11", duration_minutes: 30, place: { name: "Added elsewhere" } } });
  await lead.getByRole("button", { name: "Use this location" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Your trip changed" })).toBeVisible();
  expect((await read(page, trip.id)).activities.every(activity => activity.place.latitude === null)).toBe(true);
});

test("a viewer sees which visits are unmapped but cannot change them", async ({ page }) => {
  const trip = await tripWithUnmapped(page);
  await page.route(`**/api/v1/trips/${trip.id}`, async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), role: "viewer" } });
  });
  await openMap(page, trip.id);
  const lead = page.getByRole("region", { name: "Locations needed" });
  await expect(lead.getByRole("button", { name: "View Tram ride in itinerary" })).toBeVisible();
  await expect(lead.getByRole("button", { name: /Find a location/ })).toHaveCount(0);
});
