import { expect, test, type Page } from "@playwright/test";
import type { Trip } from "../app/types";

async function makeTrip(page: Page) {
  expect((await page.request.post("/api/v1/auth/guest")).status()).toBe(201);
  const created = await page.request.post("/api/v1/trips", { data: {
    name: "Travel management test", destinations: ["Lisbon"], start_date: "2027-05-10",
    end_date: "2027-05-12", timezone: "Europe/Lisbon",
  } });
  expect(created.status()).toBe(201);
  return (await created.json()) as Trip;
}

test("filters the sample catalog, saves a place, and prefills the trip editor", async ({ page }) => {
  const trip = await makeTrip(page);
  await page.goto("/explore");
  await page.getByLabel("Search places").fill("belem tower");
  await expect(page.getByRole("heading", { name: "Belém Tower" })).toBeVisible();
  await page.getByRole("button", { name: "Save place", exact: true }).click();
  await expect(page.getByRole("button", { name: "Remove from saved" })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Saved only" }).click();
  await expect(page.getByRole("heading", { name: "Belém Tower" })).toBeVisible();
  await page.getByRole("link", { name: "Add to trip", exact: true }).click();
  await expect(page).toHaveURL(new RegExp("/trips/" + trip.id + "/studio"));
  const form = page.getByRole("dialog", { name: "Add an activity" });
  await expect(form.getByLabel("Place source")).toHaveValue("lisbon-tower");
  await form.getByRole("button", { name: "Add activity" }).click();
  await expect(page.locator(".timeline")).toContainText("Belém Tower");
});

test("reviews a pasted fixed visit before applying and shows it in full trip mode", async ({ page }) => {
  const trip = await makeTrip(page);
  await page.goto("/trips/" + trip.id + "/studio");
  await page.getByRole("button", { name: "Import visits" }).click();
  const dialog = page.getByRole("dialog", { name: "Import an itinerary" });
  await dialog.getByLabel("Paste itinerary rows").fill("2027-05-11\t10:00\t60\tCoffee tour\tfixed");
  await dialog.getByRole("button", { name: "Preview import" }).click();
  await expect(dialog.getByRole("list", { name: "Imported visits preview" })).toContainText("Locked on approval");
  expect((await (await page.request.get("/api/v1/trips/" + trip.id)).json()).activities).toHaveLength(0);
  await dialog.getByRole("button", { name: "Approve import" }).click();
  await expect(dialog.getByText("Imported visits added.")).toBeVisible();
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await page.getByRole("button", { name: "Trip mode", exact: true }).click();
  await page.getByRole("link", { name: "Open full trip mode" }).click();
  await expect(page).toHaveURL(/\/today\?day=/);
  await page.getByLabel("Day in trip").selectOption("2027-05-11");
  await expect(page.getByRole("listitem").filter({ hasText: "Coffee tour" })).toContainText("Locked commitment");
  const exportFile = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download itinerary" }).click();
  expect((await exportFile).suggestedFilename()).toBe("tripweave-itinerary.html");
});


test("records a cross-zone transfer, shows its revision, and reads it in Trip Mode", async ({ page }) => {
  const trip = await makeTrip(page);
  await page.goto("/trips/" + trip.id + "/studio");
  await page.getByRole("button", { name: "Journey details" }).click();
  const details = page.getByRole("dialog", { name: "Journey details" });
  await details.getByText("Add a fixed commitment", { exact: true }).click();
  await details.getByLabel("Commitment name").fill("Flight to New York");
  await details.getByLabel("Start time", { exact: true }).fill("09:00");
  await details.getByLabel("End time", { exact: true }).fill("08:00");
  await details.getByLabel("End timezone", { exact: true }).fill("America/New_York");
  await details.getByRole("button", { name: "Save commitment" }).click();
  await expect(details.getByText("Flight to New York", { exact: true })).toBeVisible();
  await details.getByText("Revision history", { exact: true }).click();
  await expect(details.getByText("Added a fixed commitment", { exact: true })).toBeVisible();
  await details.getByRole("button", { name: "Close dialog" }).click();
  await page.goto("/trips/" + trip.id + "/today");
  await expect(page.getByText("Flight to New York", { exact: true })).toBeVisible();
  await expect(page.getByText(/America\/New_York/)).toBeVisible();
});
