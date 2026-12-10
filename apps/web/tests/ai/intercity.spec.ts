import { expect, test } from "@playwright/test";

test("compares driving and transit against the cities and departure in the trip", async ({ page }) => {
  await page.request.post("/api/v1/auth/guest");
  const response = await page.request.post("/api/v1/trips", { data: {
    name: "Portugal by train", destinations: ["Lisbon, Portugal", "Porto, Portugal"],
    start_date: "2027-05-10", end_date: "2027-05-12", timezone: "Europe/Lisbon",
  } });
  expect(response.status()).toBe(201);
  const trip = await response.json();
  await page.goto(`/trips/${trip.id}/stages`);
  const panel = page.getByRole("region", { name: "Intercity route comparison" });
  await panel.getByText("Check routes between two cities", { exact: true }).click();
  await panel.getByLabel("Departure date").fill("2027-05-11");
  await panel.getByLabel("Local departure time").fill("10:30");
  await panel.getByRole("button", { name: "Find driving and transit options" }).click();
  const estimates = panel.getByRole("list", { name: "Route estimates" });
  await expect(estimates.getByText(/Public transit · Google Maps/)).toBeVisible();
  await expect(estimates.getByText(/Drive · Google Maps/)).toBeVisible();
  await expect(estimates.getByRole("link", { name: "Open directions" })).toHaveCount(2);
});

test("compares live estimates for an entire trip and confirms a shorter city order", async ({ page }) => {
  await page.request.post("/api/v1/auth/guest");
  const cities = ["Lisbon, Portugal", "Porto, Portugal", "Coimbra, Portugal", "Faro, Portugal"];
  const response = await page.request.post("/api/v1/trips", { data: {
    name: "Four cities in Portugal", destinations: cities,
    start_date: "2027-05-10", end_date: "2027-05-15", timezone: "Europe/Lisbon",
  } });
  expect(response.status()).toBe(201);
  const trip = await response.json();
  await page.goto(`/trips/${trip.id}/stages`);
  const panel = page.getByRole("region", { name: "Intercity route comparison" });
  await panel.getByLabel("Include Google Maps estimates").check();
  await panel.getByRole("button", { name: "Compare city orders" }).click();
  const options = panel.getByRole("region", { name: "Alternative city orders" });
  await expect(options.getByText("2 hr 10 min shorter", { exact: false })).toBeVisible();
  await options.getByText("Legs and sources", { exact: true }).click();
  await expect(options.getByRole("link", { name: "Open directions" })).toHaveCount(3);
  await expect(panel.getByRole("list", { name: "Saved city order" }).getByRole("listitem").nth(1)).toHaveText(cities[1]);
  await options.getByRole("button", { name: "Use this order" }).click();
  await options.getByRole("button", { name: "Confirm city order" }).click();
  await expect(panel.getByText("City order saved. You can now assign dates to each stop.")).toBeVisible();
  const saved = await (await page.request.get(`/api/v1/trips/${trip.id}`)).json();
  expect(saved.destinations).toEqual([cities[0], cities[2], cities[1], cities[3]]);
  const evidence = await (await page.request.get(`/api/v1/trips/${trip.id}/intercity/evidence`)).json();
  expect(evidence.estimates).toEqual([]);
});
