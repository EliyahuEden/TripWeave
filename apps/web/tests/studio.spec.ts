import { expect, test } from "@playwright/test";
import { openTools } from "./studio-tools";
import { randomUUID } from "node:crypto";
import type { Trip } from "../app/types";

test("resizes and focuses workspace panels, filters pins, and adds a mapped suggestion", async ({ page }) => {
  expect((await page.request.post("/api/v1/auth/guest")).status()).toBe(201);
  const response = await page.request.post("/api/v1/trips/sample");
  expect(response.ok()).toBeTruthy();
  const trip = await response.json() as Trip;
  await page.goto("/trips/" + trip.id + "/studio");
  await expect(page.locator("#trip-title")).toBeVisible();
  const panel = page.getByRole("region", { name: "Interactive map" });
  const mode = page.getByRole("group", { name: "Studio view" });
  const split = page.getByRole("separator", { name: "Resize Assistant panel" });
  if (await mode.isVisible()) await mode.getByRole("button", { name: "Map", exact: true }).click();
  else {
    await expect(split).toHaveAttribute("aria-valuenow", "26");
    await split.focus();
    await page.keyboard.press("ArrowRight");
    await expect(split).toHaveAttribute("aria-valuenow", "28");
    const bounds = (await split.boundingBox())!;
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.mouse.down();
    await page.mouse.move(bounds.x + 51, bounds.y + bounds.height / 2, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => Number(await split.getAttribute("aria-valuenow"))).toBeGreaterThan(28);
  }
  await panel.getByRole("button", { name: "Food", exact: true }).click();
  await expect(panel.getByText("No food on this day.")).toBeVisible();
  await expect(panel.getByRole("button", { name: /Show Chengdu Panda Base/ })).toHaveCount(0);
  await panel.getByRole("button", { name: "Attractions", exact: true }).click();
  await expect(panel.getByRole("link", { name: /OpenStreetMap/ }).first()).toBeVisible();
  await panel.getByRole("button", { name: /Show Chengdu Panda Base/ }).click();
  await expect(panel.getByRole("button", { name: /Show Chengdu Panda Base/ })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Full-screen map", exact: true }).click();
  const fullscreen = page.getByRole("dialog", { name: "Full-screen itinerary map" });
  await expect(fullscreen).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(fullscreen).toHaveCount(0);
  if (await mode.isVisible()) await mode.getByRole("button", { name: "List", exact: true }).click();
  else {
    await page.getByRole("button", { name: "Itinerary focus" }).click();
    await expect(page.getByRole("region", { name: "Interactive map" })).toBeHidden();
    await page.getByRole("button", { name: "Workspace", exact: true }).click();
  }
  const editor = page.getByRole("region", { name: "Itinerary editor" });
  await editor.getByRole("group", { name: "Itinerary panel" }).getByRole("button", { name: "Ideas", exact: true }).click();
  await editor.getByText("Explore places", { exact: true }).click();
  const cards = editor.locator(".studio-discovery");
  await cards.getByRole("button", { name: "Food", exact: true }).click();
  await expect(cards.getByText("Jinli Ancient Street", { exact: true })).toBeVisible();
  await cards.getByRole("button", { name: "Save Jinli Ancient Street for later" }).click();
  await expect(cards.getByRole("button", { name: /^Saved: Jinli Ancient Street/ })).toBeVisible();
  await cards.getByRole("button", { name: "Map Jinli Ancient Street" }).click();
  await expect(panel.getByRole("button", { name: "Preview Jinli Ancient Street suggestion" })).toBeVisible();
  await panel.getByRole("button", { name: "Add Jinli Ancient Street to day" }).click();
  const form = page.getByRole("dialog", { name: "Add an activity" });
  await expect(form.getByLabel("Place source")).toHaveValue("jinli");
  await form.getByRole("button", { name: "Add activity" }).click();
  await expect(form).toBeHidden();
  const updated = await (await page.request.get("/api/v1/trips/" + trip.id)).json() as Trip;
  expect(updated.activities.some(item => item.day === trip.start_date && item.place.name === "Jinli Ancient Street")).toBeTruthy();
});

test("shows untimed stops in the overview and saves private trip notes", async ({ page }) => {
  await page.request.post("/api/v1/auth/guest");
  const trip = await (await page.request.post("/api/v1/trips/sample/lisbon")).json() as Trip;
  const path = "/api/v1/trips/" + trip.id;
  const added = await page.request.post(path + "/activities", { data: {
    day: trip.start_date, duration_minutes: 30, revision: trip.revision,
    place: { name: "Walk by the river", category: "Nature", latitude: null, longitude: null },
  } });
  expect(added.ok()).toBeTruthy();
  await page.goto("/trips/" + trip.id + "/studio");
  const overview = page.getByRole("button", { name: "Overview", exact: true });
  await overview.click();
  await page.getByRole("region", { name: "To be planned" }).getByRole("button", { name: /Walk by the river/ }).click();
  await expect(page.getByRole("button", { name: /Walk by the river.*Any time/ })).toHaveAttribute("aria-expanded", "true");

  await overview.click();
  const notes = page.getByRole("region", { name: "Notes" });
  await notes.getByRole("button", { name: "Add notes" }).click();
  await notes.getByLabel("Trip notes").fill("Meet at the station.");
  await notes.getByRole("button", { name: "Save notes" }).click();
  await expect(notes.getByRole("button", { name: "Edit notes" })).toBeVisible();
  await expect(notes.getByText("Meet at the station.")).toBeVisible();
  await page.reload();
  await overview.click();
  await expect(notes.getByText("Meet at the station.")).toBeVisible();
});

test("creates a trip, adds an activity, syncs the map, moves and persists it", async ({ page }) => {
  await page.goto("/samples/chengdu");
  await expect(page.getByRole("heading", { name: "Four days in Chengdu" })).toBeVisible();
  await expect(page.getByText("Sample itinerary", { exact: true })).toBeVisible();
  const map = page.getByRole("group", { name: "Studio view" }).getByRole("button", { name: "Map", exact: true });
  const list = page.getByRole("group", { name: "Studio view" }).getByRole("button", { name: "List", exact: true });
  if (await map.isVisible()) await map.click();
  await expect(page.getByRole("button", { name: "Show Chengdu Panda Base on itinerary" })).toBeVisible();
  if (await list.isVisible()) await list.click();

  await page.getByRole("button", { name: "New trip" }).click();
  await page.getByLabel("Trip name").fill("Week in Chengdu");
  await page.getByLabel("Destinations").fill("Chengdu");
  await page.getByLabel("Destinations").press("Enter");
  await page.getByLabel("Destinations").fill("Dujiangyan");
  await expect(page.getByRole("list", { name: "Added places" })).toContainText("Chengdu");
  await page.getByLabel("Start date").fill("2027-05-10");
  await page.getByLabel("End date").fill("2027-05-12");
  await page.getByLabel("Trip time zone").fill("Asia/Shanghai");
  await page.getByRole("button", { name: "Create trip", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Week in Chengdu" })).toBeVisible();
  await expect(page.getByText("Chengdu · Dujiangyan")).toBeVisible();

  await page.getByRole("button", { name: "Add activity" }).click();
  await page.getByLabel("Place name").fill("Tea garden");
  await page.getByLabel("Category").selectOption("Food");
  await page.getByLabel("Latitude").fill("30.66");
  await page.getByLabel("Longitude").fill("104.05");
  await page.getByLabel("Notes").fill("Meet at the entrance.");
  await page.getByRole("dialog").getByRole("button", { name: "Add activity" }).click();
  if (await map.isVisible()) await map.click();
  await page.getByRole("button", { name: "Show Tea garden on itinerary" }).click();
  await expect(page.getByText(/User-entered coordinates/)).toBeVisible();
  if (await list.isVisible()) await list.click();
  await expect(page.getByText("Meet at the entrance.")).toBeVisible();

  await page.getByLabel("Move activity to another day").selectOption({ label: "Day 2" });
  await expect(page.getByRole("heading", { name: "Tuesday, May 11" })).toBeVisible();
  await expect(page.getByText("Meet at the entrance.")).toBeVisible();

  await page.reload();
  await expect(page.getByRole("heading", { name: "Week in Chengdu" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Trip days" }).getByRole("button", { name: /Day 2/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Meet at the entrance.")).toBeVisible();
  if (await map.isVisible()) await map.click();
  await expect(page.getByRole("button", { name: "Show Tea garden on itinerary" })).toHaveAttribute("aria-pressed", "true");
  const ai = page.getByRole("group", { name: "Studio view" }).getByRole("button", { name: "AI", exact: true });
  if (await ai.isVisible()) await ai.click();
  await openTools(page);
  await page.getByRole("button", { name: "Check schedule" }).click();
  await expect(page.getByText("Partially verified", { exact: true })).toBeVisible();
  await expect(page.getByText(/Tea garden.*Set a start time/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});

test("copies the sample and preserves the locked show", async ({ page }, testInfo) => {
  await page.goto("/samples/chengdu");
  await page.getByRole("button", { name: "Copy sample trip" }).click();
  await expect(page.getByText("Sample trip copied")).toBeVisible();
  await page.getByRole("navigation", { name: "Trip days" }).getByRole("button", { name: /Day 2/ }).click();
  await page.getByRole("button", { name: /Sichuan Opera .*Culture/ }).click();
  await expect(page.getByLabel("Move activity to another day")).toBeDisabled();
  if (!testInfo.project.use.isMobile) {
    const source = page.locator(".timeline li").filter({ hasText: "People’s Park" }).locator(".drag-handle");
    const dest = page.getByRole("navigation", { name: "Trip days" }).getByRole("button", { name: /Day 3/ });
    await source.dragTo(dest);
    await expect(page.getByRole("heading", { name: "Wednesday, April 14" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Show People’s Park on itinerary" })).toBeVisible();
  }
});

test("previews the repair before applying it and keeps the locked show", async ({ page }) => {
  await page.goto("/samples/chengdu");
  await page.getByRole("button", { name: "Copy sample trip" }).click();
  await expect(page.getByText("Sample trip copied")).toBeVisible();
  await page.getByRole("navigation", { name: "Trip days" }).getByRole("button", { name: /Day 2/ }).click();
  await page.getByRole("button", { name: "Add activity" }).click();
  await page.getByLabel("Place name").fill("Late tea");
  await page.getByLabel("Start time").fill("19:00");
  await page.getByRole("dialog").getByRole("button", { name: "Add activity" }).click();

  const tea = page.locator(".timeline li").filter({ hasText: "Late tea" });
  await expect(tea.getByText("19:00")).toBeVisible();
  await openTools(page);
  await page.getByRole("button", { name: "Check schedule" }).click();
  await expect(page.getByText("Schedule conflicts", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Preview timing changes" }).click();
  const comparison = page.getByRole("row", { name: /Late tea/ });
  await expect(comparison.getByRole("cell").nth(0)).toContainText("19:00");
  await expect(comparison.getByRole("cell").nth(1)).toContainText("21:00");
  await expect(tea.getByText("19:00")).toBeVisible();
  await page.getByRole("button", { name: "Apply timing changes" }).click();
  await expect(tea.getByText("21:00")).toBeVisible();
  await expect(page.locator(".timeline li").filter({ hasText: "Sichuan Opera" }).getByText("19:30")).toBeVisible();
  await expect(page.getByText("Partially verified", { exact: true })).toBeVisible();
});

test("compares routes from labeled estimates and applies the shorter route", async ({ page }) => {
  const api = page.request;
  expect((await api.post("/api/v1/auth/guest")).ok()).toBeTruthy();
  const day = "2027-05-10";
  const created = await api.post("/api/v1/trips", { data: {
    name: "Fictional route test", destinations: ["Test city"], start_date: day, end_date: day, timezone: "Etc/UTC",
  } });
  expect(created.ok()).toBeTruthy();
  let trip: Trip = await created.json();
  const root = "/api/v1/trips/" + trip.id;
  for (const [name, time, locked] of [["Stop A", "09:00", false], ["Stop B", "10:00", false], ["Stop C", "11:00", true]]) {
    const response = await api.post(root + "/activities", { data: {
      day, revision: trip.revision, place: { name }, start_time: time, locked, duration_minutes: 10,
    } });
    expect(response.ok()).toBeTruthy();
    trip = await response.json();
  }
  const [a, b, c] = trip.activities.map(activity => activity.id);
  for (const [from, to, minutes] of [[b, c, 15], [b, a, 10], [a, c, 10]]) {
    const response = await api.put(root + "/evidence/" + day + "/transit/" + from + "/" + to, { data: {
      revision: trip.revision, minutes, source: "Fictional fixture",
    } });
    expect(response.ok()).toBeTruthy();
    trip = await response.json();
  }
  await page.goto("/?trip=" + trip.id);
  await openTools(page);
  await page.getByRole("button", { name: "Compare day route" }).click();
  await expect(page.getByText(/Add a current travel estimate/)).toBeVisible();
  await page.getByRole("button", { name: "Planning evidence" }).click();
  await page.getByLabel("From activity").selectOption({ label: "Stop A" });
  await page.getByLabel("To activity").selectOption({ label: "Stop B" });
  await page.getByLabel("Travel minutes").fill("40");
  await page.getByLabel("Source").fill("My fictional notes");
  await page.getByRole("button", { name: "Save estimate" }).click();
  await expect(page.getByText(/Estimated transit · My fictional notes/)).toBeVisible();

  await page.getByRole("button", { name: "Daily limits" }).click();
  await page.getByLabel("Daily activity limit in minutes").fill("45");
  await page.getByLabel("Preferred daily activity minutes").fill("20");
  await page.getByRole("button", { name: "Save daily limits" }).click();
  await expect(page.getByText("Daily limit 45 min · Preferred 20 min")).toBeVisible();

  await page.getByRole("button", { name: "Compare day route" }).click();
  await expect(page.getByText(/Estimated transit 55 min → 20 min/)).toBeVisible();
  const timeline = page.locator(".timeline li");
  await expect(timeline.first()).toContainText("Stop A");
  await page.getByRole("button", { name: "Apply route changes" }).click();
  await expect(timeline.first()).toContainText("Stop B");
  await expect(timeline.last()).toContainText("11:00");
  await page.reload();
  await expect(timeline.first()).toContainText("Stop B");
});

test("runs the local planner, shows its trace, and requires approval", async ({ page }) => {
  await page.goto("/samples/chengdu");
  await page.getByRole("button", { name: "Copy sample trip" }).click();
  await expect(page.getByText("Sample trip copied")).toBeVisible();
  await page.getByRole("navigation", { name: "Trip days" }).getByRole("button", { name: /Day 2/ }).click();
  await page.getByRole("button", { name: "Add activity" }).click();
  await page.getByLabel("Place name").fill("Late tea");
  await page.getByLabel("Start time").fill("19:00");
  await page.getByRole("dialog").getByRole("button", { name: "Add activity" }).click();

  await openTools(page);
  const assistant = page.getByRole("region", { name: "Planning assistant" });
  const prompt = assistant.getByLabel("What should TripWeave check or change?");
  const run = assistant.getByRole("button", { name: "Run planner" });
  const tea = page.locator(".timeline li").filter({ hasText: "Late tea" });
  await expect(tea.getByText("19:00")).toBeVisible();

  await prompt.fill("Book the show");
  await run.click();
  await expect(assistant.getByRole("status")).toHaveText("Needs clarification");
  await expect(assistant.getByRole("button", { name: "Approve and apply" })).toHaveCount(0);

  await prompt.fill("Fix overlaps for this day");
  const consent = assistant.getByRole("checkbox", { name: "Allow external planning assistance when available" });
  await expect(consent).not.toBeChecked();
  await consent.check();
  await run.click();
  await expect(assistant.getByRole("status")).toHaveText("Ready for review");
  await expect(consent).not.toBeChecked();
  await assistant.getByText("Tool trace", { exact: true }).click();
  await expect(assistant.getByText(/Look up public starter places · Unavailable/)).toBeVisible();
  await expect(assistant.getByText(/Repair and validate schedule · Proposal ready/)).toBeVisible();
  const comparison = assistant.getByRole("list", { name: "Proposed itinerary changes" }).getByRole("listitem").filter({ hasText: "Late tea" });
  await expect(comparison.getByText("Saved schedule", { exact: true }).locator("..")).toContainText("19:00");
  await expect(comparison.getByText("Proposed schedule", { exact: true }).locator("..")).toContainText("21:00");
  await expect(tea.getByText("19:00")).toBeVisible();

  await assistant.getByRole("button", { name: "Approve and apply" }).click();
  await expect(assistant.getByRole("status")).toHaveText("Applied");
  await expect(tea.getByText("21:00")).toBeVisible();
  await expect(page.locator(".timeline li").filter({ hasText: "Sichuan Opera" }).getByText("19:30")).toBeVisible();
  await page.reload();
  await openTools(page);
  await expect(assistant.getByRole("status")).toHaveText("Applied");
  await assistant.getByText("Recent runs", { exact: true }).click();
  await assistant.getByRole("button", { name: /Book the show/ }).click();
  await expect(assistant.getByRole("heading", { name: "Book the show" })).toBeVisible();
});

test("invites a viewer, updates their role, and shares a separate read-only snapshot", async ({ page, browser }) => {
  await page.goto("/samples/chengdu");
  await page.getByRole("button", { name: "Copy sample trip" }).click();
  await expect(page.getByText("Sample trip copied")).toBeVisible();
  await page.getByRole("button", { name: "People & sharing" }).click();
  const access = page.getByRole("dialog");
  await access.getByRole("button", { name: "Create invitation" }).click();
  const invitationLink = await access.getByLabel("Invitation link", { exact: true }).inputValue();
  await access.getByRole("button", { name: "Publish shared link" }).click();
  const shareLink = await access.getByLabel("Read-only itinerary link").inputValue();
  expect(new URL(invitationLink).pathname).toBe("/join");
  expect(new URL(shareLink).pathname).toBe("/shared");

  const viewer = await browser.newContext({ viewport: page.viewportSize() });
  const reader = await browser.newContext({ viewport: page.viewportSize() });
  try {
    const joining = await viewer.newPage();
    await joining.goto(invitationLink);
    await expect(joining.getByRole("heading", { name: "Join Four days in Chengdu" })).toBeVisible();
    const email = "viewer-" + randomUUID() + "@example.com";
    await joining.getByLabel("Email", { exact: true }).fill(email);
    await joining.getByLabel("Password", { exact: true }).fill("local-test-pass");
    await joining.getByRole("button", { name: "Create account", exact: true }).click();
    await joining.getByRole("button", { name: "Accept invitation" }).click();
    await expect(joining.getByText("Viewer access", { exact: true })).toBeVisible();
    await expect(joining.getByRole("button", { name: "Add activity" })).toHaveCount(0);

    const publicPage = await reader.newPage();
    await publicPage.goto(shareLink);
    await expect(publicPage.getByRole("heading", { name: "Four days in Chengdu" })).toBeVisible();
    await expect(publicPage.getByText("Read-only snapshot")).toBeVisible();
    await expect(publicPage.getByText("Chengdu Panda Base")).toBeVisible();
    await expect(publicPage.getByRole("button", { name: "Add activity" })).toHaveCount(0);
    expect(await publicPage.evaluate(() => document.documentElement.scrollWidth === innerWidth)).toBeTruthy();

    await access.getByRole("button", { name: "Close dialog" }).click();
    await page.getByRole("button", { name: "People & sharing" }).click();
    await access.getByLabel("Role for " + email).selectOption("editor");
    await expect(access.getByText("Role updated.", { exact: true })).toBeVisible();
    await joining.bringToFront();
    await joining.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(joining.getByRole("button", { name: "Add activity" })).toBeVisible();

    await access.getByRole("button", { name: "Revoke shared link" }).click();
    await expect(access.getByText("Shared link revoked.", { exact: true })).toBeVisible();
    await publicPage.reload();
    await expect(publicPage.getByText(/This itinerary link is unavailable/)).toBeVisible();
  } finally {
    await viewer.close();
    await reader.close();
  }
});

test("builds a pending visit, supports undo, and downloads an offline itinerary", async ({ page }) => {
  const api = page.request;
  expect((await api.post("/api/v1/auth/guest")).ok()).toBeTruthy();
  const day = "2027-05-10";
  const response = await api.post("/api/v1/trips", { data: {
    name: "Offline trip test", destinations: ["Test city"], start_date: day, end_date: day, timezone: "Etc/UTC",
  } });
  expect(response.ok()).toBeTruthy();
  const trip: Trip = await response.json();
  const added = await api.post("/api/v1/trips/" + trip.id + "/activities", { data: {
    revision: trip.revision, day, duration_minutes: 45, place: { name: "Art stop" }, notes: "Bring water.",
  } });
  expect(added.ok()).toBeTruthy();

  await page.goto("/?trip=" + trip.id);
  await openTools(page);
  const assistant = page.getByRole("region", { name: "Planning assistant" });
  await assistant.getByRole("button", { name: "Build a relaxed plan", exact: true }).click();
  await assistant.getByRole("button", { name: "Run planner" }).click();
  await expect(assistant.getByRole("status")).toHaveText("Ready for review");
  await assistant.getByRole("button", { name: "Preview on trip" }).click();
  await expect(page.getByText("Viewing proposed schedule", { exact: true })).toBeVisible();
  await expect(page.locator(".timeline")).toContainText("09:00");
  await page.getByRole("button", { name: "Return to saved itinerary" }).click();
  await expect(page.locator(".timeline")).toContainText("Any time");
  await assistant.getByRole("button", { name: "Approve and apply" }).click();
  await expect(page.locator(".timeline")).toContainText("09:00");
  await assistant.getByRole("button", { name: "Undo proposal" }).click();
  await expect(assistant.getByRole("status")).toHaveText("Undone");
  await expect(page.locator(".timeline")).toContainText("Any time");

  await page.locator(".tp-menu > summary").click();
  await page.getByRole("navigation", { name: "Trip tools" }).getByRole("link", { name: "Trip mode", exact: true }).click();
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download itinerary" }).click();
  expect((await downloaded).suggestedFilename()).toBe("tripweave-itinerary.html");
});


test("rejects oversized JSON at the web API boundary", async ({ request }) => {
  const result = await request.post("/api/v1/auth/login", {
    data: { email: "test@example.com", password: "a".repeat(65536) },
  });
  expect(result.status()).toBe(413);
  expect(result.headers()["cache-control"]).toBe("no-store");
});

test("searches sample places in one box, finds similar places and ranks by the day's free time", async ({ page }) => {
  expect((await page.request.post("/api/v1/auth/guest")).status()).toBe(201);
  const trip = await (await page.request.post("/api/v1/trips/sample")).json() as Trip;
  await page.goto("/trips/" + trip.id + "/studio");
  await expect(page.locator("#trip-title")).toBeVisible();
  const mode = page.getByRole("group", { name: "Studio view" });
  if (await mode.isVisible()) await mode.getByRole("button", { name: "List", exact: true }).click();
  const editor = page.getByRole("region", { name: "Itinerary editor" });
  await editor.getByRole("group", { name: "Itinerary panel" }).getByRole("button", { name: "Ideas", exact: true }).click();
  await editor.getByText("Explore places", { exact: true }).click();
  const cards = editor.locator(".studio-discovery").first();
  await expect(cards.getByText(/fits the free time \d\d:\d\d–\d\d:\d\d/).first()).toBeVisible();

  await cards.getByLabel("Search places").fill("jinli");
  await cards.getByRole("button", { name: "Search", exact: true }).click();
  // This server has no live search: the box still finds sample places, and says live search is off.
  await expect(cards.getByText("Showing sample places.")).toBeVisible();
  await expect(cards.getByText("Jinli Ancient Street", { exact: true })).toBeVisible();
  await expect(cards.locator("li")).toHaveCount(1);

  await cards.getByLabel("Search places").fill("opera");
  await cards.getByRole("button", { name: "Search", exact: true }).click();
  await cards.getByRole("button", { name: "Find places like Sichuan Opera" }).click();
  await expect(cards.getByText("Places like Sichuan Opera")).toBeVisible();
  // The same kind of place: the sample catalog's other culture stop.
  await expect(cards.getByText("Wenshu Monastery", { exact: true })).toBeVisible();
  await expect(cards.getByText("Sichuan Opera", { exact: true })).toHaveCount(0);
  await cards.getByRole("button", { name: "Back to suggestions" }).click();
  await expect(cards.getByRole("group", { name: "Place suggestions" })).toBeVisible();
});
