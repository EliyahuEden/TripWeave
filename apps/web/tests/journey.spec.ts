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


test("generates Lisbon drafts, previews sample places, and applies only after approval", async ({ page }) => {
  await page.goto("/studio?start=brief");
  const form = page.getByRole("dialog", { name: "Create a trip" });
  await expect(form.getByRole("list", { name: "Added places" })).toHaveText("Lisbon");
  await form.getByLabel("Start date").fill("2027-05-10");
  await form.getByLabel("End date").fill("2027-05-13");
  await form.getByRole("button", { name: "Continue to brief", exact: true }).click();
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


test("creates a trip from a prompt and reviews its map before approval", async ({ page }) => {
  await page.goto("/plan");
  await page.getByRole("link", { name: "Start from a prompt" }).click();
  await page.getByRole("button", { name: /Chengdu pandas and street food/ }).click();
  await page.getByRole("button", { name: "Review trip brief" }).click();
  await expect(page.getByRole("heading", { name: "Confirm your trip brief" })).toBeFocused();
  await expect(page.getByRole("button", { name: /^Remove Chengdu, .*China/ })).toBeVisible();
  await expect(page.getByLabel("End date")).toHaveValue("2027-05-15");
  await expect(page.getByLabel("Chengdu Panda Base")).toBeChecked();
  await page.getByLabel("Leave arrival day open").check();
  await page.getByRole("button", { name: "Generate drafts", exact: true }).click();
  await expect(page).toHaveURL(/\/trips\/[^/]+\/studio#draft-days$/);
  const draft = page.getByRole("region", { name: "Draft your Chengdu days" });
  const approve = draft.getByRole("button", { name: "Approve and add visits" });
  await expect(approve).toBeVisible();
  const root = new URL(page.url()).pathname.replace(/\/studio$/, "");
  expect((await (await page.request.get("/api/v1" + root)).json()).activities).toEqual([]);
  await draft.getByRole("button", { name: /^Chengdu Panda Base/ }).click();
  await expect(draft.getByRole("button", { name: /Show Chengdu Panda Base/ })).toHaveAttribute("aria-pressed", "true");
  await approve.click();
  await expect(draft.getByText("This draft was added to your itinerary.")).toBeVisible();
  const trip = await (await page.request.get("/api/v1" + root)).json();
  expect(trip.activities.length).toBeGreaterThan(0);
  expect(trip.activities.every((item: { day: string; start_time: string | null }) => item.day > "2027-05-12" && item.start_time === null)).toBeTruthy();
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

test("confirms flexible planning dates and approves one suggested visit", async ({ page }) => {
  await page.goto("/plan/prompt");
  await page.getByRole("button", { name: /Slow days in Lisbon/ }).click();
  await page.getByRole("button", { name: "Review trip brief" }).click();
  await page.getByRole("button", { name: "Flexible month" }).click();
  await page.getByLabel("Travel month").fill("2027-06");
  await page.getByLabel("Trip duration (days)").fill("4");
  await page.getByRole("button", { name: "Fill planning dates" }).click();
  await expect(page.getByLabel("Start date")).toHaveValue("2027-06-01");
  await expect(page.getByLabel("End date")).toHaveValue("2027-06-04");
  await page.getByText("Travel preferences", { exact: true }).click();
  await page.getByLabel("Starting location").fill("Porto");
  await page.getByLabel(/Daily rhythm/).selectOption("Later starts");
  await page.getByRole("button", { name: "Generate drafts", exact: true }).click();
  await page.waitForURL(/studio#draft-days$/);
  await page.getByRole("button", { name: "Add one visit: Belém Tower" }).click();
  const review = page.getByRole("dialog", { name: "Add Belém Tower" });
  await review.getByLabel(/Visit day/).selectOption("2027-06-03");
  await review.getByRole("button", { name: "Approve one visit" }).click();
  await expect(page.getByText(/One visit added/)).toBeVisible();
  const root = new URL(page.url()).pathname.replace(/\/studio$/, "");
  const saved = await (await page.request.get("/api/v1" + root)).json();
  expect(saved.preferences).toMatchObject({ origin: "Porto", rhythm: "Later starts", flexible_month: "2027-06" });
  expect(saved.activities).toHaveLength(1);
  expect(saved.activities[0]).toMatchObject({ day: "2027-06-03", start_time: null, place: { name: "Belém Tower" } });
  await page.getByRole("button", { name: "Undo visit addition" }).click();
  await expect(page.getByText("Visit removed.", { exact: true })).toBeVisible();
  expect((await (await page.request.get("/api/v1" + root)).json()).activities).toEqual([]);
});

test("plans a trip across two cities outside the sample catalogs", async ({ page }) => {
  await page.goto("/plan/prompt");
  await page.getByLabel("Your trip idea").fill("Plan six days in Paris then Kyoto from 2027-05-10 to 2027-05-15. I like gardens.");
  await page.getByRole("button", { name: "Review trip brief" }).click();
  await expect(page.getByLabel("Destination 1", { exact: true })).toHaveValue("Paris");
  await expect(page.getByRole("button", { name: /^Remove Kyoto, .*Japan/ })).toBeVisible();
  await page.getByRole("button", { name: "Find matching cities" }).first().click();
  await page.getByRole("button", { name: /Paris, .*France.*Europe\/Paris/ }).click();
  await page.getByLabel("Time zone for destination 2").fill("Asia/Tokyo");
  await page.getByLabel("First day is a travel day").last().check();
  await page.getByLabel("Name of place to try").fill("Luxembourg Gardens");
  await page.getByRole("button", { name: "Add place to brief", exact: true }).click();
  await page.getByLabel("Place destination").selectOption("Kyoto");
  await page.getByText("Search Wikipedia for nearby places", { exact: true }).click();
  await page.route("**/api/v1/trip-briefs/place-references", route => route.fulfill({ json: {
    anchor: "Kyoto", anchor_url: "https://en.wikipedia.org/wiki/Kyoto",
    places: [{ name: "Kyoto Botanical Gardens", category: "Other", latitude: 35.049, longitude: 135.764, article_id: 957595 }],
  } }));
  await page.getByRole("button", { name: "Search for places" }).click();
  await page.getByRole("button", { name: "Add Kyoto Botanical Gardens to brief" }).click();
  await page.getByRole("button", { name: "Generate drafts", exact: true }).click();
  await page.waitForURL(/studio#draft-days$/);
  await expect(page.getByRole("heading", { name: /May 14.*Kyoto/ })).toBeVisible();
  const root = new URL(page.url()).pathname.replace(/\/studio$/, "");
  const before = await (await page.request.get("/api/v1" + root)).json();
  expect(before.activities).toHaveLength(0);
  await page.getByRole("button", { name: "Add one visit: Kyoto Botanical Gardens" }).click();
  const review = page.getByRole("dialog", { name: "Add Kyoto Botanical Gardens" });
  await expect(review.getByLabel("Visit day").locator("option")).toHaveCount(2);
  await expect(review.getByLabel("Visit day")).toHaveValue("2027-05-14");
  await review.getByRole("button", { name: "Approve one visit" }).click();
  await expect(page.getByText(/One visit added/)).toBeVisible();
  const after = await (await page.request.get("/api/v1" + root)).json();
  expect(after.activities).toHaveLength(1);
  expect(after.activities[0]).toMatchObject({ day: "2027-05-14", place: { name: "Kyoto Botanical Gardens", hours_status: "unknown" } });
});

test("checks evidence only after consent and labels unavailable sources", async ({ page }) => {
  await page.goto("/samples/lisbon");
  await page.getByRole("button", { name: "Copy sample trip" }).click();
  await expect(page.getByText("Sample trip copied")).toBeVisible();
  await page.getByRole("navigation", { name: "Trip days" }).getByRole("button", { name: /Day 2/ }).click();
  await openTools(page);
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
