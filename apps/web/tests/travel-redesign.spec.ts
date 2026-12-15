import { expect, test } from "@playwright/test";
import { openTools } from "./studio-tools";
import type { Trip } from "../app/types";

test("carries a home page destination into the flexible trip form", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByRole("link", { name: /\bPlan Bucharest/ }).click();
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
  await page.getByRole("button", { name: /^(Plan with AI|Draft days)$/ }).click();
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
