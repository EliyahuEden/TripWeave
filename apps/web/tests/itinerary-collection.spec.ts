import { expect, test } from "@playwright/test";

test("shows the day scene and the city strip with every photograph credited and a start link for each city", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "The world is yours to explore." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Watch a day come together." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Where to first?" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Sample day in Chengdu" }).getByText("Chengdu Panda Base")).toBeVisible();
  // A photograph never appears without its credit, and a credit is never hidden.
  await page.getByRole("group", { name: "Choose a destination" }).getByRole("button", { name: "Tokyo" }).click();
  await expect(page.getByRole("region", { name: "Chosen destination" }).locator(".destination-photo-credit a").first()).toBeVisible();
  // The card names the Explore guide's trip length and its first stops, from the real guide.
  await expect(page.getByRole("region", { name: "Chosen destination" })).toContainText("3 days in Tokyo");
  await expect(page.getByRole("region", { name: "Chosen destination" })).toContainText("Sensō-ji · Meiji Shrine · Hamarikyu Gardens");
  const photos = page.locator(".place-card figure, .day-photo");
  await expect(photos).toHaveCount(2);
  expect(await photos.evaluateAll(nodes => nodes.every(node => node.querySelector(".destination-photo-credit a")))).toBe(true);
  await expect(page.locator(".globe-credit a")).toBeVisible();
  await expect(page.locator(".city-credits .destination-photo-credit a").first()).toBeVisible();
  expect(await page.locator(".city-credits .destination-photo-credit").count()).toBe(8);
  await expect(page.getByRole("link", { name: /\bPlan [A-Z]/ })).toHaveCount(8);
  // The globe is a picture to a screen reader; the row of names is the way in.
  await expect(page.locator("canvas:not([aria-hidden='true'])")).toHaveCount(0);
});

test("leaves everything visible and still when reduced motion is on", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const state = await page.evaluate(() => [...document.querySelectorAll(".hero-line, .hero-sub, .hero-actions, .globe-frame, .day-stop, .city-item")]
    .map(node => ({ opacity: getComputedStyle(node).opacity, moved: (node as HTMLElement).style.transform !== "" })));
  expect(state.length).toBeGreaterThan(14);
  expect(state.every(item => item.opacity === "1" && !item.moved)).toBe(true);
  await expect(page.locator(".day-scene")).not.toHaveClass(/day-live/);
});

test("plays the intro, and on a wide screen pins the day and runs its clock as the page scrolls", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  await expect.poll(() => page.locator(".hero-sub").evaluate(node => getComputedStyle(node).opacity), { timeout: 8_000 }).toBe("1");
  await expect(page.locator(".hero-char").first()).toBeAttached();
  if (test.info().project.name === "mobile") {
    await expect(page.locator(".day-scene")).not.toHaveClass(/day-live/);
    return;
  }
  await expect(page.locator(".day-scene")).toHaveClass(/day-live/);
  await expect(page.locator(".day-clock")).toHaveText("09:00");
  await page.locator(".day-scene").scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, 1500);
  await expect.poll(() => page.locator(".day-clock").textContent(), { timeout: 8_000 }).not.toBe("09:00");
});

test("carries a chosen city from the home page into the plan", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByRole("link", { name: /\bPlan Bucharest/ }).click();
  await expect(page).toHaveURL(/\/plan\?destination=bucharest/);
});


test("opens a complete Explore itinerary and copies it into Planner", async ({ page }) => {
  await page.goto("/explore");
  await expect(page.getByRole("list", { name: "Ready-to-copy itineraries" }).getByRole("link", { name: /3 days/ })).toHaveCount(9);
  await expect(page.getByRole("link", { name: /Rome.*3 days/i })).toBeVisible();
  await page.getByRole("link", { name: /Rome.*3 days/i }).click();
  await expect(page.getByRole("heading", { name: /Day 3/ })).toBeVisible();
  await page.getByRole("button", { name: "Save guide as draft" }).click();
  await expect(page.getByRole("navigation", { name: "Trip days" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Colosseum/ }).first()).toBeVisible();
  await page.goto("/trips");
  const saved = page.getByRole("link", { name: /Rome through the ages/ });
  await expect(saved.locator("img")).toHaveAttribute("src", "/destinations/rome.webp");
});

test("carries exact dates through a complete AI draft even if place lookup fails", async ({ page }) => {
  test.setTimeout(60_000); // a long flow that passes alone in 7 s but can pass 30 s when every worker is busy
  await page.route("**/api/v1/trip-briefs/place-references", route => route.fulfill({ status: 503 }));
  await page.goto("/plan?destination=rome");
  await page.getByRole("button", { name: /Date\/Duration/ }).click();
  await page.getByRole("radio", { name: "Exact dates" }).check();
  await page.getByLabel("Start date", { exact: true }).fill("2027-06-09");
  await page.getByLabel("End date", { exact: true }).fill("2027-06-11");
  await page.getByRole("button", { name: "Confirm" }).click();
  await page.getByRole("button", { name: /^(Plan with AI|Draft days)$/ }).click();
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
  await expect(page.locator(".tp-trip-title h1")).toBeVisible({ timeout: 15_000 });
  const switcher = page.getByRole("group", { name: "Studio view" });
  if (await switcher.isVisible()) await switcher.getByRole("button", { name: "AI", exact: true }).click();
  const chat = page.getByRole("region", { name: "Itinerary chat" });
  // Confirming dates reloads the studio once more; a message typed before that reload is gone, so type it again until it sticks.
  await expect(async () => {
    await chat.getByLabel("Ask about the itinerary").fill("Add Trevi Fountain on Day 3");
    await chat.getByRole("button", { name: "Send message" }).click({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await chat.getByRole("button", { name: "Apply change" }).click();
  await expect(chat.getByText("Itinerary updated.")).toBeVisible();
});
