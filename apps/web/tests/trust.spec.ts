import { expect, test, type Page } from "@playwright/test";
import { tripAction } from "./studio-tools";
import type { Trip } from "../app/types";

// What a traveller asks for and edits is what the app keeps and shows.

async function signUp(page: Page) {
  const email = `trust-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`;
  const password = "trust-test-password";
  expect((await page.request.post("/api/v1/auth/signup", { data: { email, password } })).status()).toBe(201);
  return { email, password };
}

async function tripWithStops(page: Page, stops: [string, string][]) {
  let trip = await (await page.request.post("/api/v1/trips", { data: {
    name: "Porto days", destinations: ["Porto"], start_date: "2027-05-10", end_date: "2027-05-11", timezone: "Europe/Lisbon" } })).json() as Trip;
  for (const [start_time, name] of stops) {
    trip = await (await page.request.post(`/api/v1/trips/${trip.id}/activities`, { data: {
      revision: trip.revision, day: trip.start_date, duration_minutes: 60, start_time, place: { name, category: "Sightseeing" } } })).json() as Trip;
  }
  return trip;
}

/** The day list; on phones the studio shows one panel at a time. */
async function openList(page: Page) {
  const list = page.getByRole("group", { name: "Studio view" }).getByRole("button", { name: "List", exact: true });
  if (await list.isVisible()) await list.click();
}

const names = (page: Page) => page.locator(".tp-timeline .activity-label strong").allTextContents();
const times = (page: Page) => page.locator(".tp-timeline .tp-stop-clock").allTextContents();

test("an API outage is not shown as being signed out", async ({ page }) => {
  await page.route("**/api/v1/**", route => route.fulfill({ status: 502, contentType: "application/json", body: '{"detail":"Unreachable"}' }));
  await page.goto("/trips");
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign in" })).toHaveCount(0);
});

test("reordering a stop moves its time, and one Undo puts it back", async ({ page }) => {
  await signUp(page);
  const trip = await tripWithStops(page, [["10:00", "Bookshop"], ["12:00", "River walk"]]);
  await page.goto(`/trips/${trip.id}/studio`);
  await openList(page);
  await page.getByRole("button", { name: /River walk.*Suggested visit/ }).click();
  await page.getByRole("button", { name: "Move activity up" }).click();
  await expect(page.getByText("New times for the new order:")).toBeVisible();
  expect(await names(page)).toEqual(["River walk", "Bookshop"]);
  expect(await times(page)).toEqual(["10:00", "12:00"]);
  await page.locator(".tp-retimed").getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => names(page)).toEqual(["Bookshop", "River walk"]);
  expect(await times(page)).toEqual(["10:00", "12:00"]);
});

test("an expired session asks to sign in and then saves the edit once", async ({ page }) => {
  const account = await signUp(page);
  const trip = await tripWithStops(page, [["10:00", "Bookshop"]]);
  await page.goto(`/trips/${trip.id}/studio`);
  await openList(page);
  await page.getByRole("button", { name: /Bookshop.*Suggested visit/ }).click();
  await page.context().clearCookies();
  await page.getByRole("button", { name: "Duplicate activity" }).click();
  const dialog = page.getByRole("dialog", { name: "Sign in" });
  await dialog.getByLabel("Email").fill(account.email);
  await dialog.getByLabel("Password", { exact: true }).fill(account.password);
  await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect.poll(async () => (await (await page.request.get(`/api/v1/trips/${trip.id}`)).json() as Trip).activities?.length).toBe(2);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("flexible dates are labelled until the traveller chooses", async ({ page }) => {
  await signUp(page);
  const trip = await (await page.request.post("/api/v1/trips/from-brief", { data: {
    name: "Flexible Porto", destinations: [{ name: "Porto", timezone: "Europe/Lisbon", days: 2 }], start_date: "2027-03-01", end_date: "2027-03-02",
    generate: false, placeholder_dates: true, request_key: crypto.randomUUID(),
    brief: { pace: "balanced", travelers: 2, protect_arrival: false, interests: [], must_visit: [], notes: "" } } })).json() as Trip;
  await page.goto(`/trips/${trip.id}/studio`);
  const title = page.locator(".tp-trip-title");
  await expect(title.getByText("Sample dates")).toBeVisible();
  await title.getByRole("button", { name: "Choose dates" }).click();
  const dialog = page.getByRole("dialog", { name: "Choose travel dates" });
  await dialog.getByLabel("Start date").fill("2027-06-10");
  await dialog.getByRole("button", { name: "Use these dates" }).click();
  await expect(page.getByText("Sample dates")).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Flexible Porto" })).toBeVisible();
  await expect(page.getByText("Sample dates")).toHaveCount(0);
});

test("an owner can delete a trip", async ({ page }) => {
  await signUp(page);
  const trip = await tripWithStops(page, [["10:00", "Bookshop"]]);
  await page.goto(`/trips/${trip.id}/studio`);
  await tripAction(page, "Trip details");
  const dialog = page.getByRole("dialog", { name: "Trip details" });
  await dialog.getByRole("button", { name: "Delete trip" }).click();
  await dialog.getByRole("button", { name: "Delete forever" }).click();
  await expect(page).toHaveURL(/\/trips$/);
  expect((await page.request.get(`/api/v1/trips/${trip.id}`)).status()).toBe(404);
});

test("an account can be deleted from settings", async ({ page }) => {
  const account = await signUp(page);
  await page.goto("/settings");
  await page.getByText("Delete my account").click();
  await page.getByLabel("Confirm your password").fill(account.password);
  await page.getByRole("button", { name: "Delete everything" }).click();
  await expect(page).toHaveURL(/\/sign-in$/); // like signing out
  expect((await page.request.post("/api/v1/auth/login", { data: { email: account.email, password: account.password } })).status()).toBe(401);
});

test("private pages stay out of search, public ones are listed, and pages send security headers", async ({ page, request }) => {
  const robots = await (await request.get("/robots.txt")).text();
  expect(robots).toContain("Disallow: /trips");
  expect(await (await request.get("/sitemap.xml")).text()).toContain("/explore/trips/rome");
  const headers = (await request.get("/")).headers();
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(headers["x-content-type-options"]).toBe("nosniff");
  await page.goto("/");
  await expect(page.locator('meta[property="og:image"]')).toHaveCount(1);
});

test("a new trip takes its time zone from its destination", async ({ page }) => {
  await signUp(page);
  await page.goto("/studio?start=manual");
  const dialog = page.getByRole("dialog", { name: /Create a trip/ });
  await dialog.getByPlaceholder("City or country").fill("Lisbon");
  await dialog.getByRole("button", { name: "Add destination" }).click();
  await expect(dialog.getByLabel("Trip time zone")).toHaveValue("Europe/Lisbon");
});

test("the home page says what the product does and shows it", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Describe a trip. Get a day-by-day plan on a map")).toBeVisible();
  const peek = page.getByRole("group", { name: "Example of the planner" });
  await peek.scrollIntoViewIfNeeded();
  await expect(peek.getByText("Proposed, not saved yet")).toBeVisible();
});
