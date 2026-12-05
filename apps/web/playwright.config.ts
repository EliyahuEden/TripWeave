import { defineConfig, devices } from "@playwright/test";
import path from "node:path";

const root = path.resolve(__dirname, "../..");
const python = process.platform === "win32" ? path.join(root, ".venv/Scripts/python.exe") : path.join(root, ".venv/bin/python");
const channel = process.env.PLAYWRIGHT_CHANNEL;
const apiPort = Number(process.env.TRIPWEAVE_E2E_API_PORT ?? 8110);
const webPort = Number(process.env.TRIPWEAVE_E2E_WEB_PORT ?? 3110);
const apiUrl = `http://127.0.0.1:${apiPort}`;
const webUrl = `http://127.0.0.1:${webPort}`;

export default defineConfig({
  testDir: "./tests",
  testIgnore: "ai/**", // playwright.ai.config.ts runs these with the AI switched on
  fullyParallel: true,
  // One API process with SQLite serves every worker; past four at once, slow pages time out at random.
  workers: process.env.CI ? undefined : 4,
  expect: { timeout: 10_000 },
  use: { baseURL: webUrl, trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], channel, viewport: { width: 1440, height: 900 } } },
    { name: "mobile", use: { ...devices["Pixel 7"], channel, viewport: { width: 390, height: 844 } } },
    ...(process.env.TRIPWEAVE_CROSS_BROWSER === "1" ? [
      { name: "firefox", use: { ...devices["Desktop Firefox"], viewport: { width: 1440, height: 900 } } },
      { name: "webkit", use: { ...devices["Desktop Safari"], viewport: { width: 1440, height: 900 } } },
    ] : []),
  ],
  webServer: [
    {
      command: `"${python}" -m alembic upgrade head && "${python}" -m uvicorn tripweave.main:app --port ${apiPort}`,
      cwd: path.join(root, "apps/api"), url: apiUrl + "/readyz",
      env: {
        DATABASE_URL: "sqlite:///" + path.join(root, `apps/api/tripweave-e2e-${apiPort}.sqlite3`).replaceAll("\\", "/"),
        TRIPWEAVE_ORIGINS: webUrl,
        TRIPWEAVE_PLANNER_MODE: "embedded",
        REDIS_URL: "",
      },
    },
    {
      command: `npm run start -- --hostname 127.0.0.1 --port ${webPort}`,
      url: webUrl,
      env: { TRIPWEAVE_API_URL: apiUrl },
    },
  ],
});
