import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { Trip } from "../app/types";

async function capture(page: Page, width: number, name: string) {
  await page.evaluate(async () => { await document.fonts.ready; });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), { message: name + " fits the viewport" }).toBeLessThanOrEqual(1);
  const rail = page.locator(".atlas-rail");
  if (await rail.count()) {
    expect(await rail.evaluate(element => {
      const brand = element.querySelector(".atlas-brand");
      if (!brand) return true;
      const range = document.createRange();
      range.selectNodeContents(brand);
      return range.getBoundingClientRect().right <= element.getBoundingClientRect().right;
    }), name + " fits the wordmark in the rail").toBe(true);
  }
  const audit = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const findings = audit.violations.flatMap(rule => rule.nodes.map(node => [rule.id, node.target.join(" "), node.failureSummary]));
  expect.soft(findings, name + " accessibility").toEqual([]);
  const directory = process.env.TRIPWEAVE_SCREENSHOTS;
  if (directory) {
    const target = path.join(directory, String(width));
    await mkdir(target, { recursive: true });
    await page.screenshot({ path: path.join(target, name + ".png"), animations: "disabled" });
  }
}

test("reviews all atlas screens using a private sample journey", async ({ page, browserName }, info) => {
  // The journey audits eighteen screens while other workers share the one API, so a single page can be slow; the
  // per-action limit stays well under the test's own.
  test.setTimeout(browserName === "chromium" ? 120_000 : 240_000);
  page.setDefaultTimeout(15_000);
  const mobile = info.project.name === "mobile";
  const width = Number(process.env.TRIPWEAVE_REVIEW_WIDTH ?? (mobile ? 390 : 1440));
  await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  async function visit(url: string, ready: string, screen?: string) {
    await page.goto(url);
    await expect(page.locator(ready).first()).toBeVisible();
    if (screen) await capture(page, width, screen);
  }
  await visit("/", ".landing-hero[data-globe='ready'], .landing-hero[data-globe='still']", "01-landing");
  await visit("/sign-in", "#sign-in-password", "02-sign-in");
  await page.getByRole("button", { name: "Show password" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute("type", "text");
  expect((await page.request.post("/api/v1/auth/guest")).ok()).toBeTruthy();

  const create = await page.request.post("/api/v1/trips", { data: {
    name: "Lisbon travel journal", destinations: ["Lisbon"], timezone: "Europe/Lisbon", start_date: "2027-05-10", end_date: "2027-05-12",
  } });
  expect(create.ok()).toBeTruthy();
  const trip = await create.json() as Trip;
  const root = "/trips/" + trip.id;
  await visit("/trips", ".library-trip", "03-library");
  await page.getByRole("button", { name: "List view" }).click();
  await expect(page.locator(".library-list")).toHaveAttribute("data-layout", "list");
  await visit("/plan", ".tp-plan-card", "04-create");
  await visit("/plan/prompt", ".prompt-intake textarea", "05-prompt-intake");
  await page.getByRole("button", { name: /Chengdu pandas and street food/ }).click();
  await page.getByRole("button", { name: "Review trip brief" }).click();
  await expect(page.getByRole("heading", { name: "Confirm your trip brief" })).toBeVisible();
  await capture(page, width, "05-prompt-confirm");
  await visit(root + "/alternatives", ".pace-picker", "05-brief");
  await page.getByRole("radio", { name: /Relaxed/ }).check();
  await page.getByRole("button", { name: "Save brief and generate drafts" }).click();
  await expect(page.getByRole("group", { name: "Draft options" })).toBeVisible();
  await page.getByRole("button", { name: /Balanced.*moderate/ }).click();
  await page.locator(".draft-cards").scrollIntoViewIfNeeded();
  await capture(page, width, "11-alternatives");
  let latest = await (await page.request.get("/api/v1" + root)).json() as Trip;
  expect(latest.activities).toHaveLength(0);
  for (const [sample_id, start_time] of [["lisbon-tower","09:00"], ["lisbon-monastery","09:30"]]) {
    const res = await page.request.post("/api/v1" + root + "/activities", { data: {
      revision: latest.revision, sample_id, start_time, day: trip.start_date, duration_minutes: 60,
    } });
    expect(res.ok()).toBeTruthy();
    latest = await res.json() as Trip;
  }
  const commitment = await page.request.post("/api/v1" + root + "/commitments", { data: {
    revision: latest.revision, title: "Evening reservation", kind: "reservation", category: "dining",
    start: { day: trip.start_date, time: "18:00", timezone: trip.timezone }, end: { day: trip.start_date, time: "19:00", timezone: trip.timezone },
  } });
  expect(commitment.ok()).toBeTruthy();
  await visit(root + "/overview", ".overview-days a", "06-overview");
  await visit(root + "/studio?day=" + trip.start_date + "&stop=" + latest.activities[0].id, ".activity-detail");
  await capture(page, width, "07-studio");
  if (width >= 721 && width < 1180) {
    const itinerary = await page.getByRole("region", { name: "Itinerary editor" }).boundingBox();
    const map = await page.getByRole("region", { name: "Interactive map" }).boundingBox();
    expect(itinerary).not.toBeNull();
    expect(map).not.toBeNull();
    expect(map!.y).toBe(itinerary!.y);
    expect(map!.x).toBeGreaterThan(itinerary!.x);
    await expect(page.getByRole("separator", { name: "Resize Assistant panel" })).toBeHidden();
  }
  if (width >= 1320) {
    const map = page.locator(".signature-map .map-panel");
    const canvas = map.locator(".map-canvas");
    const bounds = (await canvas.boundingBox())!;
    await page.mouse.move(bounds.x + 40, bounds.y + 60);
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width + 200, bounds.y + 60, { steps: 8 });
    await page.mouse.up();
    await page.locator(".timeline").getByRole("button", { name: /Jerónimos Monastery/ }).click();
    const marker = map.getByRole("button", { name: /Show Jerónimos/ });
    await expect(marker).toHaveAttribute("aria-pressed", "true");
    await expect.poll(async () => {
      const box = (await marker.boundingBox())!;
      return box.x >= bounds.x && box.x + box.width <= bounds.x + bounds.width;
    }).toBeTruthy();
  }
  await visit("/explore", ".explore-collection", "08-explore");
  await visit("/explore/lisbon-tower", ".place-facts", "09-place");
  await visit(root + "/planning", "#planning-prompt");
  await page.getByLabel("What should TripWeave check or change?").fill("Fix overlaps for this day");
  await page.getByRole("button", { name: "Run planner" }).click();
  await expect(page.getByRole("button", { name: "Approve and apply" })).toBeVisible();
  await page.locator(".proposal-comparison").scrollIntoViewIfNeeded();
  await capture(page, width, "10-planner");
  await visit(root + "/conflicts", ".conflict-day");
  await page.getByRole("button", { name: "Check schedule", exact: true }).click();
  await expect(page.locator(".conflict-day [data-conflict=true]")).toHaveCount(2);
  await capture(page, width, "12-conflicts");
  await visit(root + "/commitments", ".commitment-filter", "13-commitments");
  await visit(root + "/sharing", "#share-title", "14-sharing");
  await visit(root + "/today", ".next-stop-heading", "15-trip-mode");
  await visit(root + "/history", ".version-list button");
  await page.locator(".version-list button").last().click();
  await expect(page.locator(".version-review h3")).toBeVisible();
  await capture(page, width, "16-history");
  await visit(root + "/budget", ".budget-grid");
  await page.getByLabel("Target budget").fill("200");
  await page.getByRole("button", { name: "Save budget" }).click();
  await expect(page.locator(".budget-progress")).toBeVisible();
  await page.getByRole("button", { name: "Add expense" }).click();
  await page.getByLabel("Payee or description").fill("Lunch at the market");
  await page.getByLabel(/Amount \(/).fill("18");
  await page.getByLabel("Expense category").selectOption("Food");
  await page.getByRole("button", { name: "Save expense" }).click();
  await expect(page.locator(".expense-list")).toContainText("Lunch at the market");
  await capture(page, width, "17-budget");
  await visit("/settings", ".settings-grid", "18-settings");
});

test("shows loading, retry, empty and long trip names within the viewport", async ({ page }, info) => {
  test.setTimeout(60_000);
  const width = Number(process.env.TRIPWEAVE_REVIEW_WIDTH ?? (info.project.name === "mobile" ? 390 : 1440));
  await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  // Signed in first: a visitor without a session is shown the sign-in state and never asks for trips.
  expect((await page.request.post("/api/v1/auth/guest")).ok()).toBeTruthy();
  await page.route("**/api/v1/trips", async route => { await pending; await route.fulfill({ status: 503, json: {} }); }, { times: 1 });
  await page.goto("/trips");
  await expect(page.getByRole("status")).toContainText("Loading your trips");
  await capture(page, width, "state-loading");
  finish();
  await expect(page.locator(".library-state").getByRole("alert")).toContainText("load your trips");
  await capture(page, width, "state-error");
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.locator(".library-state")).toContainText("Your saved trips will appear here");
  await capture(page, width, "state-empty");
  const longName = "A".repeat(100);
  const created = await page.request.post("/api/v1/trips", { data: { name: longName, destinations: ["Kyoto", "Osaka", "Tokyo"], start_date: "2027-10-01", end_date: "2027-10-31", timezone: "Asia/Tokyo" } });
  expect(created.ok()).toBeTruthy();
  const trip = await created.json() as Trip;
  await page.goto("/trips/" + trip.id + "/overview");
  await expect(page.getByRole("heading", { name: longName })).toBeVisible();
  await capture(page, width, "state-long");
});
