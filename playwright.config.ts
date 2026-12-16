import { defineConfig, devices } from "@playwright/test";

const reuseExistingServer = process.env.CI === undefined;

export default defineConfig({
    testDir: "e2e",
    // The tests share one relay and reset its state, so they cannot overlap.
    workers: 1,
    fullyParallel: false,
    forbidOnly: process.env.CI !== undefined,
    reporter: [["list"]],
    use: {
        baseURL: "http://127.0.0.1:5173",
        trace: "retain-on-failure",
    },
    projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
    webServer: [
        {
            command: "npm run relay",
            url: "http://127.0.0.1:8787/api/health",
            reuseExistingServer,
        },
        {
            command: "npm run app",
            url: "http://127.0.0.1:5173",
            reuseExistingServer,
        },
    ],
});
