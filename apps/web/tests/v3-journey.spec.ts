import { expect, test } from "@playwright/test";
import { openTools, showView } from "./studio-tools";

test("researches multiple cities in order and leaves failed cities editable", async ({ page }) => {
  await page.goto("/plan/prompt");
  await page.getByLabel("Your trip idea").fill("Plan six days in Bucharest for four friends.");
  await page.getByRole("button", { name: "Review trip brief" }).click();
  await page.getByLabel("Time zone for destination 1").fill("Europe/Bucharest");
  await page.getByRole("button", { name: "Add destination", exact: true }).click();
  await page.getByLabel("Destination 2", { exact: true }).fill("Sofia");
  await page.getByLabel("Time zone for destination 2").fill("Europe/Sofia");
  await page.getByLabel("Days at destination 1").fill("3");
  await page.getByLabel("Days at destination 2").fill("3");
  await page.getByLabel("First day is a travel day").nth(1).check();
  const requests: object[] = [];
  let finishSofia!: () => void;
  const sofiaReady = new Promise<void>(resolve => { finishSofia = resolve; });
  let retry = false;
  await page.route("**/api/v1/trip-briefs/place-references", async route => {
    const body = route.request().postDataJSON();
    requests.push(body);
    if (body.city_id === "683506") return route.fulfill({json: { places: [
      { name: "Romanian Athenaeum", latitude: 44.441, longitude: 26.097, category: "Culture", article_id: 92402 },
    ] }});
    if (!retry) {
      await sofiaReady;
      return route.fulfill({status: 503, json: {detail: "Research unavailable."}});
    }
    return route.fulfill({json: { places: [
      { name: "National Palace of Culture", latitude: 42.685, longitude: 23.319, category: "Culture", article_id: 245476 },
    ] }});
  });
  await page.getByRole("button", { name: /^(Plan with AI|Draft days)$/ }).click();
  try {
    await expect(page.getByText("Searching place references")).toBeVisible();
    await expect(page.getByRole("button", { name: "Add Romanian Athenaeum" })).toBeDisabled();
  } finally { finishSofia(); }
  await expect(page.getByText("Research unavailable. You can retry.")).toBeVisible();
  expect(requests).toMatchObject([{ city_id: "683506", match_titles: true }, { city_id: "727011", match_titles: true }]);
  await page.getByRole("button", { name: "Add proposed visits" }).click();
  const root = new URL(page.url()).pathname.replace(/\/studio$/, "");
  const savedStops = async () => (await (await page.request.get("/api/v1" + root + "/draft")).json()).stops;
  await expect.poll(async () => (await savedStops()).map((stop: { day: number }) => stop.day)).toEqual([1]);
  retry = true;
  await page.getByRole("button", { name: "Retry research" }).click();
  await expect(page.getByRole("button", { name: "Add National Palace of Culture" })).toBeVisible();
  await page.getByRole("button", { name: "Add proposed visits" }).click();
  await expect.poll(async () => (await savedStops()).map((stop: { day: number }) => stop.day)).toEqual([1, 5]);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Bucharest · Sofia trip", exact: true })).toBeVisible();
  expect(requests).toMatchObject([{ city_id: "683506" }, { city_id: "727011" }, { city_id: "727011" }]);
});

test("researches a fully qualified destination and can change the search category", async ({ page }) => {
  await page.request.post("/api/v1/auth/guest");
  const response = await page.request.post("/api/v1/journey-drafts", { data: {
    name: "Romano Banco trip", request_key: crypto.randomUUID(),
    destinations: [{ name: "Romano Banco, Lombardy, Italy", timezone: "Europe/Rome", days: 6 }],
  } });
  expect(response.status()).toBe(201);
  const trip = await response.json();
  const queries: object[] = [];
  await page.route("**/api/v1/trip-briefs/place-references", route => {
    const query = route.request().postDataJSON();
    queries.push(query);
    return route.fulfill({json: {anchor: "Romano Banco, Lombardy, Italy", places: query.keywords === "museum" ? [] : [
      { name: "Niso Fumagalli Rose Garden", latitude: 45.481, longitude: 9.18, category: "Nature", article_id: 432 },
    ]}});
  });
  await page.goto(`/trips/${trip.id}/studio`);
  const view = page.getByRole("group", { name: "Studio view" });
  if (await view.isVisible()) await view.getByRole("button", { name: "AI", exact: true }).click();
  await page.getByRole("button", { name: "Research and suggest visits" }).click();
  await expect(page.getByText("No nearby Wikipedia matches. Try another search category.")).toBeVisible();
  await page.getByLabel("Search category").selectOption("garden");
  await page.getByRole("button", { name: "Research and suggest visits" }).click();
  await expect(page.getByRole("button", { name: "Add Niso Fumagalli Rose Garden" })).toBeVisible();
  expect(queries).toEqual([
    {city_id: "8948705", keywords: "museum", match_titles: true},
    {city_id: "8948705", keywords: "garden", match_titles: true},
  ]);
});

test("can save a blank prompt draft without sending a place lookup", async ({ page }) => {
  await page.goto("/plan/prompt");
  await page.getByLabel("Your trip idea").fill("Plan six days in Bucharest.");
  await page.getByRole("button", { name: "Review trip brief" }).click();
  await page.getByLabel("Time zone for destination 1").fill("Europe/Bucharest");
  let requests = 0;
  await page.route("**/api/v1/trip-briefs/place-references", route => {
    requests++;
    return route.fulfill({json: {places: []}});
  });
  await page.getByRole("button", { name: "Start with a blank draft" }).click();
  await expect(page.getByRole("button", { name: "Add a stop", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Research and suggest visits" })).toBeVisible();
  expect(requests).toBe(0);
});

test("shows the walking route by default, keeps it per day, and lets the traveller hide it", async ({ page }) => {
  await page.request.post("/api/v1/auth/guest");
  const trip = await (await page.request.post("/api/v1/trips/sample/lisbon")).json();
  const asked: string[] = [];
  await page.route("**/api/v1/walking-route", route => {
    const body = route.request().postDataJSON();
    asked.push(JSON.stringify(body.stops));
    return route.fulfill({json: { coordinates: body.stops, duration_seconds: 600, distance_meters: 900,
      legs: body.stops.slice(1).map(() => ({ duration_seconds: 600, distance_meters: 900 })) }});
  });
  await page.goto(`/trips/${trip.id}/studio`);
  await expect(page.getByRole("heading", { name: "Two days in Lisbon" })).toBeVisible();
  const switcher = page.getByRole("group", { name: "Studio view" });
  if (await switcher.isVisible()) await switcher.getByRole("button", { name: "Map", exact: true }).click();
  // Day 1 loads its street route without a click.
  await expect(page.getByText("Walking · 10 min · 0.9 km")).toBeVisible();
  const firstDay = asked[0];
  await page.getByLabel("Map day").selectOption({label: "Trip overview"});
  await expect(page.getByRole("link", { name: "Fix the map · May 10" })).toBeVisible();
  await page.getByLabel("Map day").selectOption({label: "Day 1 · May 10"});
  await expect(page.getByText("Walking · 10 min · 0.9 km")).toBeVisible();
  expect(asked.filter(stops => stops === firstDay)).toHaveLength(1);  // kept, not fetched again
  await page.getByRole("button", { name: "Hide route", exact: true }).click();
  await expect(page.getByText("Walking route hidden", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Show walking route", exact: true }).click();
  await expect(page.getByText("Walking · 10 min · 0.9 km")).toBeVisible();
  expect(asked.filter(stops => stops === firstDay)).toHaveLength(1);
});

test("Done closes the destination list and the companions choice sets the traveller count", async ({ page }) => {
  await page.goto("/plan");
  const where = page.getByLabel("Heading to");
  await where.fill("Zurich");
  await page.getByRole("button", { name: /Use “Zurich”/ }).click();
  await expect(page.getByRole("dialog", { name: "Destinations" })).toBeVisible();
  await page.getByRole("dialog", { name: "Destinations" }).getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("dialog", { name: "Destinations" })).toHaveCount(0);

  await page.getByRole("button", { name: "Preferences" }).click();
  const travelers = page.getByRole("spinbutton", { name: "Travelers" });
  for (const [choice, count] of [["Couple", "2"], ["Solo", "1"], ["Family", "3"]]) {
    await page.getByRole("button", { name: choice, exact: true }).click();
    await expect(travelers).toHaveValue(count);
  }
});
