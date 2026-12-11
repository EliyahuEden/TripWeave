import { expect, test } from "@playwright/test";

test("rotates the live globe when dragged and keeps landmark taps working", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Requires a WebGL-enabled browser with touch injection");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const stage = page.locator(".globe-stage");
  await expect(stage).toHaveAttribute("data-ready", "true", { timeout: 15_000 });
  await expect(stage.locator(".globe-aircraft, .globe-plane")).toHaveCount(0);
  const targets = stage.locator(".globe-marker");
  await expect(targets).toHaveCount(19);
  expect(await targets.evaluateAll(nodes => nodes.every(node => getComputedStyle(node).backgroundImage === "none"))).toBe(true);
  await stage.scrollIntoViewIfNeeded();
  const bounds = (await stage.boundingBox())!;
  const x = Math.round(bounds.x + bounds.width * .47);
  const y = Math.round(bounds.y + bounds.height * .62);
  const positions = () => page.locator(".globe-marker").evaluateAll(markers => markers.map(marker => marker.getAttribute("style")).join("|"));
  const shapes = () => targets.evaluateAll(markers => markers.map(marker => `${(marker as HTMLElement).style.width}/${(marker as HTMLElement).style.height}`).join("|"));
  const before = await positions();
  const originalShapes = await shapes();
  const mobile = test.info().project.name === "mobile";
  const touch = mobile ? await page.context().newCDPSession(page) : null;

  async function drag(fromX: number, fromY: number, dx: number, dy: number) {
    if (touch) {
      await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: fromX, y: fromY }] });
      for (const portion of [.25, .5, .75, 1]) await touch.send("Input.dispatchTouchEvent", {
        type: "touchMove", touchPoints: [{ x: fromX + dx * portion, y: fromY + dy * portion }],
      });
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } else {
      await page.mouse.move(fromX, fromY);
      await page.mouse.down();
      await page.mouse.move(fromX + dx, fromY + dy, { steps: 5 });
      await page.mouse.up();
    }
  }

  await drag(x, y, 90, 0);
  await expect.poll(positions).not.toBe(before);
  await expect.poll(shapes).not.toBe(originalShapes);
  async function exposedMarker() {
    const target = await page.locator(".globe-marker:visible").evaluateAll(markers => markers.find(marker => {
      const { left, top, width, height } = marker.getBoundingClientRect();
      return document.elementFromPoint(left + width / 2, top + height / 2) === marker;
    })?.getAttribute("data-city"));
    expect(target).toBeTruthy();
    return page.locator(`.globe-marker[data-city="${target}"]`);
  }

  const grab = (await (await exposedMarker()).boundingBox())!;
  const previous = await positions();
  await drag(grab.x + grab.width / 2, grab.y + grab.height / 2, 0, 50);
  await expect.poll(positions).not.toBe(previous);
  await expect(page.getByRole("link", { name: "Plan this trip" })).toHaveCount(0);
  const marker = await exposedMarker();
  if (mobile) await marker.tap();
  else await marker.click();
  await expect(page.getByRole("link", { name: "Plan this trip" })).toBeVisible();

  const canvas = stage.locator("canvas");
  const parked = await canvas.screenshot();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect.poll(async () => (await canvas.screenshot()).equals(parked)).toBe(false);
});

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
  await expect(page.getByRole("list", { name: "Ready-to-copy itineraries" }).getByRole("link", { name: /3 days/ })).toHaveCount(9);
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
  await page.getByRole("button", { name: /Date\/Duration/ }).click();
  await page.getByRole("radio", { name: "Exact dates" }).check();
  await page.getByLabel("Start date", { exact: true }).fill("2027-06-09");
  await page.getByLabel("End date", { exact: true }).fill("2027-06-11");
  await page.getByRole("button", { name: "Confirm" }).click();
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
  await expect(page.getByRole("button", { name: "Commitments", exact: true })).toBeVisible({ timeout: 15_000 });
  const switcher = page.getByRole("group", { name: "Studio view" });
  if (await switcher.isVisible()) await switcher.getByRole("button", { name: "AI", exact: true }).click();
  const chat = page.getByRole("region", { name: "Itinerary chat" });
  await chat.getByLabel("Ask about the itinerary").fill("Add Trevi Fountain on Day 3");
  await chat.getByRole("button", { name: "Send message" }).click();
  await chat.getByRole("button", { name: "Apply change" }).click();
  await expect(chat.getByText("Itinerary updated.")).toBeVisible();
});
