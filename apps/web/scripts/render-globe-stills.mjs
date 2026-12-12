/**
 * Draws the still pictures of the globe from the live scene, so they can never drift apart from it. Run from apps/web
 * with the site open on a machine that has a graphics card:
 *   node scripts/render-globe-stills.mjs http://localhost:3101
 * poster.webp stands in for the scene until it has loaded, and for good without WebGL. horizon.webp closes the page.
 */
import { chromium } from "@playwright/test";
import sharp from "sharp";

const site = process.argv[2] ?? "http://localhost:3101";
const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=d3d11", "--ignore-gpu-blocklist"] });

async function open(width, height, frame) {
  const page = await browser.newPage({ viewport: { width, height } });
  // Only the canvas, on nothing: every background is taken away so the picture keeps its transparency.
  await page.addInitScript(css => addEventListener("DOMContentLoaded", () => {
    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
  }), `html, body, .travel-landing, .landing-hero { background: none !important }
    .journey-header, .landing-hero > :not(.globe-stage, .globe-frame), .globe-poster, .globe-label, main > :not(.landing-hero) { display: none !important }
    .landing-hero { min-height: 0 !important; height: ${height}px !important } .globe-canvas { opacity: 1 !important; transition: none !important }
    .globe-frame { inset: auto !important; translate: none !important; margin: 0 !important; position: absolute !important; ${frame} }`);
  await page.goto(site);
  await page.waitForSelector("[data-globe=ready]", { timeout: 60_000 });
  return page;
}

const poster = await open(1200, 1200, "left: 200px !important; top: 200px !important; width: 800px !important");
await sharp(await poster.screenshot({ omitBackground: true })).webp({ quality: 80, alphaQuality: 80, effort: 6 }).toFile("public/globe/poster.webp");
await sharp(await poster.screenshot({ omitBackground: true })).resize(720).webp({ quality: 74, alphaQuality: 80, effort: 6 }).toFile("public/globe/poster-small.webp");

// Turn the Earth until the Mediterranean is on the skyline, then come close.
const horizon = await open(2000, 760, "left: 620px !important; top: 0 !important; width: 760px !important");
await horizon.mouse.move(1000, 700);
await horizon.mouse.down();
for (let step = 1; step <= 60; step++) await horizon.mouse.move(1000, 700 - step * 8.9);
await horizon.mouse.up();
await horizon.addStyleTag({ content: ".globe-frame { left: -300px !important; top: 270px !important; width: 2600px !important }" });
await horizon.waitForTimeout(700);
await sharp(await horizon.screenshot({ omitBackground: true })).webp({ quality: 76, alphaQuality: 80, effort: 6 }).toFile("public/globe/horizon.webp");
await browser.close();
