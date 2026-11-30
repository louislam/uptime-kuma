import { expect, test } from "../fixtures";
import { login, restoreSqliteSnapshot } from "../util-test";

test.beforeEach(async ({ page }) => {
    await restoreSqliteSnapshot(page);
});

/**
 * Regression test for https://github.com/louislam/uptime-kuma/issues/8266
 *
 * Monitor rows on a public status page must keep equal height whether or not
 * the monitor has enough heartbeats (>4) to show the elapsed-time labels.
 * HeartbeatBar reserves the time-row space for monitors without a timeline.
 */

/**
 * Create a push monitor and return its push URL
 * @param {import("@playwright/test").Page} page Page
 * @param {string} name Monitor name
 * @returns {Promise<string>} Push URL
 */
async function addPushMonitor(page, name) {
    await page.goto("./add");
    await login(page);
    await page.getByTestId("monitor-type-select").selectOption("push");
    await page.getByTestId("friendly-name-input").fill(name);
    await page.getByTestId("save-button").click();
    await page.waitForURL(/\/dashboard\/\d+/);
    return await page.locator('a[href*="/api/push/"]').first().getAttribute("href");
}

/**
 * Create an HTTP monitor
 * @param {import("@playwright/test").Page} page Page
 * @param {string} name Monitor name
 * @returns {Promise<void>}
 */
async function addHttpMonitor(page, name) {
    await page.goto("./add");
    await login(page);
    await page.getByTestId("monitor-type-select").selectOption("http");
    await page.getByTestId("friendly-name-input").fill(name);
    await page.getByTestId("url-input").fill("https://example.com");
    await page.getByTestId("save-button").click();
    await page.waitForURL(/\/dashboard\/\d+/);
}

test.describe("Status page monitor card heights", () => {
    test("rows stay equal height with and without a heartbeat timeline", async ({ page }) => {
        // Monitor old enough to have a timeline: >4 beats
        const pushUrl = await addPushMonitor(page, "Timeline Monitor");
        for (let i = 0; i < 6; i++) {
            await page.request.get(pushUrl);
        }

        // Fresh monitor: not enough beats for the elapsed-time row
        await addHttpMonitor(page, "Fresh Monitor");

        // Status page publishing both monitors in one group
        await page.goto("./add-status-page");
        await page.getByTestId("name-input").fill("Height Demo");
        await page.getByTestId("slug-input").fill("height-demo");
        await page.getByTestId("submit-button").click();
        await page.waitForURL(`/status/height-demo?edit`);

        await page.getByTestId("add-group-button").click();
        await page.getByTestId("group-name").fill("Core");
        await page.getByTestId("monitor-select").click();
        await page.getByTestId("monitor-select").getByRole("option", { name: "Timeline Monitor" }).click();
        await page.getByTestId("monitor-select").getByRole("option", { name: "Fresh Monitor" }).click();
        await expect(page.getByTestId("monitor")).toHaveCount(2);
        await Promise.all([page.waitForEvent("load"), page.getByTestId("save-button").click()]);

        await page.context().clearCookies();
        await page.goto("./status/height-demo");

        const items = page.getByTestId("monitor");
        await expect(items).toHaveCount(2);
        // Wait for heartbeat bars to render
        await expect(page.locator(".heartbeat-canvas")).toHaveCount(2);

        const heights = await items.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
        expect(heights[0]).toBeCloseTo(heights[1], 0);
    });
});
