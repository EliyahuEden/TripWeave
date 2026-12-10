import { expect, test } from "@playwright/test";
import { openTools } from "./studio-tools";
import type { Trip } from "../app/types";

test("carries a globe destination into the flexible trip form", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByRole("button", { name: "Bucharest", exact: true }).click();
  await page.getByRole("link", { name: "Plan this trip" }).click();
  await expect(page.getByRole("button", { name: /^Remove Bucharest/ })).toBeVisible();
  await page.getByRole("button", { name: /Date\/Duration/ }).click();
  await expect(page.getByRole("radio", { name: /flexible/ })).toBeChecked();
  await expect(page.getByLabel("Trip duration (days)")).toHaveValue("6");
  await page.getByRole("group", { name: "Preferred travel month (optional)" }).getByRole("button", { name: "December" }).click();
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByRole("button", { name: /Date\/Duration.*December/ })).toBeVisible();
  await page.getByRole("button", { name: "Create it myself", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Bucharest.*trip/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Choose dates" })).toBeVisible();
});

test("previews a themed day before moving flexible visits", async ({ page }) => {
  expect((await page.request.post("/api/v1/auth/guest")).ok()).toBeTruthy();
  const created = await page.request.post("/api/v1/trips", { data: {
    name: "Friday in Bucharest", destinations: ["Bucharest"], timezone: "Europe/Bucharest",
    start_date: "2027-12-10", end_date: "2027-12-11",
  } });
  expect(created.ok()).toBeTruthy();
  let trip = await created.json() as Trip;
  const root = "/trips/" + trip.id;
  for (const place of [{ name: "Museum", category: "Culture" }, { name: "Market", category: "Shopping" }]) {
    const saved = await page.request.post("/api/v1" + root + "/activities", { data: {
      revision: trip.revision, day: trip.start_date, duration_minutes: 60, place,
    } });
    expect(saved.ok()).toBeTruthy();
    trip = await saved.json() as Trip;
  }
  await page.goto(root + "/studio");
  const studioView = page.getByRole("group", { name: "Studio view" });
  if (await studioView.isVisible()) await studioView.getByRole("button", { name: "AI", exact: true }).click();
  const assistant = page.getByRole("region", { name: "Planning assistant" });
  await openTools(page);
  await assistant.getByLabel("What should TripWeave check or change?").fill("Make Friday more focused on shopping and restaurants.");
  await assistant.getByRole("button", { name: "Run planner" }).click();
  const approve = assistant.getByRole("button", { name: "Approve and apply" });
  await expect(approve).toBeVisible();
  const order = async () => ((await (await page.request.get("/api/v1" + root)).json()) as Trip).activities.map(activity => activity.place.name);
  expect(await order()).toEqual(["Museum", "Market"]);
  await approve.click();
  await expect.poll(order).toEqual(["Market", "Museum"]);
});

test("uses interests to plan sights and two meals per day, then accepts chat and manual edits", async ({ page }) => {
  const terms: string[] = [];
  await page.route("**/api/v1/trip-briefs/place-references", async route => {
    const { keywords } = route.request().postDataJSON();
    terms.push(keywords);
    const food = keywords === "restaurant";
    await route.fulfill({ json: { anchor: "Bucharest", places: [{
      name: food ? "Caru cu Bere" : "Piața Obor", category: food ? "Food" : "Shopping",
      article_id: food ? 12345 : 23456, latitude: food ? 44.432 : 44.450, longitude: food ? 26.098 : 26.128,
    }] } });
  });
  await page.goto("/plan?destination=bucharest");
  await page.getByRole("button", { name: /Date\/Duration/ }).click();
  await page.getByRole("group", { name: "Preferred travel month (optional)" }).getByRole("button", { name: "December" }).click();
  await page.getByRole("button", { name: "Confirm" }).click();
  await page.getByRole("button", { name: /^Preferences/ }).click();
  await page.getByLabel("Travelers", { exact: true }).fill("4");
  await page.getByRole("checkbox", { name: "Christmas markets" }).check();
  await page.getByRole("checkbox", { name: "Food", exact: true }).check();
  await page.getByRole("button", { name: "Plan with AI", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Bucharest.*trip/ })).toBeVisible();
  const root = new URL(page.url()).pathname.replace(/\/studio$/, "");
  const add = page.getByRole("button", { name: "Add proposed visits" });
  await expect(add).toBeVisible();
  expect(terms).toEqual(["Christmas market", "restaurant"]);
  const read = async () => (await (await page.request.get("/api/v1" + root + "/draft")).json());
  expect((await read()).stops).toEqual([]);
  await add.click();
  await expect.poll(async () => (await read()).stops.length).toBe(24);
  const draft = await read();
  expect(draft.travelers).toBe(4);
  for (let day = 1; day <= 6; day++) {
    const stops = draft.stops.filter((stop: { day: number }) => stop.day === day);
    expect(stops.filter((stop: { category: string }) => stop.category === "Food")).toHaveLength(2);
    expect(stops.filter((stop: { category: string }) => stop.category !== "Food")).toHaveLength(2);
  }

  const switcher = page.getByRole("group", { name: "Studio view" });
  const chat = page.getByRole("region", { name: "Itinerary chat" });
  const ask = async (prompt: string) => {
    await chat.getByLabel("Ask about the itinerary").fill(prompt);
    await chat.getByRole("button", { name: "Send message" }).click();
  };
  await ask("Where should we eat on Day 4?");
  await expect(chat.getByText(/Day 4 food ideas/)).toBeVisible();
  await ask("Move Palace of Parliament to Day 5");
  await expect(chat.getByText("Move Palace of Parliament from Day 4 to Day 5?")).toBeVisible();
  expect((await read()).stops.find((stop: { name: string }) => stop.name === "Palace of Parliament").day).toBe(4);
  await chat.getByRole("button", { name: "Apply change" }).click();
  await expect(chat.getByText("Itinerary updated.")).toBeVisible();
  await expect.poll(async () => (await read()).stops.find((stop: { name: string }) => stop.name === "Palace of Parliament").day).toBe(5);
  if (await switcher.isVisible()) await switcher.getByRole("button", { name: "List", exact: true }).click();
  await page.getByRole("button", { name: "Remove Palace of Parliament", exact: true }).click();
  await expect.poll(async () => (await read()).stops.some((stop: { name: string }) => stop.name === "Palace of Parliament")).toBe(false);
});
