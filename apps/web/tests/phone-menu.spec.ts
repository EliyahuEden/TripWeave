import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 375, height: 812 } });

test("on a phone the menu lists the trip actions with words and opens them", async ({ page }) => {
  await page.request.post("/api/v1/auth/guest");
  const trip = await (await page.request.post("/api/v1/trips/sample/lisbon")).json();
  await page.goto(`/trips/${trip.id}/studio`);
  await page.locator("details.tp-menu summary:visible").first().click();
  const actions = page.getByRole("navigation", { name: "Trip actions" });
  for (const label of ["Commitments", "Import visits", "Trip details", "Trip history", "People & sharing"])
    await expect(actions.getByRole("button", { name: label })).toBeVisible();
  await actions.getByRole("button", { name: "Trip details" }).click();
  await expect(page.getByRole("heading", { name: "Trip details" })).toBeVisible();
  await expect(actions).toBeHidden();
});

test("on a desktop screen the labelled trip actions stay out of the menu", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.request.post("/api/v1/auth/guest");
  const trip = await (await page.request.post("/api/v1/trips/sample/lisbon")).json();
  await page.goto(`/trips/${trip.id}/studio`);
  await page.locator("details.tp-menu summary:visible").first().click();
  await expect(page.getByRole("navigation", { name: "Trip actions" })).toBeHidden();
});
