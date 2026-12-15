import { expect, test } from "@playwright/test";
import { openTools } from "./studio-tools";
import { randomUUID } from "node:crypto";

test("opens Explore trips from the homepage with only ready-made itineraries", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "The world is yours to explore." })).toBeVisible();
  await page.getByRole("link", { name: "Explore trips", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Explore trips", level: 1 })).toBeVisible();
  await expect(page.getByRole("list", { name: "Ready-to-copy itineraries" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Explore places" })).toHaveCount(0);
  await expect(page.getByLabel("Search places")).toHaveCount(0);
});

test("creates a trip from the landing and returns to it from My trips", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Start planning", exact: true }).click();
  await page.getByRole("link", { name: "Advanced trip setup", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Create a trip" });
  await expect(dialog.getByLabel("Trip name")).toBeFocused();
  const trip = "A weekend in Lisbon";
  await dialog.getByLabel("Trip name").fill(trip);
  await dialog.getByLabel("Destinations").fill("Lisbon");
  await dialog.getByLabel("Start date").fill("2027-05-10");
  await dialog.getByLabel("End date").fill("2027-05-12");
  await dialog.getByRole("button", { name: "Create trip", exact: true }).click();
  await expect(page.getByRole("heading", { name: trip })).toBeVisible();
  await expect(page).toHaveURL(/\/trips\/[a-z0-9-]+\/studio$/);
  const savedUrl = page.url();
  await page.goto("/trips");
  await page.getByRole("link", { name: new RegExp(trip) }).click();
  await expect(page).toHaveURL(savedUrl);
  await expect(page.getByRole("heading", { name: trip })).toBeVisible();
});

test("keeps legacy sample links and restores focus when a modal closes", async ({ page }) => {
  await page.goto("/?example=lisbon&day=2027-05-11");
  await expect(page).toHaveURL(/\/samples\/lisbon\?day=2027-05-11$/);
  await expect(page.getByRole("heading", { name: "Tuesday, May 11" })).toBeVisible();
  const create = page.getByRole("button", { name: "New trip" });
  await create.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Trip name")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(create).toBeFocused();
  await page.setViewportSize({ width: 320, height: 710 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test("signs in to the intended trip and handles missing or unauthorized trips", async ({ page, request }) => {
  const email = `planner-${randomUUID()}@example.com`;
  const password = "dedicated-test-password";
  expect((await request.post("/api/v1/auth/signup", { data: { email, password } })).status()).toBe(201);
  const response = await request.post("/api/v1/trips", { data: {
    name: "Private May itinerary", destinations: ["Lisbon"], start_date: "2027-05-10", end_date: "2027-05-11", timezone: "Europe/Lisbon",
  } });
  expect(response.status()).toBe(201);
  const trip = await response.json();
  await page.goto("/?trip=" + trip.id + "&day=2027-05-11");
  await expect(page.getByRole("heading", { name: "Sign in to open this trip" })).toBeVisible();
  await page.getByRole("button", { name: "Sign in to this trip" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Email").fill(email);
  await dialog.getByLabel("Password", { exact: true }).fill(password);
  await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Private May itinerary" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Tuesday, May 11" })).toBeVisible();
  const missing = "/trips/" + randomUUID() + "/studio";
  await page.goto(missing);
  await expect(page.getByRole("heading", { name: "This trip is unavailable" })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(missing);
});


test("keeps the creation form when a deployment requires sign-in before saving", async ({ page, request }) => {
  const email = `save-${randomUUID()}@example.com`;
  const password = "dedicated-test-password";
  expect((await request.post("/api/v1/auth/signup", { data: { email, password } })).status()).toBe(201);
  await page.route("**/api/v1/auth/guest", route => route.fulfill({
    status: 401, json: { detail: "Sign in to save a private trip." },
  }));
  await page.goto("/studio?start=manual");
  const create = page.getByRole("dialog", { name: "Create a trip" });
  await create.getByLabel("Trip name").fill("Save after sign in");
  await create.getByLabel("Destinations").fill("Lisbon");
  await create.getByLabel("Start date").fill("2027-05-10");
  await create.getByLabel("End date").fill("2027-05-11");
  await create.getByRole("button", { name: "Create trip", exact: true }).click();
  const signIn = page.getByRole("dialog", { name: "Sign in" });
  await signIn.getByRole("button", { name: "Back to trip setup" }).click();
  await expect(create.getByLabel("Trip name")).toHaveValue("Save after sign in");
  await create.getByRole("button", { name: "Create trip", exact: true }).click();
  await signIn.getByLabel("Email").fill(email);
  await signIn.getByLabel("Password", { exact: true }).fill(password);
  await signIn.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(create.getByLabel("Trip name")).toHaveValue("Save after sign in");
  await expect(create.getByRole("list", { name: "Added places" })).toHaveText("Lisbon");
  await create.getByRole("button", { name: "Create trip", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Save after sign in" })).toBeVisible();
});


test("offers a guide-based duration and keeps preference actions in reach", async ({ page }) => {
  await page.goto("/plan?destination=rome");
  const dates = page.getByRole("button", { name: /Date\/Duration/ });
  await dates.click();
  const duration = page.getByLabel("Trip duration (days)");
  await expect(duration).toHaveValue("6");
  await page.getByRole("button", { name: "Recommended for Rome · 3 days" }).click();
  await expect(duration).toHaveValue("3");
  await page.getByRole("dialog", { name: "Dates and duration" }).getByRole("button", { name: "Confirm" }).click();
  await expect(dates).toContainText("3 days");

  const preferences = page.getByRole("button", { name: "Preferences" });
  await preferences.click();
  const dialog = page.getByRole("dialog", { name: "Travel preferences" });
  const confirm = dialog.getByRole("button", { name: "Confirm" });
  await expect(confirm).toBeInViewport({ ratio: 1 });
  await dialog.getByLabel("Other needs").fill("Step-free access");
  await expect(confirm).toBeInViewport({ ratio: 1 });
  await confirm.click();
  await expect(preferences).toContainText("1 set");
  await expect(preferences).toBeFocused();
});

