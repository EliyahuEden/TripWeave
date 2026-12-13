import { expect, test } from "@playwright/test";

test("a signed-out visitor gets the trip shelf in the first paint and no map library until they use the page", async ({ page }) => {
  const styles: string[] = [];
  await page.route("https://tiles.openfreemap.org/**", route => { styles.push(route.request().url()); return route.abort(); });
  // The server's own HTML already has the signed-out text, without waiting for a session request.
  const html = await (await page.request.get("/plan")).text();
  expect(html).toContain("Sign in to open your saved itineraries");
  await page.goto("/plan");
  await expect(page.getByRole("region", { name: "My trips" })).toContainText("Sign in to open your saved itineraries");
  await page.waitForTimeout(2500);
  expect(styles).toEqual([]);
  // Using the page starts the live map once it is on screen.
  await page.locator(".destination-map").scrollIntoViewIfNeeded();
  await page.keyboard.press("Tab");
  await expect.poll(() => styles.length, { timeout: 15_000 }).toBeGreaterThan(0);
});

test("the other ways to start are tall enough to tap", async ({ page }) => {
  await page.goto("/plan");
  const links = page.getByRole("navigation", { name: "Other ways to start" }).getByRole("link");
  await expect(links).toHaveCount(4);
  for (const box of await links.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().height)))
    expect(box).toBeGreaterThanOrEqual(24);
});
