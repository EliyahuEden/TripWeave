import { expect, test } from "@playwright/test";

test("an unknown page is branded and leads back to the trips", async ({ page }) => {
  const response = await page.goto("/no-such-page");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "This page does not exist" })).toBeVisible();
  await expect(page.getByRole("link", { name: "My trips" }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Plan a trip" }).first()).toBeVisible();
});
