import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests run against the production static export.
 *
 * Build first (`npm run build`) so `out/` exists; the suite serves it with
 * the same headers and MIME types Cloudflare Pages uses. Set
 * PLAYWRIGHT_BASE_URL to run the same suite against a deployed site instead
 * (the local web server is then skipped). The file-lifecycle tests hide the
 * File System Access API so Chromium takes the same download/file-input path
 * Safari and Firefox use, and WebKit/Firefox run that path natively.
 */
const projects = [
  {
    name: "chromium",
    use: { ...devices["Desktop Chrome"] },
    workers: process.env.CI ? 4 : undefined,
  },
  {
    name: "webkit",
    use: { ...devices["Desktop Safari"] },
    // Linux WebKit runs a browser and a web process per worker. Four on the
    // 4-vCPU CI runner starve each other until clicks time out in the
    // stability check; two workers per shard stay fast and reliable.
    workers: process.env.CI ? 2 : undefined,
  },
];

// Firefox's bundled build can fail to launch on some macOS versions because the
// OS denies its sandbox (`Could not find profile folder`). Keep it opt-in so
// the default suite is green; set PLAYWRIGHT_FIREFOX=1 on a machine where the
// browser launches.
if (process.env.PLAYWRIGHT_FIREFOX === "1") {
  projects.push({
    name: "firefox",
    use: { ...devices["Desktop Firefox"] },
    workers: process.env.CI ? 1 : undefined,
  });
}

const deployedBaseURL = process.env.PLAYWRIGHT_BASE_URL;

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 30_000,
  expect: { timeout: 8_000 },
  // Every test gets its own browser context and temporary SQLite files, so
  // tests in the same file can run in parallel across workers. CI's standard
  // Ubuntu runner has 4 vCPUs; more workers than that mostly add contention.
  fullyParallel: true,
  workers: process.env.CI ? 4 : undefined,
  retries: process.env.CI ? 1 : 0,
  forbidOnly: Boolean(process.env.CI),
  // Retries still produce a trace and a "flaky" label, but they must not turn
  // a nondeterministic test into a green CI run.
  failOnFlakyTests: Boolean(process.env.CI),
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: deployedBaseURL ?? "http://127.0.0.1:4176",
    // The app treats prefers-reduced-motion as a supported mode: entrance
    // animations become plain boxes and the looping background wash stops.
    // Without it, Linux WebKit on CI can spend seconds per click waiting for a
    // moving box to settle, and four workers starve the animation frames until
    // clicks time out. Motion behaviour is covered by component tests.
    reducedMotion: "reduce",
    // Recording trace and video for every run is expensive on software-rendered
    // Linux WebKit and stretches each click's stability check to seconds. On CI
    // only record when a test is retried; locally keep failure recordings.
    trace: process.env.CI ? "on-first-retry" : "retain-on-failure",
    screenshot: "only-on-failure",
    video: process.env.CI ? "on-first-retry" : "retain-on-failure",
  },
  projects,
  webServer: deployedBaseURL
    ? undefined
    : {
        command: "node scripts/serve-static.mjs --port=4176",
        url: "http://127.0.0.1:4176/",
        reuseExistingServer: !process.env.CI,
        timeout: 15_000,
      },
});
