import { defineConfig, devices } from "@playwright/test";
import path from "node:path";

// The AI assistant flows and live travel times, end to end, against local stand-ins for OpenAI and Google (tests/ai/fake-providers.py).
// A separate API and web server keep the AI switched off for the main suite, which tests the no-AI paths.
const root = path.resolve(__dirname, "../..");
const python = process.platform === "win32" ? path.join(root, ".venv/Scripts/python.exe") : path.join(root, ".venv/bin/python");
const channel = process.env.PLAYWRIGHT_CHANNEL;
const apiPort = 8112, webPort = 3112, fakePort = 8113;
const apiUrl = `http://127.0.0.1:${apiPort}`;
const webUrl = `http://127.0.0.1:${webPort}`;
const fakeUrl = `http://127.0.0.1:${fakePort}`;

export default defineConfig({
  testDir: "./tests/ai",
  fullyParallel: true,
  workers: process.env.CI ? undefined : 2,
  expect: { timeout: 10_000 },
  use: { baseURL: webUrl, trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], channel, viewport: { width: 1440, height: 900 } } },
    { name: "mobile", use: { ...devices["Pixel 7"], channel, viewport: { width: 390, height: 844 } } },
  ],
  webServer: [
    { command: `"${python}" -I tests/ai/fake-providers.py ${fakePort}`, url: fakeUrl + "/health" },
    {
      command: `"${python}" -m alembic upgrade head && "${python}" -m uvicorn tripweave.main:app --port ${apiPort}`,
      cwd: path.join(root, "apps/api"), url: apiUrl + "/readyz",
      env: {
        DATABASE_URL: "sqlite:///" + path.join(root, `apps/api/tripweave-e2e-${apiPort}.sqlite3`).replaceAll("\\", "/"),
        TRIPWEAVE_ORIGINS: webUrl,
        TRIPWEAVE_PLANNER_MODE: "embedded",
        REDIS_URL: "",
        // Test-only values: the stand-in server ignores the keys.
        TRIPWEAVE_LLM_PROVIDER: "openai",
        TRIPWEAVE_OPENAI_MODEL: "e2e-scripted",
        OPENAI_API_KEY: "e2e-not-a-key",
        TRIPWEAVE_OPENAI_URL: fakeUrl + "/openai",
        TRIPWEAVE_GOOGLE_MAPS_KEY: "e2e-not-a-key",
        TRIPWEAVE_GOOGLE_PLACES_URL: fakeUrl + "/places",
        TRIPWEAVE_GOOGLE_ROUTES_URL: fakeUrl + "/routes",
        TRIPWEAVE_MET_WEATHER_URL: fakeUrl + "/met",
        TRIPWEAVE_MET_WEATHER_CONTACT: "e2e@example.com",
        TRIPWEAVE_ROUTE_ELEMENT_MAX_MICROS: "15000",
        TRIPWEAVE_ASSISTANT_CALL_MAX_MICROS: "20000",
        TRIPWEAVE_PLACE_SEARCH_MAX_MICROS: "32000",
        TRIPWEAVE_PLACE_PHOTO_MAX_MICROS: "7000",
        TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS: "5000000000",
      },
    },
    {
      command: `npm run start -- --hostname 127.0.0.1 --port ${webPort}`,
      url: webUrl,
      env: { TRIPWEAVE_API_URL: apiUrl },
    },
  ],
});
