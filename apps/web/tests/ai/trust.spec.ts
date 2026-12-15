import { expect, test, type Page } from "@playwright/test";
import type { Trip } from "../../app/types";

// The traveller stays in control of the assistant. Runs with playwright.ai.config.ts.

async function openStudio(page: Page) {
  expect((await page.request.post("/api/v1/auth/guest")).status()).toBe(201);
  const trip = await (await page.request.post("/api/v1/trips", { data: {
    name: "Lisbon weekend", destinations: ["Lisbon"], start_date: "2027-05-10", end_date: "2027-05-12", timezone: "Europe/Lisbon" } })).json() as Trip;
  await page.goto(`/trips/${trip.id}/studio`);
  const view = page.getByRole("group", { name: "Studio view" }).getByRole("button", { name: "AI", exact: true });
  if (await view.isVisible()) await view.click();
  return page.getByRole("region", { name: "AI trip assistant" });
}

async function ask(panel: ReturnType<Page["getByRole"]>, text: string) {
  await panel.getByLabel("Message the AI assistant").fill(text);
  await panel.getByRole("button", { name: "Send message" }).click();
}

test("a running request can be stopped and asked again", async ({ page }) => {
  const panel = await openStudio(page);
  await page.route("**/assistant/messages", () => { /* never answers */ });
  await ask(panel, "Find seafood for lunch");
  await panel.getByRole("button", { name: "Stop" }).click();
  await expect(panel.getByRole("alert")).toContainText("Stopped. Anything already saved is kept.");
  await expect(panel.getByLabel("Message the AI assistant")).toHaveValue("Find seafood for lunch");
  await page.unroute("**/assistant/messages");
  await panel.getByRole("button", { name: "Send message" }).click();
  await expect(panel.getByText("Two seafood spots near the river.")).toBeVisible();
});

test("Stop halts the work on the server and keeps what was saved", async ({ page }) => {
  const panel = await openStudio(page);
  const trip = page.url().split("/trips/")[1].split("/")[0];
  const stops = async () => (await (await page.request.get("/api/v1/trips/" + trip)).json() as Trip).activities.length;
  await ask(panel, "Please save slowly");
  await expect.poll(stops).toBe(1);
  await panel.getByRole("button", { name: "Stop" }).click();
  await expect(panel.getByRole("alert")).toContainText("Stopped.");
  await page.waitForTimeout(6000); // past the pause before the second save
  expect(await stops()).toBe(1);
});

test("the decision bar belongs to the latest request, and older changes keep their undo", async ({ page }) => {
  const panel = await openStudio(page);
  await ask(panel, "Plan a step-free evening");
  const bar = page.getByRole("region", { name: "Itinerary updated by AI" });
  await expect(bar).toBeVisible();
  await ask(panel, "What is nearby?");
  await expect(panel.getByText("I can help with places to see, eat and stay.")).toBeVisible();
  await expect(bar).toHaveCount(0);
  await panel.getByRole("button", { name: "Return to previous version" }).click();
  await expect(panel.getByText(/previous version restored/)).toBeVisible();
});

test("a flexible plan made with AI says its dates are samples", async ({ page }) => {
  await page.goto("/plan?destination=bucharest");
  await page.getByRole("button", { name: "Plan with AI", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Bucharest.*trip/ })).toBeVisible();
  await expect(page.locator(".tp-trip-title").getByText("Sample dates")).toBeVisible();
});

test("a stop can be added by searching for it", async ({ page }) => {
  await openStudio(page);
  const list = page.getByRole("group", { name: "Studio view" }).getByRole("button", { name: "List", exact: true });
  if (await list.isVisible()) await list.click();
  await page.getByRole("button", { name: "Add activity" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add an activity" });
  await dialog.getByLabel("Search for a place").fill("seafood");
  await dialog.getByRole("button", { name: "Search", exact: true }).click();
  await dialog.getByRole("button", { name: /Harbour Fish House/ }).click();
  await expect(dialog.getByLabel("Place name")).toHaveValue("Harbour Fish House");
  await dialog.getByRole("button", { name: "Add activity" }).click();
  await expect(page.getByRole("button", { name: /Harbour Fish House.*Suggested visit/ })).toBeVisible();
  const trip = page.url().split("/trips/")[1].split("/")[0];
  const saved = await (await page.request.get("/api/v1/trips/" + trip)).json() as Trip;
  expect(saved.activities[0].place.provider_place_id).toBeTruthy();
});

test("a proposal can be applied for some days only", async ({ page }) => {
  expect((await page.request.post("/api/v1/auth/guest")).status()).toBe(201);
  let trip = await (await page.request.post("/api/v1/trips", { data: {
    name: "Lisbon weekend", destinations: ["Lisbon"], start_date: "2027-05-10", end_date: "2027-05-12", timezone: "Europe/Lisbon" } })).json() as Trip;
  for (const day of ["2027-05-10", "2027-05-11"]) for (const [start_time, name] of [["10:00", "Garden"], ["14:00", "Tower"]])
    trip = await (await page.request.post(`/api/v1/trips/${trip.id}/activities`, { data: {
      revision: trip.revision, day, start_time, duration_minutes: 60, place: { name: `${name} ${day}`, category: "Nature", latitude: 38.71, longitude: -9.14 } } })).json() as Trip;
  await page.goto(`/trips/${trip.id}/studio`);
  const view = page.getByRole("group", { name: "Studio view" }).getByRole("button", { name: "AI", exact: true });
  if (await view.isVisible()) await view.click();
  const panel = page.getByRole("region", { name: "AI trip assistant" });
  await panel.getByLabel("Message the AI assistant").fill("Clear days 1 and 2");
  await panel.getByRole("button", { name: "Send message" }).click();
  await panel.getByText("Review these changes").waitFor({ timeout: 20000 });
  await panel.getByRole("region", { name: "Changes on day 2" }).getByLabel(/Apply this day/).uncheck();
  await panel.getByRole("button", { name: "Apply 1 of 2 days" }).click();
  await expect.poll(async () => (await (await page.request.get("/api/v1/trips/" + trip.id)).json() as Trip).activities.map(a => a.day)).toEqual(["2027-05-11", "2027-05-11"]);
});

test("the assistant proposes a budget and nothing changes until it is applied", async ({ page }) => {
  expect((await page.request.post("/api/v1/auth/guest")).status()).toBe(201);
  const trip = await (await page.request.post("/api/v1/trips", { data: {
    name: "Lisbon weekend", destinations: ["Lisbon"], start_date: "2027-05-10", end_date: "2027-05-12", timezone: "Europe/Lisbon" } })).json() as Trip;
  await page.goto(`/trips/${trip.id}/studio`);
  const view = page.getByRole("group", { name: "Studio view" }).getByRole("button", { name: "AI", exact: true });
  if (await view.isVisible()) await view.click();
  const panel = page.getByRole("region", { name: "AI trip assistant" });
  await panel.getByLabel("Message the AI assistant").fill("Set a budget of 1500 euros");
  await panel.getByRole("button", { name: "Send message" }).click();
  const card = panel.getByRole("list", { name: "Changes to the trip" });
  await expect(card).toContainText("Set the budget to 1,500 EUR.", { timeout: 20000 });
  expect(((await (await page.request.get(`/api/v1/trips/${trip.id}/budget`)).json()) as { target_minor: number | null }).target_minor).toBeNull();
  await card.getByRole("button", { name: "Apply" }).click();
  await expect(card).toContainText("Applied");
  expect(((await (await page.request.get(`/api/v1/trips/${trip.id}/budget`)).json()) as { target_minor: number }).target_minor).toBe(150000);
});
