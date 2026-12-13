import { expect, test } from "@playwright/test";

test("the studio and trip mode show the day's sunrise and sunset in its city", async ({ page }) => {
  await page.request.post("/api/v1/auth/guest");
  const trip = await (await page.request.post("/api/v1/trips/sample/lisbon")).json();
  const daylight = await (await page.request.get(`/api/v1/trips/${trip.id}/daylight`)).json() as { date: string; sunrise: string; sunset: string }[];
  const first = daylight.find(day => day.date === trip.start_date)!;
  expect(first.sunrise).toMatch(/^0[5-8]:\d\d$/);
  const line = `Sunrise ${first.sunrise} · Sunset ${first.sunset}`;
  await page.goto(`/trips/${trip.id}/studio?day=${trip.start_date}`);
  await expect(page.locator(".tp-daylight")).toHaveText(line);
  await page.goto(`/trips/${trip.id}/today?day=${trip.start_date}`);
  await expect(page.locator(".daylight")).toHaveText(line);
});
