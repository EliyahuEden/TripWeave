import { expect, test } from "@playwright/test";

test("empty trips can be archived together from My trips, and the full trip stays", async ({ page }) => {
  await page.request.post("/api/v1/auth/guest");
  const full = await (await page.request.post("/api/v1/trips/sample/lisbon")).json();
  for (const name of ["Unfinished one", "Unfinished two"])
    expect((await page.request.post("/api/v1/trips", { data: { name, destinations: ["Lisbon"], start_date: "2027-06-01",
      end_date: "2027-06-02", timezone: "Europe/Lisbon" } })).ok()).toBe(true);
  await page.goto("/trips");
  await expect(page.getByText("2 of your trips have no stops yet.")).toBeVisible();
  await page.getByRole("button", { name: "Archive empty trips" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Archived 2 empty trips." })).toBeVisible();
  await expect(page.getByText("have no stops yet")).toBeHidden();
  await page.getByRole("button", { name: "Active", exact: true }).click();
  await expect(page.getByText(full.name).first()).toBeVisible();
  await expect(page.getByText("Unfinished one")).toBeHidden();
  await page.getByRole("button", { name: "Archived", exact: true }).click();
  await expect(page.getByText("Unfinished one")).toBeVisible();
});
