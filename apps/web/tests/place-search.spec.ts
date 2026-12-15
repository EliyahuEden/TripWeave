import { expect, test } from "@playwright/test";
import { showView } from "./studio-tools";
import type { Trip } from "../app/types";

test("the main place search falls back to Wikipedia references and names the source", async ({ page }) => {
  expect((await page.request.post("/api/v1/auth/guest")).status()).toBe(201);
  const trip = await (await page.request.post("/api/v1/trips", { data: {
    name: "Bucharest", destinations: ["Bucharest"], start_date: "2027-05-10", end_date: "2027-05-11", timezone: "Europe/Bucharest" } })).json() as Trip;
  let asked: { article?: string; keywords?: string } = {};
  await page.route("**/api/v1/trip-briefs/place-references", route => {
    asked = route.request().postDataJSON();
    return route.fulfill({ json: { anchor: "Bucharest", places: [
      { name: "Caru cu Bere", latitude: 44.432, longitude: 26.098, category: "Food", article_id: 123456 }] } });
  });
  await page.goto(`/trips/${trip.id}/studio`);
  await showView(page, "List");
  await page.getByRole("group", { name: "Itinerary panel" }).getByRole("button", { name: "Ideas", exact: true }).click();
  await page.getByLabel("Search places").fill("old tavern");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const card = page.locator(".studio-discovery li").filter({ hasText: "Caru cu Bere" });
  await expect(card).toContainText("Wikipedia reference");
  await expect(card.getByRole("link", { name: "Source" })).toHaveAttribute("href", /curid=123456/);
  expect(asked).toMatchObject({ article: "Bucharest", keywords: "old tavern" });
});
