import { test, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

/**
 * Cold-cache page-speed baseline for the planner pages, close to Lighthouse's profiles:
 * desktop 40 ms RTT / 10 Mbit/s, mobile 150 ms RTT / 1.6 Mbit/s with a 4x slower CPU.
 * Results land in perf/results-<project>.json.
 */
const RUNS = 3;
const profiles = {
  desktop: { latency: 40, down: 10_000, up: 10_000, cpu: 1 },
  mobile: { latency: 150, down: 1_600, up: 750, cpu: 4 },
};

const observe = () => {
  const store = { lcp: 0, lcpElement: "", cls: 0, longTasks: [] as number[], lcpLog: [] as string[], taskLog: [] as string[] };
  (window as unknown as { __vitals: typeof store }).__vitals = store;
  new PerformanceObserver(list => {
    for (const entry of list.getEntries() as (PerformanceEntry & { element?: Element })[]) {
      store.lcp = entry.startTime;
      const el = entry.element;
      store.lcpElement = el ? el.tagName.toLowerCase() + (el.className && typeof el.className === "string" ? "." + el.className.split(" ")[0] : "") : "";
      store.lcpLog.push(Math.round(entry.startTime) + "ms " + store.lcpElement + " " + (el?.textContent ?? "").slice(0, 40));
    }
  }).observe({ type: "largest-contentful-paint", buffered: true });
  new PerformanceObserver(list => {
    for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) if (!entry.hadRecentInput) store.cls += entry.value;
  }).observe({ type: "layout-shift", buffered: true });
  new PerformanceObserver(list => {
    for (const entry of list.getEntries()) { store.longTasks.push(entry.duration); store.taskLog.push(Math.round(entry.startTime) + "+" + Math.round(entry.duration)); }
  })
    .observe({ type: "longtask", buffered: true });
};

async function measure(page: Page, url: string, profile: typeof profiles.desktop) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false, latency: profile.latency, downloadThroughput: profile.down * 125, uploadThroughput: profile.up * 125,
  });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: profile.cpu });
  const bytes: Record<string, number> = {};
  let requests = 0;
  page.on("requestfinished", async request => {
    const sizes = await request.sizes().catch(() => null);
    if (!sizes) return;
    requests++;
    const type = request.resourceType();
    const host = new URL(request.url()).host;
    const key = host.startsWith("127.0.0.1") ? type : "external " + (type === "fetch" || type === "xhr" ? "data" : type);
    bytes[key] = (bytes[key] ?? 0) + sizes.responseBodySize + sizes.responseHeadersSize;
  });
  await page.addInitScript(observe);
  await page.goto(url, { waitUntil: "load", timeout: 120_000 });
  await page.waitForLoadState("networkidle", { timeout: 60_000 }).catch(() => {});
  await page.waitForTimeout(1500);
  const result = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
    const fcp = performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0;
    const vitals = (window as unknown as { __vitals: { lcp: number; lcpElement: string; cls: number; longTasks: number[]; lcpLog: string[]; taskLog: string[] } }).__vitals;
    const resources = (performance.getEntriesByType("resource") as PerformanceResourceTiming[])
      .map(entry => Math.round(entry.startTime) + "-" + Math.round(entry.responseEnd) + " " + new URL(entry.name).pathname.replace("/api/v1", "").slice(0, 60));
    return {
      ttfb: nav.responseStart, fcp, lcp: vitals.lcp, lcpElement: vitals.lcpElement, lcpLog: vitals.lcpLog, taskLog: vitals.taskLog, resources, cls: vitals.cls,
      tbt: vitals.longTasks.reduce((sum, d) => sum + Math.max(0, d - 50), 0), domContentLoaded: nav.domContentLoadedEventEnd, load: nav.loadEventEnd,
    };
  });
  return { ...result, requests, kb: Object.fromEntries(Object.entries(bytes).map(([k, v]) => [k, Math.round(v / 1024)])) };
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

test("planner page-speed baseline", async ({ browser }, info) => {
  const profile = profiles[info.project.name as keyof typeof profiles];
  const baseURL = info.project.use.baseURL!;
  const setup = await browser.newContext({ ...info.project.use });
  await setup.request.post(baseURL + "/api/v1/auth/guest");
  const trip = await (await setup.request.post(baseURL + "/api/v1/trips/sample")).json();
  const state = await setup.storageState();
  await setup.close();
  const only = process.env.PERF_PAGES?.split(",");
  const pages = [
    ["Landing", "/"], ["Plan a trip", "/plan"], ["My trips", "/trips"], ["Explore", "/explore"],
    ["Sample studio", "/samples/lisbon"], ["Own trip studio", "/trips/" + trip.id + "/studio"],
  ];
  const report: Record<string, unknown> = {};
  for (const [name, url] of pages.filter(([name]) => !only || only.includes(name))) {
    const runs: Awaited<ReturnType<typeof measure>>[] = [];
    for (let run = 0; run < RUNS; run++) {
      const context = await browser.newContext({ ...info.project.use, storageState: state });
      runs.push(await measure(await context.newPage(), baseURL + url, profile));
      await context.close();
    }
    const pick = (key: "ttfb" | "fcp" | "lcp" | "cls" | "tbt" | "load") => median(runs.map(r => r[key]));
    report[name] = {
      url, ttfb: Math.round(pick("ttfb")), fcp: Math.round(pick("fcp")), lcp: Math.round(pick("lcp")), cls: +pick("cls").toFixed(3),
      tbt: Math.round(pick("tbt")), load: Math.round(pick("load")), lcpElement: runs[1].lcpElement, lcpLog: runs[1].lcpLog, taskLog: runs[1].taskLog, resources: runs[1].resources, requests: runs[1].requests, kb: runs[1].kb,
    };
  }
  fs.writeFileSync(path.join(__dirname, `results-${info.project.name}.json`), JSON.stringify(report, null, 2));
});
