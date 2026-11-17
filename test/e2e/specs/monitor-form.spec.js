import { expect, test } from "../fixtures";
import { login, restoreSqliteSnapshot, screenshot } from "../util-test";

/**
 * Selects the monitor type from the dropdown.
 * @param {import('@playwright/test').Page} page - The Playwright page instance.
 * @param {string} monitorType - The monitor type to select (default is "dns").
 * @returns {Promise<void>} - A promise that resolves when the monitor type is selected.
 */
async function selectMonitorType(page, monitorType = "dns") {
    const monitorTypeSelect = page.getByTestId("monitor-type-select");
    await expect(monitorTypeSelect).toBeVisible();
    await monitorTypeSelect.selectOption(monitorType);

    const selectedValue = await monitorTypeSelect.evaluate((select) => select.value);
    expect(selectedValue).toBe(monitorType);
}

/**
 * Paste through the browser clipboard, replacing the selected input contents.
 * @param {import('@playwright/test').Page} page Browser page
 * @param {import('@playwright/test').Locator} input URL input
 * @param {string} text Clipboard text
 * @returns {Promise<void>} Completion
 */
async function pasteUrls(page, input, text) {
    await page.context().grantPermissions([ "clipboard-read", "clipboard-write" ]);
    await page.evaluate(value => navigator.clipboard.writeText(value), text);
    await input.selectText();
    await input.press("ControlOrMeta+V");
}

test.describe("Monitor Form", () => {
    test.beforeEach(async ({ page }) => {
        await restoreSqliteSnapshot(page);
    });

    test("browser URL batches expand in place and persist", async ({ page }) => {
        await page.goto("./add");
        await login(page);
        await selectMonitorType(page, "real-browser");
        await page.getByTestId("friendly-name-input").fill("Browser batch");
        await expect(page.locator("textarea#browser-url-batch")).toHaveCount(0);
        await expect(page.getByTestId("add-browser-url")).toHaveCount(1);
        await pasteUrls(page, page.getByTestId("url-input"), "https://a.example/, ; https://b.example/;https://c.example/ https://d.example/");
        await expect(page.getByTestId("url-input")).toHaveValue("https://a.example/");
        await expect(page.getByTestId("browser-url-input")).toHaveCount(3);
        await expect(page.getByTestId("url-input").locator("..").getByTestId("remove-first-browser-url")).toBeVisible();
        await expect(page.getByTestId("url-input").locator("..").getByTestId("add-browser-url")).toHaveCount(0);
        await expect(page.getByTestId("add-browser-url")).toHaveCount(1);
        await expect(page.getByTestId("browser-url-input").last().locator("..").getByTestId("add-browser-url")).toBeVisible();
        await expect(page.getByTestId("browser-url-input").last().locator("..").getByTestId("remove-browser-url")).toHaveCount(0);
        await page.getByTestId("browser-url-input").first().fill("https://e.example/path?q=a,b");
        await expect(page.getByTestId("browser-url-input")).toHaveCount(3);
        await pasteUrls(page, page.getByTestId("browser-url-input").first(), "https://e.example/path?q=a,b;https://f.example/");
        await expect(page.getByTestId("browser-url-input")).toHaveCount(4);
        await pasteUrls(page, page.getByTestId("browser-url-input").last(), "https://d.example/path?q=a,b");
        await expect(page.getByTestId("browser-url-input")).toHaveCount(4);
        await page.getByTestId("save-button").click();
        await page.waitForURL("/dashboard/*");
        await expect(page.locator("p.url a")).toHaveText([
            "https://a.example/", "https://e.example/path?q=a,b", "https://f.example/", "https://c.example/", "https://d.example/path?q=a,b",
        ]);
    });

    test("oversized browser batches remain editable without losing URLs", async ({ page }) => {
        await page.goto("./add");
        await login(page);
        await selectMonitorType(page, "real-browser");
        const input = page.getByTestId("url-input");
        const batch = Array.from({ length: 26 }, (_, index) => `https://tenant-${index}.example/`).join(",");
        await input.fill("https://keep.example/");
        await pasteUrls(page, input, batch);
        await expect(input).toHaveValue("https://keep.example/");
        await expect(page.getByRole("alert").filter({ hasText: "Up to 25 URLs." })).toBeVisible();
        await expect(page.getByTestId("browser-url-input")).toHaveCount(0);
        await pasteUrls(page, input, "https://a.example/;https://b.example/");
        await expect(page.getByTestId("browser-url-input")).toHaveCount(1);
        expect(await input.evaluate(element => element.validity.valid)).toBe(true);
    });

    test("browser URLs can be added, saved and removed", async ({ page }) => {
        await page.goto("./add");
        await login(page);
        await selectMonitorType(page, "real-browser");
        await page.getByTestId("friendly-name-input").fill("Browser tenants");
        await page.getByTestId("url-input").fill("https://a.example/");
        await expect(page.getByTestId("browser-url-cycle-time")).toHaveCount(0);
        await page.getByTestId("add-browser-url").click();
        await page.getByTestId("browser-url-input").fill("https://b.example/");
        await page.locator("#interval").fill("60");
        await expect(page.getByTestId("browser-url-cycle-time")).toContainText("2 minutes");
        await page.getByTestId("save-button").click();
        await page.waitForURL("/dashboard/*");
        await expect(page.locator("p.url a")).toHaveText([ "https://a.example/", "https://b.example/" ]);
        await expect(page.getByTestId("browser-url-cycle-time")).toHaveCount(0);
        const id = new URL(page.url()).pathname.split("/").pop();
        await page.goto(`./edit/${id}`);
        await expect(page.getByTestId("browser-url-input")).toHaveValue("https://b.example/");
        await expect(page.getByTestId("browser-url-cycle-time")).toContainText("2 minutes");
        await page.getByTestId("remove-first-browser-url").click();
        await expect(page.getByTestId("url-input")).toHaveValue("https://b.example/");
        await expect(page.getByTestId("add-browser-url")).toHaveCount(1);
        await expect(page.getByTestId("remove-first-browser-url")).toHaveCount(0);
        await expect(page.getByTestId("browser-url-cycle-time")).toHaveCount(0);
        await page.getByTestId("save-button").click();
        await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
        await page.goto(`./dashboard/${id}`);
        await expect(page.locator("p.url a")).toHaveText([ "https://b.example/" ]);
        await expect(page.getByTestId("browser-url-cycle-time")).toHaveCount(0);
    });

    test("browser cycle estimate updates with URL count and heartbeat interval", async ({ page }) => {
        await page.goto("./add");
        await login(page);
        await selectMonitorType(page, "real-browser");
        await page.getByTestId("url-input").fill("https://tenant-0.example/");
        await page.locator("#interval").fill("1");
        for (let index = 1; index < 10; index++) {
            await page.getByTestId("add-browser-url").click();
            await page.getByTestId("browser-url-input").last().fill(`https://tenant-${index}.example/`);
        }
        const estimate = page.getByTestId("browser-url-cycle-time");
        await expect(estimate).toContainText("all 10 URLs: 10 seconds");
        await page.locator("#interval").fill("2");
        await expect(estimate).toContainText("all 10 URLs: 20 seconds");
        await page.locator("#interval").fill("360");
        await expect(estimate).toContainText("all 10 URLs: 1 hour.");
        await page.locator("#interval").fill("540");
        await expect(estimate).toContainText(/all 10 URLs: 1 hour.*30 minutes/);
        await page.locator("#interval").fill("2");
        await page.getByTestId("remove-browser-url").last().click();
        await expect(estimate).toContainText("all 9 URLs: 18 seconds");
        await selectMonitorType(page, "http");
        await expect(estimate).toHaveCount(0);
    });

    test("browser URL limit prevents adding a 26th target and allows replacing one", async ({ page }) => {
        await page.goto("./add");
        await login(page);
        await selectMonitorType(page, "real-browser");
        await page.getByTestId("friendly-name-input").fill("Browser URL limit");
        const urls = Array.from({ length: 25 }, (_, index) => `https://tenant-${index}.example/`);
        // Populate the first 24 targets through batch input, then exercise the limit boundary.
        await pasteUrls(page, page.getByTestId("url-input"), urls.slice(0, 24).join(","));
        const addButton = page.getByTestId("add-browser-url");
        await expect(page.getByTestId("browser-url-input")).toHaveCount(23);
        await expect(addButton).toBeEnabled();
        await addButton.click();
        await page.getByTestId("browser-url-input").last().fill(urls[24]);
        await expect(addButton).toBeDisabled();
        await expect(page.getByTestId("browser-url-input")).toHaveCount(24);
        await page.getByTestId("remove-browser-url").last().click();
        await expect(addButton).toBeEnabled();
        await addButton.click();
        await page.getByTestId("browser-url-input").last().fill("https://replacement.example/");
        await page.getByTestId("save-button").click();
        await page.waitForURL("/dashboard/*");
        urls.splice(23, 1);
        urls.push("https://replacement.example/");
        await expect(page.locator("p.url a")).toHaveText(urls);
        const id = new URL(page.url()).pathname.split("/").pop();
        await page.goto(`./edit/${id}`);
        await expect(page.getByTestId("url-input")).toHaveValue(urls[0]);
        await expect(page.getByTestId("browser-url-input")).toHaveCount(24);
        await expect(page.getByTestId("browser-url-input").last()).toHaveValue(urls[24]);
        await expect(page.getByTestId("add-browser-url")).toBeDisabled();
    });

    test("browser clones preserve URLs and type changes keep only the first URL", async ({ page }) => {
        await page.goto("./add");
        await login(page);
        await selectMonitorType(page, "real-browser");
        await page.getByTestId("friendly-name-input").fill("Browser original");
        await page.getByTestId("url-input").fill("https://a.example/path?q=a,b");
        await page.getByTestId("add-browser-url").click();
        await page.getByTestId("browser-url-input").fill("https://b.example/");
        await page.getByTestId("save-button").click();
        await page.waitForURL("/dashboard/*");
        const id = new URL(page.url()).pathname.split("/").pop();
        await page.goto(`./clone/${id}`);
        await expect(page.getByTestId("browser-url-input")).toHaveValue("https://b.example/");
        await page.getByTestId("friendly-name-input").fill("Browser cloned");
        await page.getByTestId("save-button").click();
        await page.waitForURL("/dashboard/*");
        const cloneId = new URL(page.url()).pathname.split("/").pop();
        expect(cloneId).not.toBe(id);
        await page.reload();
        await expect(page.locator("p.url a")).toHaveText([ "https://a.example/path?q=a,b", "https://b.example/" ]);
        await page.goto(`./edit/${cloneId}`);
        await selectMonitorType(page, "http");
        await expect(page.getByTestId("url-input")).toHaveValue("https://a.example/path?q=a,b");
        await selectMonitorType(page, "real-browser");
        await expect(page.getByTestId("browser-url-input")).toHaveCount(0);
        await page.getByTestId("save-button").click();
        await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
        await page.reload();
        await expect(page.getByTestId("url-input")).toHaveValue("https://a.example/path?q=a,b");
        await expect(page.getByTestId("browser-url-input")).toHaveCount(0);
        await page.goto(`./edit/${id}`);
        await expect(page.getByTestId("browser-url-input")).toHaveValue("https://b.example/");
    });

    test("HTTP monitors keep pasted URL lists in a single input", async ({ page }) => {
        await page.goto("./add");
        await login(page);
        await selectMonitorType(page, "http");
        const text = "https://a.example/,https://b.example/";
        await pasteUrls(page, page.getByTestId("url-input"), text);
        await expect(page.getByTestId("url-input")).toHaveValue(text);
        await expect(page.getByTestId("browser-url-input")).toHaveCount(0);
        await expect(page.getByTestId("add-browser-url")).toHaveCount(0);
    });

    test("condition ui", async ({ page }, testInfo) => {
        await page.goto("./add");
        await login(page);
        await screenshot(testInfo, page);
        await selectMonitorType(page);

        await page.getByTestId("add-condition-button").click();
        expect(await page.getByTestId("condition").count()).toEqual(1); // 1 explicitly added

        await page.getByTestId("add-group-button").click();
        expect(await page.getByTestId("condition-group").count()).toEqual(1);
        expect(await page.getByTestId("condition").count()).toEqual(2); // 1 solo conditions + 1 condition in group

        await screenshot(testInfo, page);

        await page.getByTestId("remove-condition").first().click();
        expect(await page.getByTestId("condition").count()).toEqual(1); // 0 solo condition + 1 condition in group

        await page.getByTestId("remove-condition-group").first().click();
        expect(await page.getByTestId("condition-group").count()).toEqual(0);

        await screenshot(testInfo, page);
    });

    test("successful condition", async ({ page }, testInfo) => {
        await page.goto("./add");
        await login(page);
        await screenshot(testInfo, page);
        await selectMonitorType(page);

        const friendlyName = "Example DNS NS";
        await page.getByTestId("friendly-name-input").fill(friendlyName);
        await page.getByTestId("hostname-input").fill("kuma.pet");

        const resolveTypeSelect = page.getByTestId("resolve-type-select");
        await resolveTypeSelect.click();
        await resolveTypeSelect.getByRole("option", { name: "NS" }).click();

        await page.getByTestId("add-condition-button").click();
        expect(await page.getByTestId("condition").count()).toEqual(1); // 1 explicitly added

        await page.getByTestId("add-condition-button").click();
        expect(await page.getByTestId("condition").count()).toEqual(2); // 2 explicitly added

        await page.getByTestId("condition-value").nth(0).fill("carl.ns.cloudflare.com");
        await page.getByTestId("condition-and-or").nth(0).selectOption("or");
        await page.getByTestId("condition-value").nth(1).fill("jean.ns.cloudflare.com");

        await screenshot(testInfo, page);
        await page.getByTestId("save-button").click();
        await page.waitForURL("/dashboard/*");

        await expect(page.getByTestId("monitor-status")).toHaveText("up", { ignoreCase: true });

        await screenshot(testInfo, page);
    });

    test("failing condition", async ({ page }, testInfo) => {
        await page.goto("./add");
        await login(page);
        await screenshot(testInfo, page);
        await selectMonitorType(page);

        const friendlyName = "Example DNS NS";
        await page.getByTestId("friendly-name-input").fill(friendlyName);
        await page.getByTestId("hostname-input").fill("kuma.pet");

        const resolveTypeSelect = page.getByTestId("resolve-type-select");
        await resolveTypeSelect.click();
        await resolveTypeSelect.getByRole("option", { name: "NS" }).click();

        await page.getByTestId("add-condition-button").click();
        expect(await page.getByTestId("condition").count()).toEqual(1); // 1 explicitly added

        await page.getByTestId("condition-value").nth(0).fill("definitely-not.net");

        await screenshot(testInfo, page);
        await page.getByTestId("save-button").click();
        await page.waitForURL("/dashboard/*");

        await expect(page.getByTestId("monitor-status")).toHaveText("down", { ignoreCase: true });

        await screenshot(testInfo, page);
    });

    test("save response settings persist", async ({ page }, testInfo) => {
        await page.goto("./add");
        await login(page);
        await selectMonitorType(page, "http");

        const friendlyName = "Example HTTP Save Response";
        await page.getByTestId("friendly-name-input").fill(friendlyName);
        await page.getByTestId("url-input").fill("https://www.example.com/");

        // Expect error response save enabled by default
        await expect(page.getByLabel("Save HTTP Error Response for Notifications")).toBeChecked();

        await page.getByLabel("Save HTTP Success Response for Notifications").check();
        await page.getByLabel("Save HTTP Error Response for Notifications").uncheck();
        await page.getByLabel("Response Max Length (bytes)").fill("2048");

        await screenshot(testInfo, page);
        await page.getByTestId("save-button").click();
        await page.waitForURL("/dashboard/*");

        await page.getByRole("link", { name: "Edit" }).click();
        await page.waitForURL("/edit/*");

        await expect(page.getByLabel("Save HTTP Success Response for Notifications")).toBeHidden();
        await expect(page.getByLabel("Save HTTP Error Response for Notifications")).not.toBeChecked();
        await expect(page.getByLabel("Response Max Length (bytes)")).toHaveValue("2048");

        await screenshot(testInfo, page);
    });
});
