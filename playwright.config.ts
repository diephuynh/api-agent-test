import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/api",
  timeout: 30_000,
  retries: 0,
  workers: 1,
  fullyParallel: false,
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: "playwright-report" }],
  ],
  use: {
    trace: "off",
  },
});
