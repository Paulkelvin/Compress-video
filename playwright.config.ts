import { defineConfig, devices } from "@playwright/test";

const PORT = 4321;

export default defineConfig({
  testDir: "./e2e",
  // ffmpeg.wasm encodes are slow under wasm; these are not unit-test timings.
  timeout: 5 * 60 * 1000,
  expect: { timeout: 30 * 1000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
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
  webServer: {
    command: "node scripts/serve-out.mjs",
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: !process.env.CI,
    timeout: 60 * 1000,
  },
});
