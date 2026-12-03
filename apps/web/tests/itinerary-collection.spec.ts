import { expect, test } from "@playwright/test";

test("keeps the homepage to the globe and offers landmarks on every continent", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "The world is yours to explore." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "How it works" })).toHaveCount(0);
  await page.getByRole("button", { name: "Antarctica", exact: true }).click();
  await expect(page.getByRole("button", { name: "Port Lockroy", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "McMurdo Station", exact: true })).toBeVisible();
});

test("opens a complete Explore itinerary and copies it into Planner", async ({ page }) => {
  await page.goto("/explore");
  await expect(page.getByRole("list", { name: "Ready-to-copy itineraries" }).getByRole("link", { name: /3 days/ })).toHaveCount(10);
  await expect(page.getByRole("link", { name: /Rome.*3 days/i })).toBeVisible();
  await page.getByRole("link", { name: /Rome.*3 days/i }).click();
  await expect(page.getByRole("heading", { name: /Day 3/ })).toBeVisible();
  await page.getByRole("button", { name: "Copy to My Trips" }).click();
  await expect(page.getByRole("navigation", { name: "Trip days" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Colosseum/ }).first()).toBeVisible();
  await page.goto("/trips");
  const saved = page.getByRole("link", { name: /Rome through the ages/ });
  await expect(saved.locator("img")).toHaveAttribute("src", "/destinations/rome.webp");
});

test("carries exact dates through a complete AI draft even if place lookup fails", async ({ page }) => {
  await page.route("**/api/v1/trip-briefs/place-references", route => route.fulfill({ status: 503 }));
  await page.goto("/plan?destination=rome");
  await page.getByRole("radio", { name: "Exact dates" }).check();
  await page.getByLabel("Start date", { exact: true }).fill("2027-06-09");
  await page.getByLabel("End date", { exact: true }).fill("2027-06-11");
  await page.getByRole("button", { name: "Plan with AI", exact: true }).click();
  await expect(page).toHaveURL(/\/trips\/[^/]+\/studio\?plan=full&start=2027-06-09/, { timeout: 15_000 });
  const add = page.getByRole("button", { name: "Add proposed visits" });
  await expect(add).toBeVisible();
  await add.click();
  await page.getByRole("button", { name: "Choose dates" }).click();
  const dialog = page.getByRole("dialog", { name: "Choose travel dates" });
  await expect(dialog.getByLabel("Start date", { exact: true })).toHaveValue("2027-06-09");
  await dialog.getByRole("button", { name: "Preview calendar" }).click();
  await expect(dialog.getByText(/Day 3 · Jun 11, 2027/)).toBeVisible();
  await dialog.getByRole("button", { name: "Confirm dates" }).click();
  await expect(page.getByRole("button", { name: "Journey details" })).toBeVisible({ timeout: 15_000 });
  const switcher = page.getByRole("group", { name: "Studio view" });
  if (await switcher.isVisible()) await switcher.getByRole("button", { name: "AI", exact: true }).click();
  const chat = page.getByRole("region", { name: "Itinerary chat" });
  await chat.getByLabel("Ask about the itinerary").fill("Add Trevi Fountain on Day 3");
  await chat.getByRole("button", { name: "Send message" }).click();
  await chat.getByRole("button", { name: "Apply change" }).click();
  await expect(chat.getByText("Itinerary updated.")).toBeVisible();
});
