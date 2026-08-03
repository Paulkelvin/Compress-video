import { defineConfig, devices } from "@playwright/test";

const PORT = 4321;

/**
 * Point the suite at a deployed URL to smoke-test production:
 *
 *   BASE_URL=https://your-app.vercel.app npx playwright test
 *
 * Nothing is uploaded — the fixtures are generated inside the browser — so
 * this is safe to run against a live site. When set, the local static server
 * is not started.
 *
 * Needs direct network access: a sandbox that routes traffic through an HTTP
 * proxy will reset Chromium's connections even though curl and Node succeed,
 * so run this from a machine that can reach the deployment normally.
 */
const BASE_URL = process.env.BASE_URL;


export default defineConfig({
  testDir: "./e2e",
  // ffmpeg.wasm encodes are slow under wasm; these are not unit-test timings.
  timeout: 5 * 60 * 1000,
  expect: { timeout: 30 * 1000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: BASE_URL ?? `http://localhost:${PORT}`,
    trace: "off",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        launchOptions: {
          // The pre-installed Chromium in this image may not match the build
          // the installed Playwright expects; point at it rather than
          // downloading another copy. Full Chromium, not the headless shell —
          // the fixture generator needs MediaRecorder.
          executablePath: process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium",
          args: [
            // Lets the fixture generator produce frames without a real display.
            "--use-fake-ui-for-media-stream",
            "--autoplay-policy=no-user-gesture-required",
          ],
        },
      },
    },
  ],
  // Only serve the local build when no deployed URL was given.
  webServer: BASE_URL
    ? undefined
    : {
        command: "node scripts/serve-out.mjs",
        url: `http://localhost:${PORT}/`,
        reuseExistingServer: !process.env.CI,
        timeout: 60 * 1000,
      },
});
