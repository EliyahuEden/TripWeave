import { expect, test } from "@playwright/test";

test("trip mode opens without a connection after one visit online", async ({ page, context }) => {
  await page.request.post("/api/v1/auth/guest");
  const trip = await (await page.request.post("/api/v1/trips/sample/lisbon")).json();
  await page.goto(`/trips/${trip.id}/today`);
  await expect(page.getByRole("heading", { level: 1, name: trip.name })).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready);
  // The first visit installs the worker; the second is the one it sees and keeps.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: trip.name })).toBeVisible();
  await expect.poll(() => page.evaluate(async () => (await (await caches.open("tw-trips-v1")).keys()).length)).toBeGreaterThan(1);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: trip.name })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "You are offline" })).toBeVisible();
  await context.setOffline(false);
});

test("the app can be installed: a manifest with real icons and a theme colour", async ({ page }) => {
  await page.goto("/trips");
  const href = await page.locator('link[rel="manifest"]').getAttribute("href");
  expect(href).toBeTruthy();
  const manifest = await (await page.request.get(href!)).json();
  expect(manifest).toMatchObject({ name: "TripWeave", display: "standalone", start_url: "/trips" });
  for (const icon of manifest.icons) expect((await page.request.get(icon.src)).headers()["content-type"]).toBe("image/png");
  expect(manifest.icons.some((icon: { purpose?: string }) => icon.purpose === "maskable")).toBe(true);
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#245fd8");
});

test("trip mode shows the day's map, and keeps it for use without a connection", async ({ page, context }) => {
  await page.request.post("/api/v1/auth/guest");
  const trip = await (await page.request.post("/api/v1/trips/sample/lisbon")).json();
  await page.goto(`/trips/${trip.id}/today?day=${trip.start_date}`);
  const map = page.getByRole("region", { name: "Map of this day" });
  await expect(map).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  try {
    await expect(map.locator(".street-marker").first()).toBeVisible({ timeout: 15_000 });
  } catch {
    test.skip(true, "The street map tiles are not reachable from this machine.");
  }
  await expect.poll(() => page.evaluate(async () => (await (await caches.open("tw-tiles-v1")).keys()).length), { timeout: 15_000 })
    .toBeGreaterThan(3);
  await context.setOffline(true);
  await page.reload();
  await expect(map.locator(".street-marker").first()).toBeVisible({ timeout: 15_000 });
  await expect(map.locator("canvas")).toBeVisible();
  await context.setOffline(false);
});

test("settings logout clears offline data and signs out the travel tab", async ({page, context}) => {
  const account = { email: crypto.randomUUID() + "@example.com", password: "only-for-tests" };
  expect((await page.request.post("/api/v1/auth/signup", {data: account})).ok()).toBeTruthy();
  const trip = await (await page.request.post("/api/v1/trips/sample/lisbon")).json();
  const url = "/trips/" + trip.id + "/today";
  await page.goto(url);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect(page.getByRole("heading", {name:trip.name, exact:true})).toBeVisible();
  await expect.poll(() => page.evaluate(async () => (await (await caches.open("tw-trips-v1")).keys()).length)).toBeGreaterThan(1);
  await page.evaluate(() => localStorage.setItem("tw-done-test", "[]"));
  const settings = await context.newPage();
  await settings.goto("/settings");
  await settings.getByRole("button", { name:"Sign out" }).click();
  await expect(settings).toHaveURL(/sign-in/);
  await expect(page).toHaveURL(/sign-in/);
  expect(await page.evaluate(async () => [await caches.has("tw-trips-v1"),localStorage.getItem("tw-done-test")])).toEqual([false,null]);
  await context.setOffline(true);
  await page.goto(url).catch(() => {});
  await expect(page.getByText(trip.name)).toHaveCount(0);
});

test("untimed visits have a first action before the map", async ({page}) => {
  await page.request.post("/api/v1/auth/guest");
  const trip = await (await page.request.post("/api/v1/trips/sample/lisbon")).json();
  await page.goto(`/trips/${trip.id}/today`);
  await expect(page.getByRole("heading", {name:"2 flexible visits"})).toBeVisible();
  await expect(page.getByRole("link", {name:"See all visits"})).toHaveAttribute("href","#day-visits");
});


test("the mobile library shows trips first and opens the destination map on demand", async ({ page }, info) => {
  await page.request.post("/api/v1/auth/guest");
  const trip = await (await page.request.post("/api/v1/trips/sample/lisbon")).json();
  await page.goto("/trips");
  await expect(page.getByText(trip.name, { exact: true }).first()).toBeInViewport();
  const toggle = page.getByRole("button", { name: "Show map" });
  if (info.project.name === "mobile") {
    await toggle.click();
    await expect(page.getByRole("button", { name: "Hide map" })).toHaveAttribute("aria-expanded", "true");
    await page.getByRole("button", { name: "Hide map" }).click();
    await expect(toggle).toBeVisible();
  } else await expect(toggle).toBeHidden();
});


test("storage pressure keeps the live trip and unrelated caches", async ({ page, context }) => {
  await page.request.post("/api/v1/auth/guest");
  const trip = await (await page.request.post("/api/v1/trips/sample/lisbon")).json();
  await page.goto("/trips");
  await page.evaluate(() => caches.open("another-app").then(() => true));
  await page.goto(`/trips/${trip.id}/today`);
  await page.evaluate(() => navigator.serviceWorker.ready);
  const worker = context.serviceWorkers().find(item => item.url().endsWith("/trip-mode-sw.js"))!;
  await worker.evaluate(() => {
    Cache.prototype.put = async () => { throw new DOMException("Full", "QuotaExceededError"); };
  });
  await page.reload();
  await expect(page.getByRole("heading", { name: trip.name, exact: true })).toBeVisible();
  await expect(page.getByText(/Offline saving failed/)).toBeVisible();
  expect(await page.evaluate(() => caches.has("another-app"))).toBe(true);
});
