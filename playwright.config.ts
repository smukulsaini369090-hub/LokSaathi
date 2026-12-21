import { existsSync } from "node:fs";
import { chromium, defineConfig, devices } from "@playwright/test";

const hasBundledChromium = existsSync(chromium.executablePath());
const fallbackChannel =
  !hasBundledChromium && process.platform === "win32" ? "msedge" : undefined;

const isCI = Boolean(process.env.CI);
const isProdServer = isCI || process.env.PLAYWRIGHT_PROD === "1";
const port = Number(process.env.PLAYWRIGHT_PORT || "3000");
const baseURL = `http://localhost:${port}`;

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  workers: isCI ? 1 : undefined,
  reporter: "html",
  use: {
    baseURL,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        ...(fallbackChannel ? { channel: fallbackChannel } : {}),
      },
    },
  ],
  webServer: {
    command: isProdServer
      ? `npx next start -p ${port}`
      : `npx next dev -p ${port}`,
    url: baseURL,
    reuseExistingServer: !isCI && process.env.PLAYWRIGHT_PROD !== "1",
    timeout: 120_000,
  },
});
