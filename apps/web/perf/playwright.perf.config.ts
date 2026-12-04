import { defineConfig } from "@playwright/test";
import base from "../playwright.config";

/** Page-speed baseline: run with `npx playwright test -c perf/playwright.perf.config.ts` after `npm run build`. */
export default defineConfig({
  ...base,
  testDir: ".",
  testMatch: "vitals.spec.ts",
  fullyParallel: false,
  workers: 1,
  timeout: 240_000,
  projects: base.projects?.filter(project => project.name === "desktop" || project.name === "mobile"),
});
