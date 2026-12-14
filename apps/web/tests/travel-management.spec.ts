import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import type { Trip } from "../app/types";

async function makeTrip(page: Page) {
  expect((await page.request.post("/api/v1/auth/guest")).status()).toBe(201);
  const created = await page.request.post("/api/v1/trips", { data: {
    name: "Travel management test", destinations: ["Lisbon"], start_date: "2027-05-10",
    end_date: "2027-05-12", timezone: "Europe/Lisbon",
  } });
  expect(created.status()).toBe(201);
  return (await created.json()) as Trip;
}

test("lets an invited viewer suggest and vote before an editor adds a visit", async ({ page, browser }) => {
  const trip = await makeTrip(page);
  const root = "/trips/" + trip.id;
  const invitation = await page.request.post("/api/v1" + root + "/invitations", { data: { role: "viewer" } });
  expect(invitation.status()).toBe(201);
  const { token } = await invitation.json();
  await page.goto(root + "/sharing");
  const viewer = await browser.newContext({ baseURL: new URL(page.url()).origin, viewport: page.viewportSize() });
  try {
    const friend = await viewer.newPage();
    expect((await friend.request.post("/api/v1/auth/signup", { data: {
      email: "shortlist-" + randomUUID() + "@example.com", password: "local-test-pass",
    } })).status()).toBe(201);
    expect((await friend.request.post("/api/v1/invitations/redeem", { data: { token } })).ok()).toBeTruthy();
    await friend.goto(root + "/overview");
    await friend.getByRole("link", { name: "People & sharing" }).click();
    await friend.getByLabel("Place name").fill("Riverside garden");
    await friend.getByLabel(/Why visit/).fill("A quiet afternoon option");
    await friend.getByRole("button", { name: "Suggest place" }).click();
    await friend.getByRole("button", { name: "Prefer (0)", exact: true }).click();
    await expect(friend.getByRole("button", { name: "Prefer (1)", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(friend.getByRole("button", { name: "Add to day", exact: true })).toHaveCount(0);
    // The editor's shortlist refreshes every 8 s; allow a full cycle plus a slow request under parallel load.
    await expect(page.getByRole("heading", { name: "Riverside garden" })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("button", { name: "Prefer (1)", exact: true })).toHaveAttribute("aria-pressed", "false");
    await page.getByLabel("Day for new visits").selectOption("2027-05-11");
    await page.getByRole("button", { name: "Add to day", exact: true }).click();
    await expect(page.getByText("Added to the itinerary without a start time.")).toBeVisible();
    await page.getByText("Past decisions (1)", { exact: true }).click();
    await expect(page.getByText("Added to itinerary · 1 prefer · 0 skip")).toBeVisible();
    const saved = await (await page.request.get("/api/v1" + root)).json() as Trip;
    expect(saved.activities).toHaveLength(1);
    expect(saved.activities[0]).toMatchObject({ day: "2027-05-11", start_time: null, place: { name: "Riverside garden" } });
  } finally {
    await viewer.close();
  }
});

test("compares and approves saved visits in a city outside the sample catalog", async ({ page }) => {
  await page.request.post("/api/v1/auth/guest");
  const response = await page.request.post("/api/v1/trips", { data: {
    name: "Kyoto weekend", destinations: ["Kyoto"], timezone: "Asia/Tokyo", start_date: "2027-04-01", end_date: "2027-04-03",
  } });
  expect(response.ok()).toBeTruthy();
  const trip = await response.json() as Trip;
  const root = "/api/v1/trips/" + trip.id;
  expect((await page.request.post(root + "/activities", { data: { revision: trip.revision,
    day: trip.start_date, duration_minutes: 45, place: { name: "Morning walk", category: "Nature" } } })).ok()).toBeTruthy();
  await page.goto("/trips/" + trip.id + "/alternatives");
  await page.getByRole("button", { name: "Compare schedules" }).click();
  await expect(page.getByText("Both paces produced the same schedule.")).toBeVisible();
  await expect(page.getByRole("row", { name: /Morning walk/ })).toContainText("09:00");
  expect((await (await page.request.get(root)).json()).activities[0].start_time).toBeNull();
  await page.getByRole("button", { name: "Approve this schedule" }).click();
  await expect(page.getByText("Schedule applied.", { exact: true })).toBeVisible();
  expect((await (await page.request.get(root)).json()).activities[0].start_time).toBe("09:00:00");
  await page.reload();
  await page.getByRole("button", { name: "Undo applied schedule" }).click();
  await expect(page.getByText("Schedule undone.", { exact: true })).toBeVisible();
  expect((await (await page.request.get(root)).json()).activities[0].start_time).toBeNull();
});

test("reviews a pasted fixed visit before applying and shows it in full trip mode", async ({ page }) => {
  const trip = await makeTrip(page);
  await page.goto("/trips/" + trip.id + "/studio");
  await page.getByRole("button", { name: "Import visits" }).click();
  const dialog = page.getByRole("dialog", { name: "Import an itinerary" });
  await dialog.getByLabel("Paste itinerary rows").fill("2027-05-11\t10:00\t60\tCoffee tour\tfixed");
  await dialog.getByRole("button", { name: "Preview import" }).click();
  await expect(dialog.getByRole("list", { name: "Imported visits preview" })).toContainText("Locked on approval");
  expect((await (await page.request.get("/api/v1/trips/" + trip.id)).json()).activities).toHaveLength(0);
  await dialog.getByRole("button", { name: "Approve import" }).click();
  await expect(dialog.getByText("Imported visits added.")).toBeVisible();
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await page.locator(".tp-menu > summary").click();
  await page.getByRole("navigation", { name: "Trip tools" }).getByRole("link", { name: "Trip mode", exact: true }).click();
  await expect(page).toHaveURL(/\/today/);
  await page.getByLabel("Day in trip").selectOption("2027-05-11");
  await expect(page.getByRole("listitem").filter({ hasText: "Coffee tour" })).toContainText("Locked commitment");
  const exportFile = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download itinerary" }).click();
  expect((await exportFile).suggestedFilename()).toBe("tripweave-itinerary.html");
});


test("records a cross-zone transfer, shows its revision, and reads it in Trip Mode", async ({ page }) => {
  const trip = await makeTrip(page);
  await page.goto("/trips/" + trip.id + "/studio");
  await page.getByRole("button", { name: "Commitments", exact: true }).click();
  const details = page.getByRole("dialog", { name: "Commitments" });
  await details.getByText("Add a fixed commitment", { exact: true }).click();
  await details.getByLabel("Commitment name").fill("Flight to New York");
  await details.getByLabel("Start time", { exact: true }).fill("09:00");
  await details.getByLabel("End time", { exact: true }).fill("08:00");
  await details.getByLabel("End timezone", { exact: true }).fill("America/New_York");
  await details.getByRole("button", { name: "Save commitment" }).click();
  await expect(details.getByText("Flight to New York", { exact: true })).toBeVisible();
  await details.getByRole("button", { name: "Close dialog" }).click();
  await page.getByRole("button", { name: "Trip history", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Trip history" }).getByText("Added a fixed commitment", { exact: true })).toBeVisible();
  await page.getByRole("dialog", { name: "Trip history" }).getByRole("button", { name: "Close dialog" }).click();
  await page.goto("/trips/" + trip.id + "/today");
  await expect(page.getByText("Flight to New York", { exact: true })).toBeVisible();
  await expect(page.getByText(/America\/New_York/)).toBeVisible();
});


test("saves preferences and reloads a trip budget with actual expense totals", async ({ page }) => {
  const trip = await makeTrip(page);
  await page.goto("/settings");
  await page.getByLabel("Display name").fill("Alex Traveler");
  await page.getByLabel("Preferred travel pace").selectOption("relaxed");
  await page.getByLabel("Default currency").selectOption("USD");
  await page.getByLabel("Default time zone").fill("Europe/Lisbon");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Settings saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Display name")).toHaveValue("Alex Traveler");
  await expect(page.getByLabel("Use my saved pace in new planning briefs")).not.toBeChecked();
  await page.goto("/trips/" + trip.id + "/alternatives");
  await expect(page.getByRole("radio", { name: /Balanced/ })).toBeChecked();
  await page.goto("/settings");
  await page.getByLabel("Use my saved pace in new planning briefs").check();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Settings saved.")).toBeVisible();
  await page.goto("/trips/" + trip.id + "/alternatives");
  await expect(page.getByRole("radio", { name: /Relaxed/ })).toBeChecked();
  await page.goto("/trips/" + trip.id + "/overview");
  await expect(page.getByRole("heading", { name: "Itinerary at a glance" })).toBeVisible();
  await page.locator(".atlas-trip-tools summary").click();
  await page.getByRole("link", { name: "Budget", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Currency", exact: true })).toHaveValue("USD");
  await page.getByLabel("Target budget").fill("120");
  await page.getByRole("button", { name: "Save budget" }).click();
  await expect(page.getByText(/0% of target spent/)).toBeVisible();
  await page.getByRole("button", { name: "Add expense" }).click();
  await page.getByLabel("Payee or description").fill("Lunch at the market");
  await page.getByLabel("Amount (USD)").fill("15.35");
  await page.getByLabel("Expense category").selectOption("Food");
  await page.getByRole("button", { name: "Save expense" }).click();
  await expect(page.getByText(/13% of target spent/)).toBeVisible();
  await page.reload();
  await expect(page.getByText("Lunch at the market")).toBeVisible();
  await expect(page.getByLabel("Food share of spending")).toHaveAttribute("value", "1535");
  await page.getByRole("button", { name: "Edit expense Lunch at the market" }).click();
  await page.getByLabel("Amount (USD)").fill("24.00");
  await page.getByRole("button", { name: "Save expense" }).click();
  await expect(page.getByText(/20% of target spent/)).toBeVisible();
  await page.getByRole("button", { name: "Remove expense Lunch at the market" }).click();
  await page.getByRole("button", { name: "Confirm removal" }).click();
  await expect(page.getByText("No expenses recorded.")).toBeVisible();
});

test("draws the local Belém basemap and keeps sample timings unknown", async ({ page }, testInfo) => {
  await page.goto("/samples/lisbon");
  if (testInfo.project.name === "mobile") await page.getByRole("button", { name: "Map", exact: true }).click();
  await expect(page.getByRole("region", { name: "Interactive map" }).getByRole("link", { name: /OpenStreetMap/ }).first()).toBeVisible();
  await page.getByRole("button", { name: "Show Belém Tower on itinerary" }).click();
  await expect(page.getByRole("button", { name: "Show Belém Tower on itinerary" })).toHaveAttribute("aria-pressed", "true");
});


test("reviews a saved checkpoint and restores it only after confirmation", async ({ page }) => {
  const trip = await makeTrip(page);
  const root = "/api/v1/trips/" + trip.id;
  const create = await page.request.post(root + "/activities", { data: {
    revision: trip.revision, day: trip.start_date, duration_minutes: 40,
    place: { name: "Market visit", category: "Food" },
  } });
  expect(create.status()).toBe(201);
  const saved = await create.json() as Trip;
  expect((await page.request.delete(root + "/activities/" + saved.activities[0].id, { data: {
    revision: saved.revision,
  } })).status()).toBe(200);
  await page.goto("/trips/" + trip.id + "/history");
  await page.getByRole("button", { name: new RegExp("^Revision " + saved.revision + "\\b") }).click();
  await expect(page.getByText("Restored visits")).toBeVisible();
  await expect(page.getByText("Market visit", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Restore this revision" }).click();
  expect((await (await page.request.get(root)).json()).activities).toHaveLength(0);
  await page.getByRole("button", { name: "Confirm restoration" }).click();
  await expect(page.getByText(/Itinerary restored as revision/)).toBeVisible();
  expect((await (await page.request.get(root)).json()).activities).toHaveLength(1);
});


test("saves a travel day and shows it in the studio and trip mode", async ({ page }) => {
  const trip = await makeTrip(page);
  await page.goto("/trips/" + trip.id + "/stages");
  await page.getByRole("button", { name: "Add stage", exact: true }).click();
  await page.getByLabel("Day type").selectOption("travel");
  await page.getByLabel("Stage notes").fill("Leave time for the transfer.");
  await page.getByRole("button", { name: "Save stages" }).click();
  await expect(page.getByText("Journey stages saved.")).toBeVisible();
  await page.getByRole("link", { name: "Open studio", exact: true }).click();
  await expect(page.getByText(/0 activities \/ Lisbon \/ Travel day/)).toBeVisible();
  await page.locator(".tp-menu > summary").click();
  await page.getByRole("navigation", { name: "Trip tools" }).getByRole("link", { name: "Trip mode", exact: true }).click();
  await expect(page.getByText(/Lisbon \/ Travel day \/ Times shown/)).toBeVisible();
});

test("opens a shareable sample place detail with provenance", async ({ page }) => {
  await page.goto("/explore/lisbon-tower");
  await expect(page.getByRole("heading", { name: "Belém Tower", exact: true })).toBeVisible();
  await expect(page.getByText("Unknown", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /OpenStreetMap/ }).first()).toBeVisible();
});


test("uses the trip's dedicated planning and schedule inspector routes", async ({ page }) => {
  const trip = await makeTrip(page);
  await page.goto("/trips/" + trip.id + "/overview");
  await page.locator(".atlas-trip-tools summary").click();
  await page.getByRole("link", { name: "Schedule check", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Schedule check" })).toBeVisible();
  await page.getByRole("button", { name: "Check schedule", exact: true }).click();
  await expect(page.getByText("Partially verified", { exact: true })).toBeVisible();
  // The planning page has no menu entry (the studio carries the same planner), but its address still works.
  await page.goto("/trips/" + trip.id + "/planning");
  await expect(page.getByRole("heading", { name: "Schedule review" })).toBeVisible();
  await page.getByLabel("What should TripWeave check or change?").fill("Check the schedule");
  await page.getByRole("button", { name: "Run planner" }).click();
  await expect(page.getByText("Partially verified", { exact: true })).toBeVisible();
});


test("signs in from the dedicated page and returns to account settings", async ({ page }) => {
  const email = `atlas-${randomUUID()}@example.com`;
  const password = "dedicated-ui-test-password";
  expect((await page.request.post("/api/v1/auth/signup", { data: { email, password } })).status()).toBe(201);
  expect((await page.request.post("/api/v1/auth/logout")).status()).toBe(204);
  await page.goto("/sign-in?next=%2Fsettings");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByText(email, { exact: true })).toBeVisible();
  const profile = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download profile" }).click();
  expect((await profile).suggestedFilename()).toBe("tripweave-profile.json");
  const archiveWait = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download trip archive" }).click();
  const archive = await archiveWait;
  expect(archive.suggestedFilename()).toBe("tripweave-account-archive.json");
  const payload = JSON.parse(await readFile(await archive.path(), "utf-8"));
  expect(payload).toMatchObject({ email, format_version: 1, owned_trips: [], planning_runs: [] });
});


test("reviews a sourced intercity order before saving it and assigning dates", async ({ page }) => {
  expect((await page.request.post("/api/v1/auth/guest")).status()).toBe(201);
  const initialOrder = ["Lisbon", "Porto", "Coimbra"];
  const created = await page.request.post("/api/v1/trips", { data: {
    name: "Portugal by rail", destinations: initialOrder, start_date: "2027-05-10",
    end_date: "2027-05-15", timezone: "Europe/Lisbon",
  } });
  expect(created.status()).toBe(201);
  const trip = await created.json() as Trip;
  const base = "/api/v1/trips/" + trip.id;
  await page.goto("/trips/" + trip.id + "/stages");
  const route = page.getByRole("region", { name: "Intercity route comparison" });
  await route.getByText("Add or update an estimate", { exact: true }).click();
  async function save(from: string, to: string, minutes: string) {
    await route.getByRole("combobox", { name: "From", exact: true }).selectOption(from);
    await route.getByRole("combobox", { name: "To", exact: true }).selectOption(to);
    await route.getByLabel("Travel time in minutes").fill(minutes);
    await route.getByLabel("Estimate source").fill("Rail timetable test fixture");
    await route.getByRole("button", { name: "Save estimate", exact: true }).click();
    await expect(route.getByText("Travel estimates saved.")).toBeVisible();
  }
  await save("Lisbon", "Coimbra", "95");
  await save("Coimbra", "Porto", "65");
  await route.getByLabel("Keep first and last city").uncheck();
  await route.getByRole("button", { name: "Compare city orders" }).click();
  await expect(route.getByText("Total unknown", { exact: true })).toBeVisible();
  await expect(route.getByText("2 hr 40 min estimated travel", { exact: true })).toBeVisible();
  await route.getByRole("button", { name: "Use this order" }).click();
  expect((await (await page.request.get(base)).json()).destinations).toEqual(initialOrder);
  await route.getByRole("button", { name: "Confirm city order" }).click();
  await expect(route.getByText(/City order saved/)).toBeVisible();
  const ordered = ["Lisbon", "Coimbra", "Porto"];
  expect((await (await page.request.get(base)).json()).destinations).toEqual(ordered);

  await page.getByRole("button", { name: "Split days across destinations" }).click();
  await page.getByRole("button", { name: "Save stages" }).click();
  await expect(page.getByText("Journey stages saved.")).toBeVisible();
  expect((await (await page.request.get(base)).json()).stages.map((stage: Trip["stages"][number]) => stage.destination)).toEqual(ordered);

  const transfers = page.getByRole("region", { name: "Fixed transfers" });
  await expect(transfers.getByText(/Time unconfirmed/)).toHaveCount(2);
  await expect(transfers.getByRole("link", { name: "Review travel estimates" })).toHaveAttribute("href", "#intercity-heading");
  await transfers.getByRole("link", { name: "Open commitments" }).click();
  await page.getByText("Add a fixed commitment", { exact: true }).click();
  await page.getByLabel("Commitment name").fill("Rail departure");
  await page.getByRole("combobox", { name: "Departure city", exact: true }).selectOption("Coimbra");
  await page.getByRole("combobox", { name: "Arrival city", exact: true }).selectOption("Porto");
  await page.getByLabel("Start date", { exact: true }).fill("2027-05-14");
  await page.getByLabel("End date", { exact: true }).fill("2027-05-14");
  await page.getByLabel("Start time", { exact: true }).fill("09:30");
  await page.getByLabel("End time", { exact: true }).fill("10:35");
  await page.getByRole("button", { name: "Save commitment" }).click();
  await expect(page.getByText("Coimbra to Porto / 65 min from entered times")).toBeVisible();
  const stages = page.getByRole("link", { name: "Route & stages", exact: true });
  if (!(await stages.isVisible())) await page.locator(".atlas-trip-tools summary").click();
  await stages.click();
  await expect(transfers.getByText("Rail departure", { exact: true })).toBeVisible();
  await expect(transfers.getByText(/65 min/)).toBeVisible();
  await expect(transfers.getByText(/Time unconfirmed/)).toHaveCount(1);
});


test("reserves dated transfer blocks after the city order and asks before saving new dates", async ({ page }) => {
  expect((await page.request.post("/api/v1/auth/guest")).status()).toBe(201);
  const cities = ["Lisbon", "Coimbra", "Porto"];
  const trip = await (await page.request.post("/api/v1/trips", { data: {
    name: "Portugal transfers", destinations: cities, start_date: "2027-05-10", end_date: "2027-05-15", timezone: "Europe/Lisbon",
  } })).json() as Trip;
  const today = new Date().toISOString().slice(0, 10);
  const estimates = [["Lisbon", "Coimbra", 95], ["Coimbra", "Porto", 65]].map(([origin, destination, minutes]) => (
    { origin, destination, minutes, mode: "train", source: "Rail timetable test fixture", checked_on: today, valid_through: today }));
  expect((await page.request.put("/api/v1/trips/" + trip.id + "/intercity/evidence", { data: { revision: trip.revision, estimates } })).ok()).toBeTruthy();
  await page.goto("/trips/" + trip.id + "/stages");
  const route = page.getByRole("region", { name: "Intercity route comparison" });
  await route.getByRole("button", { name: "Reserve travel days between cities" }).click();
  await expect(route.getByText(/Nothing is saved until you confirm/)).toBeVisible();
  await expect(route.getByText(/leaves 09:00, arrives 10:35/)).toBeVisible();
  const stagesBefore = (await (await page.request.get("/api/v1/trips/" + trip.id)).json()).stages;
  expect(stagesBefore).toEqual([]);
  await route.getByRole("button", { name: "Confirm dates and reserve transfers" }).click();
  await expect(route.getByText(/Transfers reserved/)).toBeVisible();
  const saved = await (await page.request.get("/api/v1/trips/" + trip.id + "/commitments")).json();
  expect(saved.items.map((item: { title: string }) => item.title)).toEqual(["Train: Lisbon to Coimbra", "Train: Coimbra to Porto"]);
});

test("shows the selected stage time zone in the studio and trip mode", async ({ page }) => {
  const trip = await makeTrip(page);
  await page.goto("/trips/" + trip.id + "/stages");
  await page.getByRole("button", { name: "Add stage", exact: true }).click();
  await page.getByLabel("Stage time zone").fill("Atlantic/Azores");
  await page.getByRole("button", { name: "Save stages" }).click();
  await expect(page.getByText("Journey stages saved.")).toBeVisible();
  await page.getByRole("link", { name: "Open studio", exact: true }).click();
  await expect(page.getByText("Times shown in Atlantic/Azores", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /Day 2/ }).click();
  await expect(page.getByText("Times shown in Europe/Lisbon", { exact: true })).toBeVisible();
  await page.goto("/trips/" + trip.id + "/today?day=2027-05-10");
  await expect(page.getByText(/Times shown in Atlantic\/Azores/)).toBeVisible();
  await page.getByLabel("Day in trip").selectOption("2027-05-11");
  await expect(page.getByText(/Times shown in Europe\/Lisbon/)).toBeVisible();
});


test("continues a selected planning run on another day", async ({ page }) => {
  const trip = await makeTrip(page);
  await page.goto("/trips/" + trip.id + "/planning");
  const prompt = page.getByLabel("What should TripWeave check or change?");
  await prompt.fill("Check the schedule for day 1");
  await page.getByRole("button", { name: "Run planner" }).click();
  await page.getByRole("button", { name: "Continue this run" }).click();
  await expect(page.getByText("Continuing from", { exact: true })).toBeVisible();
  await prompt.fill("Same for day 2");
  await page.getByRole("button", { name: "Run planner" }).click();
  await expect(page.getByText("Used intent from an earlier run.")).toBeVisible();
  await expect(page.getByText("Partially verified", { exact: true })).toBeVisible();
  await expect(page.getByText("Tuesday, May 11", { exact: true })).toBeVisible();
});


test("imports a CSV with a quoted place name through preview and approval", async ({ page }) => {
  const trip = await makeTrip(page);
  await page.goto("/trips/" + trip.id + "/studio");
  await page.getByRole("button", { name: "Import visits" }).click();
  const dialog = page.getByRole("dialog", { name: "Import an itinerary" });
  await dialog.getByLabel("Itinerary file").setInputFiles({
    name: "visits.csv", mimeType: "text/csv",
    buffer: Buffer.from('date,start_time,duration_minutes,place\n2027-05-10,13:00,45,"Market, West Hall"'),
  });
  await expect(dialog.getByRole("combobox", { name: "Row format" })).toHaveValue("csv");
  const fits = await dialog.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    return [...element.querySelectorAll("input, select, textarea, code")].every(control => {
      const rect = control.getBoundingClientRect();
      return rect.left >= bounds.left && rect.right <= bounds.right;
    });
  });
  expect(fits).toBe(true);
  await dialog.getByRole("button", { name: "Preview import" }).click();
  await expect(dialog.getByRole("list", { name: "Imported visits preview" })).toContainText("Market, West Hall");
  expect((await (await page.request.get("/api/v1/trips/" + trip.id)).json()).activities).toHaveLength(0);
  await dialog.getByRole("button", { name: "Approve import" }).click();
  await expect(dialog.getByText("Imported visits added.")).toBeVisible();
});

test("shows the English area under a stop Google only names in Japanese", async ({ page }) => {
  const trip = await makeTrip(page);
  const added = await page.request.post("/api/v1/trips/" + trip.id + "/activities", { data: {
    revision: trip.revision, day: trip.start_date, duration_minutes: 60,
    place: { name: "ぎおん刀", category: "Food", latitude: 35.0037, longitude: 135.7751 },
  } });
  expect(added.ok()).toBeTruthy();
  // Stand in for a Google place: its ID on the saved stop, and the English address its photo details return.
  await page.route("**/api/v1/trips/" + trip.id, async route => {
    const reply = await route.fetch();
    const body = await reply.json() as Trip;
    for (const activity of body.activities) activity.place.provider_place_id = "gion-katana";
    await route.fulfill({ response: reply, json: body });
  });
  await page.route("**/api/v1/places/photo-info?place=gion-katana", route => route.fulfill({ json: {
    name: "places/gion-katana/photos/one", credits: [{ name: "A. Photographer", url: null }],
    address: "Japan, 〒605-0074 Kyoto, Higashiyama Ward, Gionmachi Minamigawa, 570-120",
  } }));
  await page.route("**/api/v1/places/photo?**", route => route.fulfill({ status: 404 }));
  await page.goto("/trips/" + trip.id + "/studio");
  const stop = page.getByRole("button", { name: /ぎおん刀/ }).first();
  await expect(stop).toContainText("Higashiyama Ward, Kyoto");
});

test("tool pages put their section headings one level under the page title", async ({ page }) => {
  // The same panels sit under an h2 in studio dialogs, so they take their level from the page instead of fixing it.
  const trip = await makeTrip(page);
  const root = "/trips/" + trip.id;
  const sections: [string, string][] = [["/commitments", "Fixed commitments"], ["/sharing", "Trip members"], ["/today", "Fixed commitments"]];
  for (const [path, name] of sections) {
    await page.goto(root + path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name, exact: true })).toBeVisible();
  }
});
