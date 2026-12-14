import { expect, test, type Page } from "@playwright/test";
import type { Trip } from "../../app/types";

// Runs with playwright.ai.config.ts: the real API, with OpenAI and Google Places replaced by tests/ai/fake-providers.py.

async function newTrip(page: Page) {
  expect((await page.request.post("/api/v1/auth/guest")).status()).toBe(201);
  const response = await page.request.post("/api/v1/trips", { data: {
    name: "Lisbon long weekend", destinations: ["Lisbon"], start_date: "2027-05-10", end_date: "2027-05-12",
    timezone: "Europe/Lisbon" } });
  expect(response.status()).toBe(201);
  return await response.json() as Trip;
}

async function stops(page: Page, id: string) {
  const trip = await (await page.request.get("/api/v1/trips/" + id)).json() as Trip;
  return trip.activities.map(stop => `${stop.day} ${stop.place.name}`).sort();
}

/** The assistant panel; on phones the studio shows one panel at a time. */
async function assistant(page: Page) {
  const views = page.getByRole("group", { name: "Studio view" });
  if (await views.isVisible()) await views.getByRole("button", { name: "AI", exact: true }).click();
  const panel = page.getByRole("region", { name: "AI trip assistant" });
  await expect(panel).toBeVisible();
  return panel;
}

async function ask(page: Page, text: string) {
  const panel = await assistant(page);
  await panel.getByLabel("Message the AI assistant").fill(text);
  await panel.getByRole("button", { name: "Send message" }).click();
  return panel;
}

test("finds real places and adds one to a chosen day", async ({ page }) => {
  const trip = await newTrip(page);
  await page.goto(`/trips/${trip.id}/studio`);
  const panel = await ask(page, "Find seafood for lunch");
  const log = panel.getByRole("log", { name: "Conversation" });
  await expect(log.getByText("Two seafood spots near the river.")).toBeVisible();
  await expect(log.getByRole("heading", { name: "Harbour Fish House" })).toBeVisible();
  await expect(log.getByText("4.6")).toBeVisible();
  await log.getByLabel("Day for Harbour Fish House").selectOption("2027-05-11");
  await log.getByRole("button", { name: "Show Harbour Fish House on map" }).click();
  const map = page.getByRole("region", { name: "Interactive map" });
  await expect(map.getByRole("button", { name: "Preview Harbour Fish House suggestion" })).toBeVisible();
  expect(await stops(page, trip.id)).toEqual([]);
  await assistant(page);
  await log.getByRole("listitem").filter({ hasText: "Harbour Fish House" }).getByRole("button", { name: "Add" }).click();
  await expect.poll(() => stops(page, trip.id)).toEqual(["2027-05-11 Harbour Fish House"]);
  // Only a search, so nothing to keep or undo.
  await expect(page.getByRole("region", { name: "Itinerary updated by AI" })).toHaveCount(0);
  const views = page.getByRole("group", { name: "Studio view" });
  if (await views.isVisible()) await views.getByRole("button", { name: "List", exact: true }).click();
  await page.getByRole("button", { name: /Day 2, Tue/ }).click();
  const card = page.getByRole("button", { name: /Harbour Fish House.*Suggested visit/ });
  await expect(card).toContainText("Typical hours: 10:00 AM – 8:00 PM · Google Maps");
  await expect(card).toContainText("Price level: Moderate · Google Maps");
});

test("shows opening-hours, travel and accessible-entrance checks for an AI edit", async ({ page }) => {
  const trip = await newTrip(page);
  await page.goto(`/trips/${trip.id}/studio`);
  const panel = await ask(page, "Plan a step-free evening");
  await panel.getByText(/Schedule checks ·/).click();
  await expect(panel.getByText(/Castle Viewpoint does not fit its opening hours/)).toBeVisible();
  // The second stop started before the first ended plus the walk, so the server moved it instead of warning.
  await expect(panel.getByText(/Moved Old Tram Museum to \d\d:\d\d to leave time to get there/)).toBeVisible();
  await expect(panel.getByText(/no wheelchair-accessible entrance for Castle Viewpoint/)).toBeVisible();
  await expect(panel.getByText(/entrance access is unverified for Old Tram Museum/)).toBeVisible();
});

test("finds alternatives for a selected stop and replaces it in one undoable edit", async ({ page }) => {
  const trip = await newTrip(page);
  const api = `/api/v1/trips/${trip.id}`;
  const added = await page.request.post(api + "/activities", { data: {
    day: "2027-05-11", duration_minutes: 45, start_time: "15:30", revision: trip.revision,
    place: { name: "My first stop", category: "Sightseeing", latitude: 38.7139, longitude: -9.1394 },
  } });
  expect(added.status()).toBe(201);
  await page.goto(`/trips/${trip.id}/studio`);
  await page.getByRole("button", { name: /Day 2, Tue/ }).click();
  await page.getByRole("button", { name: /My first stop.*Suggested visit/ }).click();
  await page.getByRole("button", { name: "Find alternatives" }).click();
  const panel = page.getByRole("region", { name: "AI trip assistant" });
  const replace = panel.getByRole("button", { name: "Replace My first stop with Castle Viewpoint" });
  await expect(replace).toBeVisible();
  expect(await stops(page, trip.id)).toEqual(["2027-05-11 My first stop"]);
  await replace.click();
  const decision = page.getByRole("region", { name: "Itinerary updated by AI" });
  await expect(decision).toContainText("1 change");
  const changed = await (await page.request.get(api)).json() as Trip;
  expect(changed.activities).toHaveLength(1);
  expect(changed.activities[0]).toMatchObject({
    day: "2027-05-11", position: 0, start_time: "15:30:00", duration_minutes: 45, place: { name: "Castle Viewpoint" },
  });
  await decision.getByRole("button", { name: "Return to previous version" }).click();
  await expect.poll(() => stops(page, trip.id)).toEqual(["2027-05-11 My first stop"]);
});

test("plans the trip from the prompt page hand-off and keeps the new version", async ({ page }) => {
  const trip = await newTrip(page);
  // With the outline in hand, the three days are asked for together, not one after another.
  const together = page.waitForRequest(request => request.url().endsWith("/assistant/plan-days") && request.method() === "POST");
  await page.goto(`/trips/${trip.id}/studio?ai=plan`);
  expect((await together).postDataJSON().days.map((item: { day: number }) => item.day)).toEqual([1, 2, 3]);
  const decision = page.getByRole("region", { name: "Itinerary updated by AI" });
  await page.getByRole("button", { name: "Retry day 3" }).click();
  // Only the unfinished day is retried. The outline ran first and
  // numbered the places by area (P1 Castle Viewpoint, P2 Riverside Garden, P3 Old Tram Museum), which the plan reuses.
  await expect(decision).toContainText("1 change", { timeout: 20_000 });
  await expect.poll(() => stops(page, trip.id)).toEqual([
    "2027-05-10 Castle Viewpoint", "2027-05-10 Riverside Garden", "2027-05-11 Old Tram Museum", "2027-05-12 Harbour Fish House"]);
  const log = page.getByRole("log", { name: "Conversation" });
  await expect(log).toContainText("Day 3 of my 3-day trip to Lisbon is still empty.");
  await expect(log.getByRole("heading", { name: "Day 1 · Castle and tram museum" })).toBeVisible();
  await expect(log.getByRole("region", { name: "Afternoon", exact: true })).toContainText("Riverside Garden");
  await expect(log.getByRole("region", { name: "Evening", exact: true })).toContainText("Keep the evening flexible.");
  await expect(log.getByRole("heading", { name: "Day 1 · Old town highlights" })).toBeVisible();
  await expect(log.getByLabel("Day for Old Tram Museum").last()).toHaveValue("2027-05-11");
  await expect(page).not.toHaveURL(/ai=plan/);
  await decision.getByRole("button", { name: "Keep new version" }).click();
  await expect(decision).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("region", { name: "Itinerary updated by AI" })).toHaveCount(0);
  expect(await stops(page, trip.id)).toHaveLength(4);
  // Day 1's two sights are both free on Google Maps, so the day reads as free; never a made-up price.
  await page.goto(`/trips/${trip.id}/studio?day=2027-05-10`);
  await expect(page.locator(".tp-day-cost")).toContainText("Cost level: Free");
  await expect(page.locator(".tp-day-cost")).toContainText("2 stops · Google Maps");
  // Undo affects only the assigned day.
  const panel = await assistant(page);
  await panel.getByRole("button", { name: "Undo day 1" }).click();
  await expect(panel.getByText("undone: back as it was")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Undo day 1" })).toHaveCount(0);
  expect(await stops(page, trip.id)).toEqual(["2027-05-11 Old Tram Museum", "2027-05-12 Harbour Fish House"]);
});

test("selects a unique exact city from the prompt and starts planning with AI", async ({ page }) => {
  await page.goto("/plan/prompt");
  await page.getByLabel("Your trip idea").fill("Plan 4 days in RÓME, Italy from 2027-05-10 to 2027-05-13.");
  await page.getByRole("button", { name: "Review trip brief" }).click();
  await expect(page.getByRole("button", { name: "Remove Rome, Lazio, Italy" })).toBeVisible();
  await expect(page.getByLabel("Time zone for destination 1")).toHaveValue("Europe/Rome");
  await page.getByRole("button", { name: "Plan with AI", exact: true }).click();
  // A trip of several days is laid out first, one area and theme per day, before the days are filled.
  await expect(page.getByRole("heading", { name: /Day 1 · Old town highlights/ })).toBeVisible({ timeout: 20_000 });
  // A reply without visits must not count as a completed day.
  await expect(page.getByRole("button", { name: "Retry day 3" })).toBeVisible({ timeout: 20_000 });
  await expect(page).toHaveURL(/\/trips\/[^/]+\/studio/);
});

test("plans an undated prompt with AI instead of leaving an empty draft", async ({ page }) => {
  await page.goto("/plan/prompt");
  await page.getByLabel("Your trip idea").fill("Plan 4 days in RÓME, Italy in March.");
  await page.getByRole("button", { name: "Review trip brief" }).click();
  await expect(page.getByLabel("Decide exact dates later")).toBeChecked();
  await page.getByRole("button", { name: "Plan with AI", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Day 1 · Old town highlights/ })).toBeVisible({ timeout: 20_000 });
  await expect(page).toHaveURL(/\/trips\/[^/]+\/studio/);
  await expect(page.getByText("Research unavailable")).toHaveCount(0);
});

test("leaves ambiguous cities for the traveller to choose", async ({ page }) => {
  await page.goto("/plan/prompt");
  await page.getByLabel("Your trip idea").fill("Plan 4 days in Valencia from 2027-05-10 to 2027-05-13.");
  await page.getByRole("button", { name: "Review trip brief" }).click();
  const matches = page.getByRole("list", { name: "City matches for destination 1" });
  const spain = matches.getByRole("button", { name: /^Valencia, .*Spain/ });
  await expect(spain).toBeVisible();
  await expect(matches.getByRole("button", { name: /^Valencia, .*Venezuela/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Plan with AI", exact: true })).toBeDisabled();
  await expect(page.getByRole("status").filter({ hasText: "Choose the matching city" })).toBeVisible();
  await spain.click();
  const remove = page.getByRole("button", { name: /^Remove Valencia, .*Spain/ });
  await expect(remove).toBeVisible();
  await remove.click();
  await expect(page.getByRole("button", { name: "Plan with AI", exact: true })).toBeDisabled();
});

test("clears a day on request and returns to the previous version", async ({ page }) => {
  const trip = await newTrip(page);
  const added = await page.request.post(`/api/v1/trips/${trip.id}/activities`, { data: {
    revision: trip.revision, day: "2027-05-10", place: { name: "Tram 28 ride", category: "Sightseeing" }, duration_minutes: 60 } });
  expect(added.status()).toBe(201);
  await page.goto(`/trips/${trip.id}/studio`);
  await ask(page, "Please clear day 1");
  const decision = page.getByRole("region", { name: "Itinerary updated by AI" });
  await expect(decision).toContainText("1 change");
  await expect.poll(() => stops(page, trip.id)).toEqual([]);
  await decision.getByRole("button", { name: "Return to previous version" }).click();
  await expect(decision).toHaveCount(0);
  await expect.poll(() => stops(page, trip.id)).toEqual(["2027-05-10 Tram 28 ride"]);
  await expect(page.getByText("Previous version restored", { exact: true })).toBeVisible();
  await expect(page.getByText("1 change undone: previous version restored")).toBeVisible();
});

async function plannedTrip(page: Page) {
  const trip = await newTrip(page);
  let revision = trip.revision;
  for (const name of ["Tram 28 ride", "Alfama walk"]) {
    const added = await page.request.post(`/api/v1/trips/${trip.id}/activities`, { data: {
      revision, day: "2027-05-10", place: { name, category: "Sightseeing" }, duration_minutes: 60 } });
    expect(added.status()).toBe(201);
    revision = (await added.json()).revision ?? revision + 1;
  }
  return trip;
}

test("holds a change to an already planned day for review, and keeps the current plan when asked", async ({ page }) => {
  const trip = await plannedTrip(page);
  await page.goto(`/trips/${trip.id}/studio`);
  const panel = await ask(page, "Please clear day 1");
  const review = page.getByRole("region", { name: "Review the AI's changes" });
  await expect(review).toContainText("2 stops removed");
  await expect(review).toContainText("Your itinerary stays as it is until you apply them.");
  const day = panel.getByRole("region", { name: "Changes on day 1" });
  await expect(day).toContainText("Removed Tram 28 ride");
  await expect(day).toContainText("Removed Alfama walk");
  // Nothing on the trip changed while it waits: anyone else on it still sees both stops.
  expect(await stops(page, trip.id)).toEqual(["2027-05-10 Alfama walk", "2027-05-10 Tram 28 ride"]);
  await review.getByRole("button", { name: "Refine" }).click();
  await expect(panel.getByLabel("Message the AI assistant")).toHaveValue("In this proposal, ");
  await expect(panel.getByLabel("Message the AI assistant")).toBeFocused();
  await review.getByRole("button", { name: "Keep my current plan" }).click();
  await expect(review).toHaveCount(0);
  await expect(panel.getByText("proposed, not applied")).toBeVisible();
  expect(await stops(page, trip.id)).toEqual(["2027-05-10 Alfama walk", "2027-05-10 Tram 28 ride"]);
});

test("shows the stops a held change would add on the map before it is applied", async ({ page }) => {
  const trip = await plannedTrip(page);
  await page.goto(`/trips/${trip.id}/studio`);
  await ask(page, "Please swap day 1 for sights");
  const review = page.getByRole("region", { name: "Review the AI's changes" });
  await expect(review).toContainText("Your itinerary stays as it is until you apply them.");
  const view = page.getByRole("group", { name: "Studio view" });
  if (await view.isVisible()) await view.getByRole("button", { name: "Map", exact: true }).click();
  const note = page.locator(".tp-map-proposed");
  await expect(note).toContainText("2 proposed stops shown as pins");
  await expect(note).toContainText("The dashed line shows the proposed order.");
  const comparison = page.getByRole("region", {name:"Compare itinerary"});
  await expect(page.getByRole("button", {name:/Proposed day 1, stop 1:/})).toBeVisible();
  await comparison.getByRole("button", {name:"Current"}).click();
  await expect(note).toHaveCount(0);
  await comparison.getByRole("button", {name:"Proposed"}).click();
  await expect(note).toBeVisible();
  await comparison.getByRole("button", {name:"Return to review"}).click();
  await expect(review).toBeFocused();
  await expect(page.getByText(/Awaiting your approval/)).toBeVisible();
  await expect(page.getByText(/Day 1 is all sights now/)).toHaveCount(0);
  const order = page.getByRole("list", { name: "Visit order" });
  await expect(order.getByRole("listitem").first()).toContainText("Old Tram Museum");
  await order.getByRole("button", { name: /Show Castle Viewpoint/ }).click();
  await expect(page.getByRole("button", { name: /Proposed day 1, stop 2: Castle/ })).toHaveAttribute("aria-pressed", "true");
  await comparison.getByRole("button", { name: "Current" }).click();
  await expect(page.locator(".map-idea-card")).toHaveCount(0);
  await page.getByText("2 visits need a location").click();
  await expect(page.getByText("0 of 2 saved visits shown on the map")).toBeVisible();
  await page.getByText("2 visits need a location").click();
  await comparison.getByRole("button", { name: "Return to review" }).click();
  expect(await stops(page, trip.id)).toEqual(["2027-05-10 Alfama walk", "2027-05-10 Tram 28 ride"]);
  if (await view.isVisible()) await view.getByRole("button", { name: "AI", exact: true }).click();
  await review.getByRole("button", { name: "Keep my current plan" }).click();
  await expect(note).toHaveCount(0);
});

test("applies a held change when asked", async ({ page }) => {
  const trip = await plannedTrip(page);
  await page.goto(`/trips/${trip.id}/studio`);
  await ask(page, "Please clear day 1");
  const review = page.getByRole("region", { name: "Review the AI's changes" });
  await review.getByRole("button", { name: "Apply changes" }).click();
  await expect(review).toHaveCount(0);
  await expect.poll(() => stops(page, trip.id)).toEqual([]);
  await expect(page.getByRole("region", { name: "Itinerary updated by AI" })).toBeVisible();
});

test("keeps an AI-planned day in order when estimates find no real saving and restores it in one undo", async ({ page }) => {
  const trip = await newTrip(page);
  await page.goto(`/trips/${trip.id}/studio`);
  const panel = await ask(page, "Plan a zigzag day");
  // The stops are about 500 m apart, so free straight-line estimates find no 10-minute saving to reorder for.
  await expect(panel.getByText("Added Riverside Garden to day 1")).toBeVisible();
  await expect(panel.getByText(/Reordered day/)).toHaveCount(0);
  await expect.poll(async () => {
    const saved = await (await page.request.get(`/api/v1/trips/${trip.id}`)).json() as Trip;
    return saved.activities.map(stop => [stop.place.name, stop.start_time]);
  // A viewpoint at 09:00 is moved to the hour before sunset (Lisbon, May), without a model round to ask for it.
  }).toEqual([["Old Tram Museum", "12:00:00"], ["Riverside Garden", "15:00:00"], ["Castle Viewpoint", "19:20:00"]]);
  await expect(panel.getByText("Moved Castle Viewpoint to 19:20 to catch the sunset view")).toBeVisible();

  const decision = page.getByRole("region", { name: "Itinerary updated by AI" });
  await decision.getByRole("button", { name: "Return to previous version" }).click();
  await expect(decision).toHaveCount(0);
  await expect.poll(() => stops(page, trip.id)).toEqual([]);
});

test("shows real walking and transit times between stops, with directions", async ({ page }) => {
  const trip = await newTrip(page);
  let revision = trip.revision;
  for (const [name, latitude, longitude] of [["Castle", 38.7139, -9.1335], ["Cathedral", 38.7100, -9.1360], ["Belem Tower", 38.6916, -9.2160]] as const) {
    const added = await page.request.post(`/api/v1/trips/${trip.id}/activities`, { data: {
      revision, day: "2027-05-10", place: { name, category: "Sightseeing", latitude, longitude }, duration_minutes: 60 } });
    expect(added.status()).toBe(201);
    revision = (await added.json() as Trip).revision;
  }
  await page.goto(`/trips/${trip.id}/studio`);
  const walk = page.locator(".tp-leg[data-mode=walk]");
  await expect(walk).toContainText("7 min walk");
  await expect(walk).toContainText("Google Maps");
  const ride = page.locator(".tp-leg[data-mode=transit]");
  await expect(ride).toContainText("18 min by transit");
  await expect(ride).toContainText("Tram 28");
  await expect(ride.getByRole("link", { name: "Directions" })).toHaveAttribute("href", /google\.com\/maps\/dir\/.*travelmode=transit/);
  // Each part of the ride, as text: Google route lines are never drawn on the OpenStreetMap map.
  const steps = ride.getByRole("list", { name: "Transit steps" });
  await expect(steps.getByRole("listitem")).toHaveText(["Walk 4 min", "Tram 28 from Sé to Estrela 9 stops towards Campo Ourique · 12 min", "Walk 2 min"]);
  // No browser key for the Maps Embed API on this server, so no embedded route map.
  await expect(ride.getByRole("button", { name: "Show route map" })).toHaveCount(0);
});

test("shows a daily limit notice alongside fallback travel estimates", async ({ page }) => {
  const trip = await newTrip(page);
  let revision = trip.revision;
  for (const [name, latitude] of [["Castle", 38.7139], ["Cathedral", 38.7100]] as const) {
    const added = await page.request.post(`/api/v1/trips/${trip.id}/activities`, { data: {
      revision, day: trip.start_date, duration_minutes: 60,
      place: { name, category: "Sightseeing", latitude, longitude: -9.1335 },
    } });
    expect(added.status()).toBe(201);
    revision = (await added.json() as Trip).revision;
  }
  let detail = "Live travel times are paused until tomorrow (daily limit reached).";
  await page.route(`**/api/v1/trips/${trip.id}/day-routes?*`, route => route.fulfill({ status: 503, json: { detail } }));
  await page.goto(`/trips/${trip.id}/studio`);
  const note = page.getByText("Live travel times paused until tomorrow. Showing estimates.", { exact: true });
  await expect(note).toBeVisible();
  await expect(page.locator(".tp-leg")).toContainText("estimate");

  detail = "Travel times are temporarily unavailable. Try again in a moment.";
  await Promise.all([page.waitForResponse(response => response.url().includes("/day-routes?")), page.reload()]);
  await expect(page.locator(".tp-leg")).toContainText("estimate");
  await expect(note).toHaveCount(0);
});

test("copies an Explore trip and lets the AI plan it around the guide's highlights", async ({ page }) => {
  await page.goto("/explore/trips/rome");
  await page.getByRole("button", { name: "Plan my dates" }).click();
  await page.getByLabel("Start date").fill("2027-05-10");
  await page.getByLabel("Travelers").fill("4");
  await expect(page.getByText(/Ends 2027-05-12/)).toBeVisible();
  await page.getByRole("button", { name: "Plan with AI" }).click();
  await expect(page).toHaveURL(/\/trips\/[^/]+\/studio/);
  const log = page.getByRole("log", { name: "Conversation" });
  await expect(log).toContainText("Build each day around this outline and keep its highlights: Day 1, Ancient Rome: Colosseum and Roman Forum.");
  await expect(page.getByRole("button", { name: "Retry day 3" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Retry day 1" })).toHaveCount(0);
});

test("shows MET Norway's forecast for each day it covers, in the day header", async ({ page }) => {
  expect((await page.request.post("/api/v1/auth/guest")).status()).toBe(201);
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const created = await page.request.post("/api/v1/trips", { data: {
    name: "Lisbon this week", destinations: ["Lisbon"], start_date: day(1), end_date: day(3), timezone: "Europe/Lisbon" } });
  expect(created.status()).toBe(201);
  const trip = await created.json() as Trip;
  await page.goto(`/trips/${trip.id}/studio?day=${day(2)}`);
  const forecast = page.locator(".tp-day-weather");
  await expect(forecast).toHaveText("18 °C · Dry, 8 am to 8 pm · MET Norway");
  await expect(forecast.getByRole("link", { name: "MET Norway" })).toHaveAttribute("href", "https://www.met.no/en");
});

test("trip mode shows the forecast for whichever city the trip is in, not only Lisbon", async ({ page }) => {
  expect((await page.request.post("/api/v1/auth/guest")).status()).toBe(201);
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const created = await page.request.post("/api/v1/trips", { data: {
    name: "Paris this week", destinations: ["Paris"], start_date: day(1), end_date: day(2), timezone: "Europe/Paris" } });
  expect(created.status()).toBe(201);
  const trip = await created.json() as Trip;
  await page.goto(`/trips/${trip.id}/today?day=${day(2)}`);
  const forecast = page.locator(".trip-forecast");
  await expect(forecast).toContainText("Paris forecast · 18 °C");
  await expect(forecast).toContainText("Dry between 8 am and 8 pm.");
  await expect(forecast.getByRole("link", { name: "MET Norway" })).toBeVisible();
});

test("offers to swap a rainy day full of outdoor stops with a dry day, in one undoable edit", async ({ page }) => {
  expect((await page.request.post("/api/v1/auth/guest")).status()).toBe(201);
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const created = await page.request.post("/api/v1/trips", { data: {
    name: "Lisbon rain test", destinations: ["Lisbon"], start_date: day(2), end_date: day(4), timezone: "Europe/Lisbon" } });
  let trip = await created.json() as Trip;
  for (const [date, name, category, start] of [[day(3), "Estrela Garden", "Nature", "10:00"], [day(3), "Monsanto Park", "Nature", "14:00"],
    [day(2), "Tile Museum", "Culture", "11:00"]] as const) {
    const added = await page.request.post(`/api/v1/trips/${trip.id}/activities`, { data: { day: date, duration_minutes: 90,
      start_time: start, notes: "", locked: false, revision: trip.revision, place: { name, category } } });
    expect(added.status()).toBe(201);
    trip = await added.json() as Trip;
  }
  await page.goto(`/trips/${trip.id}/studio?day=${day(3)}`);
  const note = page.locator(".tp-day-rain");
  await expect(note).toContainText("Rain is likely and 2 stops are outdoors.");
  await note.getByRole("button", { name: /^Swap with .* \(dry\)$/ }).click();
  await expect(note).toHaveCount(0);
  const after = await (await page.request.get(`/api/v1/trips/${trip.id}`)).json() as Trip;
  const days = Object.fromEntries(after.activities.map(stop => [stop.place.name, stop.day]));
  expect(days).toEqual({ "Estrela Garden": day(2), "Monsanto Park": day(2), "Tile Museum": day(3) });
  await page.getByRole("button", { name: "Undo edit" }).click();
  await expect.poll(async () => ((await (await page.request.get(`/api/v1/trips/${trip.id}`)).json()) as Trip).activities
    .filter(stop => stop.day === day(3)).map(stop => stop.place.name).sort()).toEqual(["Estrela Garden", "Monsanto Park"]);
  // The forecast also gives a short packing list, in the overview and in trip mode.
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  const packing = page.getByRole("region", { name: "Packing from the forecast" });
  await expect(packing).toContainText("Rain on 1 of 3 forecast days: pack an umbrella or a rain jacket.");
  await page.goto(`/trips/${trip.id}/today?day=${day(2)}`);
  await expect(page.getByRole("region", { name: "Packing from the forecast" })).toContainText("Rain on 1 of 3 forecast days");
});

test("trip mode says when to leave for the next stop, with Google's travel time and a directions link", async ({ page }) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Lisbon", year: "numeric", month: "2-digit",
    day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date()).map(part => [part.type, part.value]));
  const hour = Number(parts.hour);
  test.skip(hour < 3 || hour >= 21, "Needs a stop earlier today and one later today in Lisbon.");
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  const at = (offset: number) => `${String(hour + offset).padStart(2, "0")}:00`;
  expect((await page.request.post("/api/v1/auth/guest")).status()).toBe(201);
  let trip = await (await page.request.post("/api/v1/trips", { data: {
    name: "Lisbon today", destinations: ["Lisbon"], start_date: today, end_date: today, timezone: "Europe/Lisbon" } })).json() as Trip;
  for (const [name, start, latitude, longitude] of [["Tile Museum", at(-2), 38.7247, -9.1135], ["Alfama Lookout", at(2), 38.7116, -9.1302]] as const) {
    const added = await page.request.post(`/api/v1/trips/${trip.id}/activities`, { data: { day: today, duration_minutes: 60,
      start_time: start, notes: "", locked: false, revision: trip.revision, place: { name, category: "Sightseeing", latitude, longitude } } });
    expect(added.status()).toBe(201);
    trip = await added.json() as Trip;
  }
  await page.goto(`/trips/${trip.id}/today`);
  const leave = page.locator(".leave-by");
  await expect(leave).toContainText(/^Leave Tile Museum by \d\d:\d\d · \d+ min (walk|by transit|drive) · Google Maps$/);
  await expect(leave.getByRole("link", { name: "Google Maps" })).toHaveAttribute("href", /google\.com\/maps/);
});

test("finds live places in the Ideas search, adds one to the day, and asks the AI about another", async ({ page }) => {
  const trip = await newTrip(page);
  await page.goto(`/trips/${trip.id}/studio`);
  const views = page.getByRole("group", { name: "Studio view" });
  if (await views.isVisible()) await views.getByRole("button", { name: "List", exact: true }).click();
  const editor = page.getByRole("region", { name: "Itinerary editor" });
  await editor.getByRole("group", { name: "Itinerary panel" }).getByRole("button", { name: "Ideas", exact: true }).click();
  await editor.getByText("Explore places", { exact: true }).click();
  const cards = editor.locator(".studio-discovery").first();
  await cards.getByLabel("Search places").fill("viewpoints");
  await cards.getByRole("button", { name: "Search", exact: true }).click();
  const first = cards.locator("li").first();
  await expect(first.getByText(/Google Maps · \d\.\d/)).toBeVisible();
  await expect(first.getByRole("link", { name: "Google Maps" })).toHaveAttribute("href", /google/);
  const name = (await first.locator("strong").textContent())!;
  await first.getByRole("button", { name: `Add to day: ${name}` }).click();
  await expect.poll(() => stops(page, trip.id)).toEqual([`2027-05-10 ${name}`]);

  await editor.getByRole("group", { name: "Itinerary panel" }).getByRole("button", { name: "Ideas", exact: true }).click();
  const again = editor.locator(".studio-discovery").first();
  if (!await again.getByLabel("Search places").isVisible()) await editor.getByText("Explore places", { exact: true }).click();
  await again.getByLabel("Search places").fill("viewpoints");
  await again.getByRole("button", { name: "Search", exact: true }).click();
  const other = again.locator("li").filter({ hasNotText: name }).first();
  const otherName = (await other.locator("strong").textContent())!;
  await other.getByRole("button", { name: `Ask AI about ${otherName}` }).click();
  await expect(page.getByRole("region", { name: "AI trip assistant" }).getByText(`Does ${otherName} fit day 1?`, { exact: false })).toBeVisible();
});

test("a truncated stream restores the question after reconciliation", async ({page}) => {
  const trip = await newTrip(page);
  await page.goto(`/trips/${trip.id}/studio`);
  await page.route("**/assistant/messages", route => route.fulfill({body: JSON.stringify({type:"step",label:"Working"}) + "\n"}));
  const panel = await ask(page, "Move lunch later");
  await expect(panel.getByRole("alert")).toContainText("interrupted");
  await expect(panel.getByLabel("Message the AI assistant")).toHaveValue("Move lunch later");
  expect(await stops(page,trip.id)).toEqual([]);
});


test("returning to a guide restores the party and dates without silently generating", async ({ page }) => {
  const keys: string[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && request.url().endsWith("/trips/from-brief")) keys.push(request.postDataJSON().request_key);
  });
  await page.goto("/explore/trips/rome");
  await page.getByRole("button", { name: "Plan my dates" }).click();
  await page.getByLabel("Start date").fill("2027-12-10");
  await page.getByLabel("Travelers").fill("4");
  await page.route("**/api/v1/auth/guest", route => route.fulfill({ status: 401, json: { detail: "Sign in" } }));
  await page.getByRole("button", { name: "Plan with AI" }).click();
  await page.getByRole("link", { name: "Sign in to copy" }).click();
  const login = page.getByRole("dialog");
  await login.getByRole("button", { name: "Create an account" }).first().click();
  await login.getByLabel("Email").fill(crypto.randomUUID() + "@example.com");
  await login.getByLabel("Password", { exact: true }).fill("only-for-tests");
  await login.getByRole("button", { name: "Create account", exact: true }).click();
  await expect(page.getByLabel("Start date")).toHaveValue("2027-12-10");
  await expect(page.getByLabel("Travelers")).toHaveValue("4");
  await expect(page.getByRole("button", { name: "Plan with AI" })).toBeEnabled();
  expect(keys).toHaveLength(1);
  const created = page.waitForResponse(response => response.url().endsWith("/trips/from-brief") && response.ok());
  await page.getByRole("button", { name: "Plan with AI" }).click();
  expect((await (await created).json()).start_date).toBe("2027-12-10");
  expect(keys).toEqual([keys[0], keys[0]]);
  expect(keys[0]).toBeTruthy();
});


test("retry after commit replays the same assistant result", async ({ page }) => {
  const trip = await newTrip(page);
  await page.goto(`/trips/${trip.id}/studio`);
  const keys: string[] = [];
  await page.route("**/assistant/messages", async route => {
    keys.push(route.request().postDataJSON().request_key);
    const response = await route.fetch();
    if (keys.length === 1) await route.fulfill({ status: 200, body: '{"type":"step","label":"Saving"}\n' });
    else {
      expect(await response.text()).toContain('"replayed": true');
      await route.fulfill({ response });
    }
  });
  const panel = await ask(page, "Plan a zigzag day");
  await expect(panel.getByRole("alert")).toContainText("interrupted");
  const before = await stops(page, trip.id);
  expect(before.length).toBeGreaterThan(0);
  await panel.getByRole("button", { name: "Send message" }).click();
  await expect.poll(() => keys.length).toBe(2);
  await expect(panel.getByLabel("Message the AI assistant")).toBeEnabled();
  expect(keys[0]).toBe(keys[1]);
  expect(await stops(page, trip.id)).toEqual(before);
  const history = await (await page.request.get(`/api/v1/trips/${trip.id}/assistant`)).json();
  expect(history.messages).toHaveLength(2);
});

test("unavailable schedule run never selects an unrelated result", async ({ page }) => {
  const trip = await newTrip(page);
  await page.route("**/planning-runs", route => route.fulfill({ json: [
    { id: "other", prompt: "Unrelated result", state: "complete", revision: 1, day: trip.start_date },
  ] }));
  await page.goto(`/trips/${trip.id}/planning?run=missing`);
  await expect(page.getByText(/This schedule review is unavailable/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Unrelated result" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Approve and apply" })).toHaveCount(0);
});


test("a linked older review shows only the requested day and marks stale results", async ({ page }) => {
  const trip = await newTrip(page);
  await page.route("**/planning-runs", route => route.fulfill({ json: [] }));
  await page.route("**/planning-runs/older", route => route.fulfill({ json: {
    id: "older", prompt: "Check the second day", state: "review", revision: -1, day: "2027-05-11",
  } }));
  await page.goto(`/trips/${trip.id}/planning?run=older`);
  await expect(page.getByRole("heading", { name: "Check the second day" })).toBeVisible();
  await expect(page.getByText("Run older", { exact: true })).toBeVisible();
  await expect(page.getByText(/Earlier version/).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to itinerary" })).toHaveAttribute("href", /day=2027-05-11/);
  await expect(page.getByRole("button", { name: "Approve and apply" })).toHaveCount(0);
});
