const { describe, test, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert");
const axios = require("axios");

const TeamPager = require("../../../server/notification-providers/teampager");
const { UP, DOWN } = require("../../../src/util");

describe("TeamPager notification provider", () => {
    let requests;

    beforeEach(() => {
        requests = [];
        mock.method(axios, "post", async (url, data, config) => {
            requests.push({ url, data, config });
            return { status: 202, data: { accepted: true } };
        });
    });

    afterEach(() => mock.restoreAll());

    const notification = {
        name: "TeamPager",
        teampagerWebhookURL: "https://hooks.teampager.io/webhooks/org-1?scheduleId=board-1",
        teampagerWebhookSecret: "tpwh_test",
    };
    const monitor = { id: 42, name: "Website" };

    test("send() posts to the webhook URL with the secret in X-Webhook-Key", async () => {
        const result = await new TeamPager().send(notification, "Website is down", monitor, { status: DOWN });

        assert.strictEqual(result, "Sent Successfully.");
        assert.strictEqual(requests.length, 1);
        assert.strictEqual(requests[0].url, "https://hooks.teampager.io/webhooks/org-1?scheduleId=board-1");
        assert.strictEqual(requests[0].config.headers["X-Webhook-Key"], "tpwh_test");
        assert.strictEqual(requests[0].config.headers["Content-Type"], "application/json");
    });

    test("DOWN opens a page keyed on the monitor", async () => {
        await new TeamPager().send(notification, "Website is down", monitor, { status: DOWN });

        assert.deepStrictEqual(requests[0].data, {
            summary: "Uptime Kuma: Website",
            message: "Website is down",
            dedupKey: "uptime-kuma-42",
            status: "firing",
        });
    });

    test("UP resolves the page with the same key", async () => {
        await new TeamPager().send(notification, "Website is up", monitor, { status: UP });

        assert.strictEqual(requests[0].data.dedupKey, "uptime-kuma-42");
        assert.strictEqual(requests[0].data.status, "resolved");
    });

    test("the test button sends a test page", async () => {
        await new TeamPager().send(notification, "TeamPager Testing");

        assert.deepStrictEqual(requests[0].data, {
            summary: "Uptime Kuma test",
            message: "TeamPager Testing",
            dedupKey: "uptime-kuma-test",
            status: "firing",
        });
    });

    test("certificate expiry is sent without a key", async () => {
        const msg = "[Website][https://example.com] server certificate example.com will expire in 7 days";
        await new TeamPager().send(notification, msg);

        assert.deepStrictEqual(requests[0].data, {
            summary: `Uptime Kuma: ${msg}`,
            message: msg,
            status: "firing",
        });
    });

    test("domain expiry is sent without a key", async () => {
        await new TeamPager().send(notification, "Domain name example.com will expire in 7 days");

        assert.deepStrictEqual(requests[0].data, {
            summary: "Uptime Kuma: Domain name example.com will expire in 7 days",
            message: "Domain name example.com will expire in 7 days",
            status: "firing",
        });
    });

    test("send() reports the HTTP status when the secret is rejected", async () => {
        mock.method(axios, "post", async () => {
            const error = new Error("Request failed with status code 401");
            error.response = { status: 401, statusText: "Unauthorized", data: { error: "unauthorized" } };
            throw error;
        });

        await assert.rejects(
            new TeamPager().send(notification, "Website is down", monitor, { status: DOWN }),
            /HTTP 401 Unauthorized/
        );
    });
});
