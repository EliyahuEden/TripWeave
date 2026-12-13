import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

declare global { interface Window { globeContexts: WebGLRenderingContext[]; curtains: number } }

/** Counts what the page would otherwise hide: every WebGL context the globe opens, and every flight that was shown. */
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.globeContexts = [];
    window.curtains = 0;
    const open = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
      const context = (open as (...values: unknown[]) => unknown).apply(this, args);
      if (context && this.className === "globe-canvas" && !window.globeContexts.includes(context as WebGLRenderingContext)) window.globeContexts.push(context as WebGLRenderingContext);
      return context;
    } as typeof open;
    new MutationObserver(records => records.forEach(record => record.addedNodes.forEach(node => {
      if (node instanceof Element && node.classList.contains("flight-curtain")) window.curtains++;
    }))).observe(document, { childList: true, subtree: true });
  });
});

const hero = (page: Page) => page.locator(".landing-hero");
const cities = (page: Page) => page.getByRole("group", { name: "Choose a destination" });
const city = (page: Page, name: string) => cities(page).getByRole("button", { name, exact: true });
const place = (page: Page) => page.getByRole("region", { name: "Chosen destination" });
const plan = (page: Page) => place(page).getByRole("link", { name: "Plan this trip" });
const live = (page: Page) => page.evaluate(() => window.globeContexts.filter(context => !context.isContextLost()).length);

async function open(page: Page, motion: "reduce" | "no-preference" = "no-preference", state = "ready") {
  await page.emulateMedia({ reducedMotion: motion });
  await page.goto("/");
  await expect(hero(page)).toHaveAttribute("data-globe", state, { timeout: 25_000 });
}
async function arrived(page: Page, slug: string, name: string) {
  await expect(page).toHaveURL(new RegExp(`/plan\\?destination=${slug}$`), { timeout: 15_000 });
  await expect(page.getByRole("button", { name: new RegExp(`^Remove ${name}`) })).toBeVisible();
  await expect(page.locator(".flight-curtain")).toHaveCount(0);
}
async function placeLabel(page: Page) {
  return page.locator(".globe-label:not(.near)").first().evaluate(node => { const { left, top } = node.getBoundingClientRect(); return { x: left, y: top, shown: node.style.opacity === "1" }; });
}

test("starts the globe in one WebGL context and shows every city by name", async ({ page }) => {
  const problems: string[] = [];
  page.on("pageerror", error => problems.push(error.message));
  await open(page);
  await expect(page.locator("canvas.globe-canvas")).toHaveCount(1);
  await expect(page.locator("canvas.globe-canvas")).toHaveCSS("opacity", "1");
  expect(await live(page)).toBe(1);
  await expect(cities(page).getByRole("button")).toHaveCount(19);
  expect(problems).toEqual([]);
});

test("names the few landmarks facing the viewer, and hides those names once a city is chosen", async ({ page }) => {
  test.skip(test.info().project.name === "mobile", "Phones show the globe without landmark names.");
  await open(page);
  const near = page.locator(".globe-label.near");
  await expect.poll(() => near.evaluateAll(nodes => nodes.filter(node => (node as HTMLElement).style.opacity === "1"
    && node.textContent).length)).toBeGreaterThan(0);
  const names = await near.evaluateAll(nodes => nodes.filter(node => (node as HTMLElement).style.opacity === "1").map(node => node.textContent));
  expect(names.length).toBeLessThanOrEqual(3);
  await city(page, "Tokyo").click();
  await expect(page.locator(".globe-label.near").first().locator("..")).toBeHidden();
});

test("keeps the still picture and every choice when WebGL is missing", async ({ page }) => {
  await page.addInitScript(() => {
    const open = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      return kind.startsWith("webgl") ? null : (open as (...values: unknown[]) => unknown).call(this, kind, ...rest);
    } as typeof open;
  });
  await open(page, "no-preference", "still");
  await expect(page.locator("canvas")).toHaveCount(0);
  expect(await page.locator(".globe-poster").evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
  await expect(page.locator(".globe-poster")).toHaveCSS("opacity", "1");
  await city(page, "Tokyo").click();
  await plan(page).click();
  await arrived(page, "tokyo", "Tokyo");
  expect(await page.evaluate(() => window.curtains)).toBe(0);
});

test("falls back to the still picture when the Earth cannot be downloaded or its context is lost", async ({ page }) => {
  await page.route("**/globe/earth-*.webp", route => route.abort());
  await open(page, "no-preference", "still");
  expect(await live(page)).toBe(0);
  await page.unroute("**/globe/earth-*.webp");
  await open(page);
  await page.evaluate(() => window.globeContexts[0].getExtension("WEBGL_lose_context")!.loseContext());
  await expect(hero(page)).toHaveAttribute("data-globe", "still");
  await expect(page.locator("canvas")).toHaveCount(0);
  await city(page, "Paris").click();
  await expect(plan(page)).toHaveAttribute("href", "/plan?destination=paris");
});

test("works as a plain link while the Earth is still downloading", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/globe/earth-*.webp", async route => { await held; await route.continue().catch(() => {}); });
  const asked = page.waitForRequest("**/globe/earth-*.webp");
  await open(page, "no-preference", "loading");
  await asked;
  await city(page, "Rome").click();
  await plan(page).click();
  await arrived(page, "rome", "Rome");
  release();
  // The scene that was still loading gave its context back when the page left.
  await expect.poll(() => live(page)).toBe(0);
});

test("turns the Earth to the chosen city and shows its landmark and photo", async ({ page }) => {
  await open(page);
  await city(page, "Tokyo").click();
  await expect(city(page, "Tokyo")).toHaveAttribute("aria-pressed", "true");
  await expect(place(page)).toContainText("Tokyo");
  await expect(place(page)).toContainText("Japan");
  await expect(place(page).getByRole("img", { name: "Tokyo, Japan" })).toBeVisible();
  await expect(page.locator(".globe-stage")).toHaveAttribute("data-facing", "tokyo", { timeout: 15_000 });
  await expect(page.locator(".globe-label:not(.near)").first()).toHaveText("Tokyo Tower");
  // Facing the visitor means the landmark stands near the middle of the disc from left to right, above its centre.
  const label = await placeLabel(page), disc = (await page.locator(".globe-frame").boundingBox())!;
  expect(label.shown).toBe(true);
  expect(Math.abs(label.x - disc.x - disc.width / 2)).toBeLessThan(disc.width * .08);
  expect(label.y).toBeLessThan(disc.y + disc.height / 2);

  await city(page, "Sydney").click();
  await city(page, "Cairo").click();
  await city(page, "New York").click();
  await expect(page.locator(".globe-stage")).toHaveAttribute("data-facing", "new-york", { timeout: 15_000 });
  await expect(cities(page).locator("[aria-pressed='true']")).toHaveText(["New York"]);
  await page.getByRole("button", { name: "Close New York" }).click();
  await expect(page.getByRole("button", { name: "Explore the world" })).toBeFocused();
  await expect(cities(page).locator("[aria-pressed='true']")).toHaveCount(0);
});

test("can be turned by hand, and a landmark can be picked on the globe itself", async ({ page }) => {
  await open(page);
  await city(page, "Rome").hover();
  // The hover name. A quiet "near" label may still hold "Rome" while it fades out, so it is left out.
  const named = page.locator(".globe-label:not(.near)", { hasText: "Rome" });
  await expect(named).toHaveCSS("opacity", "1");
  const spot = await named.evaluate(node => { const { left, top } = node.getBoundingClientRect(); return { x: left, y: top }; });
  await page.mouse.click(spot.x, spot.y + 4);
  await expect(place(page)).toContainText("Italy");
  await expect(page.locator(".globe-stage")).toHaveAttribute("data-facing", "rome", { timeout: 15_000 });
  const before = await placeLabel(page), disc = (await page.locator(".globe-frame").boundingBox())!;
  const x = disc.x + disc.width * .5, y = disc.y + disc.height * .6;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + disc.width * .25, y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await placeLabel(page)).x - before.x, { timeout: 15_000 }).toBeGreaterThan(disc.width * .08);
  await expect(place(page)).toContainText("Italy");
});

test("flies to the chosen city and lands in the real planner with it filled in", async ({ page }) => {
  await open(page);
  await city(page, "Tokyo").click();
  // A second click during the flight must not start another one or push a second page.
  await plan(page).dblclick();
  await expect(hero(page)).toHaveAttribute("data-flying", "");
  await expect(page.getByRole("status").filter({ hasText: "Opening your trip to Tokyo" })).toBeVisible();
  await arrived(page, "tokyo", "Tokyo");
  expect(await page.evaluate(() => window.curtains)).toBe(1);
  await page.reload();
  await expect(page.getByRole("button", { name: /^Remove Tokyo/ })).toBeVisible();
});

test("gives WebGL back when the page leaves, and Back brings a fresh globe that stays", async ({ page }) => {
  await open(page);
  await city(page, "Paris").click();
  await plan(page).click();
  await page.getByRole("button", { name: "Skip" }).click();
  await arrived(page, "paris", "Paris");
  await expect(page.locator(".globe-canvas")).toHaveCount(0);
  expect(await live(page)).toBe(0);
  await page.goBack();
  await expect(hero(page)).toHaveAttribute("data-globe", "ready", { timeout: 25_000 });
  await expect(hero(page)).not.toHaveAttribute("data-flying");
  expect(await live(page)).toBe(1);
  // Longer than the flight's own safety net, which must not send the visitor forward again.
  await page.waitForTimeout(4500);
  await expect(page).toHaveURL(/\/$/);
  await page.getByRole("link", { name: "Start planning" }).click();
  await expect(page).toHaveURL(/\/plan$/);
  await expect.poll(() => live(page)).toBe(0);
});

test("can be skipped at once", async ({ page }) => {
  await open(page);
  await city(page, "London").click();
  await plan(page).click();
  const began = Date.now();
  await page.getByRole("button", { name: "Skip" }).click();
  await expect(page).toHaveURL(/\/plan\?destination=london$/);
  expect(Date.now() - began).toBeLessThan(2500);
  await arrived(page, "london", "London");
});

test("runs from the keyboard alone, with the focus always somewhere useful", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Explore the world" }).focus();
  await page.keyboard.press("Enter");
  await expect(plan(page)).toBeFocused();
  await city(page, "Dubai").focus();
  await page.keyboard.press("Space");
  await expect(city(page, "Dubai")).toHaveAttribute("aria-pressed", "true");
  await expect(city(page, "Dubai")).toBeFocused();
  await plan(page).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Skip" })).toBeFocused();
  await page.keyboard.press("Escape");
  await arrived(page, "dubai", "Dubai");
});

test("leaves a modified click to the browser", async ({ page, context }) => {
  await open(page);
  await city(page, "Cairo").click();
  const [tab] = await Promise.all([context.waitForEvent("page"), plan(page).click({ modifiers: ["ControlOrMeta"] })]);
  await expect(tab).toHaveURL(/\/plan\?destination=cairo$/);
  await expect(page).toHaveURL(/\/$/);
  await expect(hero(page)).not.toHaveAttribute("data-flying");
});

test("holds still and opens the planner without a flight when reduced motion is on", async ({ page }) => {
  await open(page, "reduce");
  const canvas = page.locator(".globe-stage");
  const first = await canvas.screenshot();
  await page.waitForTimeout(700);
  expect((await canvas.screenshot()).equals(first)).toBe(true);
  await city(page, "Tokyo").click();
  await expect(page.locator(".globe-stage")).toHaveAttribute("data-facing", "tokyo");
  await plan(page).click();
  await arrived(page, "tokyo", "Tokyo");
  expect(await page.evaluate(() => window.curtains)).toBe(0);
});

test("fits a phone: nothing overflows, targets are large enough and the page still scrolls", async ({ page }) => {
  for (const size of [{ width: 360, height: 740 }, { width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1024, height: 768 }]) {
    await page.setViewportSize(size);
    await open(page);
    await city(page, "Tokyo").click();
    await expect(plan(page)).toBeInViewport({ ratio: 1 });
    const measured = await page.evaluate(() => ({
      over: document.documentElement.scrollWidth - window.innerWidth,
      small: [...document.querySelectorAll(".landing-hero :is(button, a.button)")].filter(node => node.getBoundingClientRect().height < 43.5).map(node => node.textContent),
    }));
    expect(measured.over, `${size.width} px wide`).toBeLessThanOrEqual(0);
    expect(measured.small).toEqual([]);
  }
  // Up and down belongs to the page, even with a finger on the Earth.
  await expect(page.locator(".globe-canvas")).toHaveCSS("touch-action", "pan-y");
});

test("has no accessibility findings with a place chosen", async ({ page }) => {
  // Not `open`: Playwright's Firefox crashes when axe follows its polling attribute check, and does not after a plain wait.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  await page.locator(".landing-hero[data-globe='ready']").waitFor();
  await city(page, "Tokyo").click();
  await expect(page.locator(".globe-stage")).toHaveAttribute("data-facing", "tokyo", { timeout: 15_000 });
  const audit = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(audit.violations.flatMap(rule => rule.nodes.map(node => [rule.id, node.target.join(" ")]))).toEqual([]);
});
