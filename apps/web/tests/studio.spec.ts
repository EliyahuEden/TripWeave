import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { Trip } from "../app/types";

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
  await page.getByLabel("Destinations").fill("Chengdu\nDujiangyan");
  await page.getByLabel("Start date").fill("2027-05-10");
  await page.getByLabel("End date").fill("2027-05-12");
  await page.getByLabel("Trip timezone").fill("Asia/Shanghai");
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
  await page.getByRole("button", { name: /Sichuan Opera Culture/ }).click();
  await expect(page.getByLabel("Move activity to another day")).toBeDisabled();
  if (testInfo.project.name === "desktop") {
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
  const comparison = assistant.getByRole("row", { name: /Late tea/ });
  await expect(comparison.getByRole("cell").nth(0)).toContainText("19:00");
  await expect(comparison.getByRole("cell").nth(1)).toContainText("21:00");
  await expect(tea.getByText("19:00")).toBeVisible();

  await assistant.getByRole("button", { name: "Approve and apply" }).click();
  await expect(assistant.getByRole("status")).toHaveText("Applied");
  await expect(tea.getByText("21:00")).toBeVisible();
  await expect(page.locator(".timeline li").filter({ hasText: "Sichuan Opera" }).getByText("19:30")).toBeVisible();
  await page.reload();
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

  await page.getByRole("button", { name: "Trip mode", exact: true }).click();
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
