import { expect, test } from "@playwright/test";
import { openTools } from "./studio-tools";

test("plans six flexible Bucharest days and confirms dates inside Planner", async ({ page }) => {
  await page.goto("/plan/prompt");
  await page.getByLabel("Your trip idea").fill("Plan a six-day December trip to Bucharest for four friends. We like gardens and food.");
  await page.getByRole("button", { name: "Review trip brief" }).click();
  await expect(page.getByLabel("Decide exact dates later")).toBeChecked();
  await expect(page.getByLabel("Trip duration (days)")).toHaveValue("6");
  await expect(page.getByLabel(/Preferred travel month/)).toHaveValue("12");
  await page.getByLabel("Time zone for destination 1").fill("Europe/Bucharest");
  await page.route("**/api/v1/trip-briefs/place-references", route => route.fulfill({json: { anchor: "Bucharest", places: [
    { name: "Cișmigiu Gardens", latitude: 44.437, longitude: 26.088, category: "Nature", article_id: 654925 },
    { name: "Carol Park", latitude: 44.412, longitude: 26.096, category: "Nature", article_id: 581520 },
  ] }}));
  await page.getByRole("button", { name: "Plan with AI" }).click();
  await expect(page.getByRole("heading", { name: "Bucharest trip", exact: true })).toBeVisible();
  const root = new URL(page.url()).pathname.replace(/\/studio$/, "");
  const draftView = page.getByRole("group", { name: "Studio view" });
  const savedStops = async () => (await (await page.request.get("/api/v1" + root + "/draft")).json()).stops;
  await expect(page.getByText("Suggestions ready")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add proposed visits" })).toBeVisible();
  expect(await savedStops()).toHaveLength(0);
  await page.getByRole("button", { name: "Map Cișmigiu Gardens" }).click();
  await expect(page.getByRole("button", { name: "Preview Cișmigiu Gardens suggestion" })).toHaveAttribute("aria-pressed", "true");
  if (await draftView.isVisible()) await draftView.getByRole("button", { name: "AI", exact: true }).click();
  await page.getByRole("button", { name: "Dismiss Carol Park" }).click();
  await page.getByRole("button", { name: "Add Cișmigiu Gardens" }).click();
  await expect.poll(async () => (await savedStops()).length).toBe(1);
  if (await draftView.isVisible()) await draftView.getByRole("button", { name: "List", exact: true }).click();
  await page.getByRole("button", { name: "Add a stop" }).click();
  const add = page.getByRole("dialog", { name: "Add a draft stop" });
  await add.getByLabel("Stop name").fill("Therme Spa");
  await add.getByRole("button", { name: "Save stop" }).click();
  const therme = page.getByRole("button", { name: /^Therme Spa/ });
  await expect(therme).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(therme).toHaveCount(0);
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(therme).toBeVisible();
  expect(await savedStops()).toHaveLength(2);
  if (await draftView.isVisible()) await draftView.getByRole("button", { name: "Map", exact: true }).click();
  await expect(page.getByRole("button", { name: /Show Cișmigiu Gardens/ })).toBeVisible();
  await page.getByRole("button", { name: "Share draft" }).click();
  const share = page.getByRole("dialog", { name: "Share draft" });
  await share.getByLabel("Invite role").selectOption("editor");
  await share.getByRole("button", { name: "Create invitation" }).click();
  await expect(share.getByLabel("Invitation link")).toHaveValue(/\/join#/);
  await page.keyboard.press("Escape");
  await page.goto("/trips");
  await page.getByRole("link", { name: /Bucharest trip.*Draft/ }).click();
  await page.getByRole("button", { name: "Choose dates" }).click();
  const calendar = page.getByRole("dialog", { name: "Choose travel dates" });
  await calendar.getByLabel("Start date").fill("2027-12-06");
  await calendar.getByRole("button", { name: "Preview calendar" }).click();
  await expect(calendar.getByText(/Day 6.*Dec 11.*Bucharest/)).toBeVisible();
  await calendar.getByRole("button", { name: "Confirm dates" }).click();
  await expect(page.getByRole("button", { name: /^Therme Spa/ }).first()).toBeVisible();

  const switcher = page.getByRole("group", { name: "Studio view" });
  if (await switcher.isVisible()) await switcher.getByRole("button", { name: "AI", exact: true }).click();
  const assistant = page.getByRole("region", { name: "Planning assistant" });
  await openTools(page);
  await assistant.getByLabel("What should TripWeave check or change?").fill("Move our spa visit to Thursday morning");
  await assistant.getByRole("button", { name: "Run planner" }).click();
  await expect(assistant.getByRole("button", { name: "Approve and apply" })).toBeVisible();
  expect((await (await page.request.get("/api/v1" + root)).json()).activities.find((row: {place: {name: string}}) => row.place.name === "Therme Spa").day).toBe("2027-12-06");
  await assistant.getByRole("button", { name: "Approve and apply" }).click();
  await expect.poll(async () => (await (await page.request.get("/api/v1" + root)).json()).activities.find((row: {place: {name: string}}) => row.place.name === "Therme Spa").day).toBe("2027-12-09");
  await page.unroute("**/api/v1/trip-briefs/place-references");
  await page.route("**/api/v1/trip-briefs/place-references", route => route.fulfill({json: { anchor: "Bucharest", places: [
    { name: "Caru cu Bere", latitude: 44.432, longitude: 26.098, category: "Other", article_id: 123456 },
  ] }}));
  if (await switcher.isVisible()) await switcher.getByRole("button", { name: "List", exact: true }).click();
  await page.getByRole("group", { name: "Itinerary panel" }).getByRole("button", { name: "Ideas", exact: true }).click();
  await page.getByText("Find nearby places", { exact: true }).click();
  await page.getByLabel("Place type").selectOption("Food");
  await page.getByRole("button", { name: "Find places", exact: true }).click();
  await page.getByRole("button", { name: "Map Caru cu Bere" }).click();
  await expect(page.getByRole("button", { name: "Preview Caru cu Bere suggestion" })).toBeVisible();
  await page.getByRole("button", { name: "Add Caru cu Bere to day" }).click();
  await expect.poll(async () => (await (await page.request.get("/api/v1" + root)).json()).activities.some((row: {place: {name: string}}) => row.place.name === "Caru cu Bere")).toBeTruthy();
  if (await switcher.isVisible()) await switcher.getByRole("button", { name: "List", exact: true }).click();
  await page.getByRole("button", { name: "Undo edit", exact: true }).click();
  await expect.poll(async () => (await (await page.request.get("/api/v1" + root)).json()).activities.some((row: {place: {name: string}}) => row.place.name === "Caru cu Bere")).toBeFalsy();
  await page.getByRole("button", { name: "Redo edit", exact: true }).click();
  await expect.poll(async () => (await (await page.request.get("/api/v1" + root)).json()).activities.some((row: {place: {name: string}}) => row.place.name === "Caru cu Bere")).toBeTruthy();
  await page.goto(root + "/today?day=2027-12-09");
  await expect(page.getByText("Therme Spa", { exact: true }).first()).toBeVisible();
});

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
  await page.getByRole("button", { name: "Plan with AI" }).click();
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
  await expect(page.getByText("Straight-line estimate", { exact: true })).toBeVisible();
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
