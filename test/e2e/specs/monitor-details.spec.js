import { expect, test } from "../fixtures";
import { login, restoreSqliteSnapshot } from "../util-test";
import { PENDING, UP } from "../../../src/util";

test.beforeEach(async ({ page }) => {
    await restoreSqliteSnapshot(page);
});

/**
 * Create a monitor and land on its details page
 * @param {import("@playwright/test").Page} page Page
 * @param {string} name Monitor name
 * @param {string} type Monitor type
 * @returns {Promise<void>}
 */
async function createMonitor(page, name, type = "http") {
    await page.goto("./add");
    await login(page);
    await page.getByTestId("monitor-type-select").selectOption(type);
    await page.getByTestId("friendly-name-input").fill(name);
    if (type === "http") {
        await page.getByTestId("url-input").fill("https://example.com");
    }
    await page.getByTestId("save-button").click();
    await page.waitForURL("/dashboard/*");
}

/**
 * Confirm the open dialog
 * @param {import("@playwright/test").Page} page Page
 * @returns {Promise<void>}
 */
async function confirmDialog(page) {
    await page.locator(".modal.show").getByRole("button", { name: "Yes", exact: true }).click();
}

test.describe("Monitor details", () => {
    test("shows the monitor details and opens the edit form", async ({ page }) => {
        const name = "Detail Monitor";
        await createMonitor(page, name);

        await expect(page.locator("h1")).toContainText(name);
        await expect(page.locator(".url")).toContainText("https://example.com");
        await expect(page.getByText("Check every 60 seconds")).toBeVisible();
        await expect(page.getByTestId("monitor-status")).toBeVisible();

        await page.getByRole("link", { name: "Edit" }).click();
        await page.waitForURL("/edit/*");
        await expect(page.getByTestId("friendly-name-input")).toHaveValue(name);
    });

    test("shows the ping chart", async ({ page }) => {
        await createMonitor(page, "Chart Monitor");

        // The chart box is open by default and requests the beats on mount
        await expect(page.locator(".ping-chart-wrapper canvas")).toBeVisible();
    });

    test("shows the regular and final retry countdowns and keeps overdue seconds positive", async ({ page }) => {
        let client;
        await page.routeWebSocket("**/socket.io/**", (socket) => {
            client = socket;
            socket.connectToServer().onMessage((message) => {
                if (typeof message !== "string" || !message.startsWith('42["heartbeat",')) {
                    socket.send(message);
                }
            });
        });

        await page.goto("./add");
        await login(page);
        await page.getByTestId("monitor-type-select").selectOption("push");
        await page.getByTestId("friendly-name-input").fill("Countdown Monitor");
        await page.locator("#interval").fill("4");
        await page.locator("#maxRetries").fill("1");
        await page.locator("#retry-interval").fill("2");
        await page.getByTestId("save-button").click();
        await page.getByRole("button", { name: "Confirm", exact: true }).click();
        await page.waitForURL("/dashboard/*");

        const detailsPath = new URL(page.url()).pathname;
        const monitorID = Number(detailsPath.split("/").pop());
        const dashboardLink = page.getByRole("link", { name: "Dashboard", exact: true });
        await dashboardLink.click();
        await page.waitForURL(/\/dashboard$/);

        await page.clock.install();
        await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 1000));
        await page.evaluate(() => {
            const { setInterval, clearInterval } = window;
            window.oneSecondIntervals = new Set();
            window.setInterval = (callback, delay, ...args) => {
                const handle = setInterval(callback, delay, ...args);
                if (delay === 1000) {
                    window.oneSecondIntervals.add(handle);
                }
                return handle;
            };
            window.clearInterval = (handle) => {
                window.oneSecondIntervals.delete(handle);
                clearInterval(handle);
            };
        });
        const detailsLink = page.getByTestId("monitor-list").locator(`a[href="${detailsPath}"]`);
        // The clock is paused, so activate the link without waiting for animation frames.
        await detailsLink.first().evaluate((link) => link.click());
        await expect(page.getByRole("heading", { name: "Countdown Monitor" })).toBeVisible();
        await expect.poll(() => client?.url()).toBeTruthy();
        expect(await page.evaluate(() => window.oneSecondIntervals.size)).toBe(1);

        const nextCheck = page.getByText(/^\(Next:/);
        const status = page.getByTestId("monitor-status");
        await expect(nextCheck).toBeHidden();

        // The socket payload timestamps are UTC, without a timezone suffix.
        const time = new Date(await page.evaluate(() => Date.now())).toISOString().slice(0, -1);
        client.send("42" + JSON.stringify(["heartbeat", { monitorID, time, status: UP, retries: 0 }]));
        await expect(status).toHaveText("Up");
        await page.clock.runFor(1000);
        await expect(nextCheck).toHaveText("(Next: 00:03)");

        const retryTime = new Date(await page.evaluate(() => Date.now())).toISOString().slice(0, -1);
        client.send("42" + JSON.stringify(["heartbeat", { monitorID, time: retryTime, status: PENDING, retries: 1 }]));
        await expect(status).toHaveText("Pending");
        await page.clock.runFor(1000);
        await expect(nextCheck).toHaveText("(Next: 00:01)");
        await page.clock.runFor(2000);
        await expect(nextCheck).toHaveText("(Next: 00:01)");

        await page.clock.resume();
        await page.getByRole("button", { name: "Pause" }).click();
        await confirmDialog(page);
        await expect(page.getByRole("button", { name: "Resume" })).toBeVisible();
        await expect(nextCheck).toBeHidden();

        await dashboardLink.click();
        await page.waitForURL(/\/dashboard$/);
        await expect.poll(() => page.evaluate(() => window.oneSecondIntervals.size)).toBe(0);
    });

    test("pauses and resumes the monitor", async ({ page }) => {
        await createMonitor(page, "Pausable Monitor");

        await page.getByRole("button", { name: "Pause" }).click();
        await confirmDialog(page);
        await expect(page.getByRole("button", { name: "Resume" })).toBeVisible();

        await page.getByRole("button", { name: "Resume" }).click();
        await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
    });

    test("deletes the monitor from its details page", async ({ page }) => {
        const name = "Deletable Monitor";
        await createMonitor(page, name);

        await page.getByRole("button", { name: "Delete" }).click();
        await confirmDialog(page);
        await page.waitForURL(/\/dashboard$/);

        const list = page.getByTestId("monitor-list");
        await expect(list).not.toContainText(name);
    });
    test("clears the important events", async ({ page }) => {
        await createMonitor(page, "Clear Events Monitor", "push");

        // Send one heartbeat so there is an important event to clear
        const pushUrl = await page.locator('a[href*="/api/push/"]').first().getAttribute("href");
        await page.request.get(pushUrl);
        await page.reload();
        await expect(page.getByText("No important events")).toBeHidden();

        await page.getByRole("button", { name: "Clear Data" }).click();
        await page.getByRole("button", { name: "Events", exact: true }).click();
        await confirmDialog(page);

        await expect(page.getByText("No important events")).toBeVisible();
    });
    test("clears the heartbeats shown in the monitor list", async ({ page }) => {
        await createMonitor(page, "Clear Heartbeats Monitor", "push");
        const detailsURL = page.url();
        const monitorID = detailsURL.split("/").pop();

        // Send one heartbeat and confirm the list shows it
        const pushUrl = await page.locator('a[href*="/api/push/"]').first().getAttribute("href");
        await page.request.get(pushUrl);
        await page.goto("./dashboard");
        await expect(page.locator('[aria-label^="Heartbeat history: 1 checks"]')).toBeVisible();

        // Clear the heartbeats from the details page
        await page.goto("./dashboard/" + monitorID);
        await page.getByRole("button", { name: "Clear Data" }).click();
        await page.getByRole("button", { name: "Heartbeats", exact: true }).click();
        await confirmDialog(page);

        // The list row no longer has heartbeat data
        await page.goto("./dashboard");
        await expect(page.locator('[aria-label^="Heartbeat history: 0 checks"]')).toBeVisible();
    });
});
