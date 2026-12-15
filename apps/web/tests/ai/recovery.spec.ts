import { expect, test, type Page } from "@playwright/test";
import type { Trip } from "../../app/types";

// Unfinished days must still be offered after a reload, within reach, without planning anything again.

async function newTrip(page: Page) {
  expect((await page.request.post("/api/v1/auth/guest")).status()).toBe(201);
  const response = await page.request.post("/api/v1/trips", { data: {
    name: "Lisbon long weekend", destinations: ["Lisbon"], start_date: "2027-05-10", end_date: "2027-05-12",
    timezone: "Europe/Lisbon" } });
  expect(response.status()).toBe(201);
  return await response.json() as Trip;
}

async function savedStops(page: Page, id: string) {
  const trip = await (await page.request.get("/api/v1/trips/" + id)).json() as Trip;
  return trip.activities.map(stop => `${stop.id} ${stop.day}`).sort();
}

async function openAssistant(page: Page) {
  const panel = page.getByRole("region", { name: "AI trip assistant" });
  // Wait for the studio itself first: on a phone its panels all exist before one is chosen.
  await expect(panel).toBeAttached();
  const views = page.getByRole("group", { name: "Studio view" });
  if (await views.isVisible()) await views.getByRole("button", { name: "AI", exact: true }).click();
  await expect(panel).toBeVisible();
  return panel;
}

/** Every request that would call the model. Reading the conversation is a GET and is not one. */
function generations(page: Page) {
  const sent: string[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && /\/assistant\/(messages|plan-days|outline)$/.test(request.url())) sent.push(request.url());
  });
  return sent;
}

/** "Plan with AI" with the stand-in model: days 1 and 2 get sights but no meals, day 3 gets nothing. */
async function planned(page: Page) {
  const trip = await newTrip(page);
  await page.goto(`/trips/${trip.id}/studio?ai=plan`);
  const panel = await openAssistant(page);
  const open = panel.getByRole("region", { name: "Unfinished days" });
  await expect(open.getByRole("button", { name: "Retry day 3" })).toBeVisible({ timeout: 20_000 });
  return { trip, panel, open };
}

test("the empty day is still offered after reload, on screen and at no cost", async ({ page }) => {
  const { trip, open } = await planned(page);
  await expect(open.getByRole("button", { name: "Retry day 3" })).toBeInViewport({ ratio: 1 });
  const before = await savedStops(page, trip.id);
  const sent = generations(page);
  for (let visit = 0; visit < 2; visit++) {
    await page.reload();
    await openAssistant(page);
    await expect(open.getByRole("button", { name: "Retry day 3" })).toBeInViewport({ ratio: 1 });
    await expect(open).toContainText("2 of 3 days have visits");
  }
  expect(sent).toEqual([]);
  expect(await savedStops(page, trip.id)).toEqual(before);
});

test("stays on screen under a long conversation and without browser storage", async ({ page }) => {
  await page.addInitScript(() => {
    for (const name of ["localStorage", "sessionStorage"]) {
      Object.defineProperty(window, name, { configurable: true, get() { throw new Error("storage is off"); } });
    }
  });
  const { panel, open } = await planned(page);
  for (let turn = 0; turn < 6; turn++) {
    await panel.getByLabel("Message the AI assistant").fill(`What is nice to know, part ${turn}?`);
    await panel.getByRole("button", { name: "Send message" }).click();
    await expect(panel.getByRole("log").getByText(`part ${turn}?`)).toBeVisible();
    await expect(panel.getByLabel("Message the AI assistant")).toBeEnabled();
    await expect(panel.locator(".ta-progress")).toHaveCount(0);
  }
  await panel.getByRole("log").locator(".ta-answer").last().scrollIntoViewIfNeeded();
  await expect(open.getByRole("button", { name: "Retry day 3" })).toBeInViewport({ ratio: 1 });
  await expect(panel.getByLabel("Message the AI assistant")).toBeInViewport();
});

test("retries only the chosen day from the keyboard, and a second tab catches up", async ({ page, context }) => {
  const { trip, open } = await planned(page);
  const other = await context.newPage();
  await other.goto(`/trips/${trip.id}/studio`);
  await openAssistant(other);
  await expect(other.getByRole("button", { name: "Retry day 3" })).toBeVisible();

  const before = await savedStops(page, trip.id);
  await page.bringToFront();
  const retry = open.getByRole("button", { name: "Retry day 3" });
  const sent = page.waitForRequest(request => request.method() === "POST" && request.url().endsWith("/assistant/messages"));
  await retry.focus();
  await page.keyboard.press("Enter");
  expect((await sent).postDataJSON().day).toBe(3);
  await expect.poll(async () => (await savedStops(page, trip.id)).length).toBe(before.length + 1);
  const after = await savedStops(page, trip.id);
  expect(after.filter(line => !line.endsWith("2027-05-12"))).toEqual(before);
  await expect(retry).toHaveCount(0);

  await other.bringToFront();
  await other.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(other.getByRole("button", { name: "Retry day 3" })).toHaveCount(0);
  await expect(other.getByRole("button", { name: "Finish day 3" }).or(other.getByRole("button", { name: /Show \d more/ })).first()).toBeVisible();
});

test("a lost reply after the day was saved is not planned twice", async ({ page }) => {
  const { trip, open } = await planned(page);
  await page.route("**/assistant/messages", async route => {
    await route.fetch(); // the server saves the day, the page never hears
    await route.fulfill({ status: 200, body: '{"type":"step","label":"Saving"}\n' });
  });
  const sent = generations(page);
  await open.getByRole("button", { name: "Retry day 3" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "interrupted" })).toBeVisible();
  await expect.poll(async () => (await savedStops(page, trip.id)).length).toBe(4);
  const after = await savedStops(page, trip.id);
  for (let visit = 0; visit < 2; visit++) {
    await page.reload();
    await openAssistant(page);
    await expect(open).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry day 3" })).toHaveCount(0);
  }
  expect(sent).toHaveLength(1);
  expect(await savedStops(page, trip.id)).toEqual(after);
  const history = await (await page.request.get(`/api/v1/trips/${trip.id}/assistant`)).json();
  expect(history.messages.filter((message: { content: { text: string } }) => message.content.text.includes("still empty"))).toHaveLength(1);
});

test("a day left as it is stays left after reload", async ({ page }) => {
  const { open } = await planned(page);
  await open.getByRole("button", { name: "Leave day 3 as it is" }).click();
  await expect(page.getByRole("button", { name: "Retry day 3" })).toHaveCount(0);
  await page.reload();
  await openAssistant(page);
  await expect(open).toContainText("2 days need a check");
  await expect(page.getByRole("button", { name: "Retry day 3" })).toHaveCount(0);
});

test("the action fits at twice the text size", async ({ page, isMobile }) => {
  const { open } = await planned(page);
  // Browser zoom to 200% leaves half the CSS pixels; a phone is held to the narrowest width the app supports.
  await page.setViewportSize(isMobile ? { width: 320, height: 568 } : { width: 720, height: 450 });
  await openAssistant(page);
  const retry = open.getByRole("button", { name: "Retry day 3" });
  await retry.scrollIntoViewIfNeeded();
  await expect(retry).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
