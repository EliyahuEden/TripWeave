import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";

test("explores the real Lisbon preview and opens the sample from the homepage", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Plan the trip you actually want to take." })).toBeVisible();
  await page.getByRole("link", { name: "Explore a sample", exact: true }).click();
  await page.getByRole("group", { name: "Sample days" }).getByRole("button", { name: /Day 2/ }).click();
  const stop = page.getByRole("list", { name: "Sample activities" }).getByRole("button", { name: /Jardim da Torre/ });
  await stop.click();
  await expect(page.getByRole("button", { name: /Show Jardim da Torre/ })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("link", { name: "Open sample", exact: true }).click();
  await expect(page).toHaveURL(/\/samples\/lisbon\?day=2027-05-11&stop=/);
  await expect(page.getByRole("heading", { name: "Two days in Lisbon" })).toBeVisible();
});

test("creates a trip from the landing and returns to it from My trips", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Plan your journey", exact: true }).click();
  await page.getByRole("link", { name: "Create a trip", exact: true }).click();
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
  await dialog.getByLabel("Password").fill(password);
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
  await signIn.getByLabel("Email").fill(email);
  await signIn.getByLabel("Password").fill(password);
  await signIn.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(create.getByLabel("Trip name")).toHaveValue("Save after sign in");
  await expect(create.getByLabel("Destinations")).toHaveValue("Lisbon");
  await create.getByRole("button", { name: "Create trip", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Save after sign in" })).toBeVisible();
});


test("generates Lisbon drafts, previews sample places, and applies only after approval", async ({ page }) => {
  await page.goto("/plan");
  await page.getByRole("link", { name: "Start a planning brief" }).click();
  const form = page.getByRole("dialog", { name: "Create a trip" });
  await expect(form.getByLabel("Destinations")).toHaveValue("Lisbon");
  await form.getByLabel("Start date").fill("2027-05-10");
  await form.getByLabel("End date").fill("2027-05-13");
  await form.getByRole("button", { name: "Create trip", exact: true }).click();
  const draft = page.getByRole("region", { name: "Draft your Lisbon days" });
  await draft.getByLabel("Leave arrival day open").check();
  await draft.getByLabel("Nature", { exact: true }).check();
  await draft.getByRole("button", { name: "Save brief and generate drafts" }).click();
  await expect(draft.getByRole("button", { name: "Approve and add visits" })).toBeVisible();
  await draft.getByRole("group", { name: "Draft options" }).getByRole("button", { name: /Relaxed/ }).click();
  await draft.getByText("Preview draft on the map", { exact: true }).click();
  await expect(draft.getByRole("button", { name: /Show Jardim da Torre/ })).toBeVisible();
  const days = page.getByRole("navigation", { name: "Trip days" });
  await days.getByRole("button", { name: /Day 2/ }).click();
  await expect(page.getByText("No activities planned")).toBeVisible();
  await draft.getByRole("button", { name: "Approve and add visits" }).click();
  await expect(page.locator(".timeline")).toContainText("Jardim da Torre");
  await draft.getByRole("button", { name: "Undo draft additions" }).click();
  await expect(page.getByText("No activities planned")).toBeVisible();
});


test("checks evidence only after consent and labels unavailable sources", async ({ page }) => {
  await page.goto("/samples/lisbon");
  await page.getByRole("button", { name: "Copy sample trip" }).click();
  await expect(page.getByText("Sample trip copied")).toBeVisible();
  await page.getByRole("navigation", { name: "Trip days" }).getByRole("button", { name: /Day 2/ }).click();
  const assistant = page.getByRole("region", { name: "Planning assistant" });
  const check = assistant.getByRole("button", { name: "Check selected day with sources" });
  await expect(check).toBeDisabled();
  await assistant.getByRole("checkbox", { name: "Allow external planning assistance when available" }).check();
  await check.click();
  const coverage = assistant.getByRole("region", { name: "Evidence coverage" });
  await expect(coverage).toContainText("Jardim da Torre");
  await expect(coverage).toContainText("Unknown");
  await expect(coverage).toContainText("No usable source");
  await expect(assistant.getByRole("button", { name: "Approve and apply" })).toHaveCount(0);
  await expect(check).toBeDisabled();
});
