const { describe, test, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert");
const axios = require("axios");

const QuikPush = require("../../../server/notification-providers/quikpush");
const { UP, DOWN } = require("../../../src/util");

describe("QuikPush notification provider", () => {
    let requests;

    beforeEach(() => {
        requests = [];
        mock.method(Date, "now", () => 1700000000000);
        mock.method(axios, "post", async (url, body, config) => {
            requests.push({ url, ...body, auth: config.headers.Authorization });
            return { status: 202, data: { message: "Notification queued" } };
        });
    });

    afterEach(() => mock.restoreAll());

    const notification = { name: "QuikPush", quikpushApiKey: "qkp_test" };
    const timestamp = "1700000000000";
    const monitor = { id: 42, name: "Website" };

    test("DOWN is sent as an error", async () => {
        const result = await new QuikPush().send(notification, "[Website] [🔴 Down] timeout", monitor, {
            status: DOWN,
            msg: "timeout",
        });

        assert.strictEqual(result, "Sent Successfully.");
        assert.deepStrictEqual(requests, [
            {
                url: "https://api.quikpu.sh/v1/messages",
                data: { title: "Website is down", message: "timeout", type: "error", timestamp },
                wait: false,
                auth: "Bearer qkp_test",
            },
        ]);
    });

    test("UP is sent as a success", async () => {
        await new QuikPush().send(notification, "[Website] [✅ Up] 200 - OK", monitor, { status: UP, msg: "200 - OK" });

        assert.deepStrictEqual(requests[0].data, {
            title: "Website is up",
            message: "200 - OK",
            type: "success",
            timestamp,
        });
    });

    test("a heartbeat without a message falls back to the general one", async () => {
        await new QuikPush().send(notification, "[Website] [✅ Up]", monitor, { status: UP, msg: "" });

        assert.strictEqual(requests[0].data.message, "[Website] [✅ Up]");
    });

    test("the test button and expiry notices are sent as they are", async () => {
        const msg = "Domain name example.com will expire in 7 days";
        await new QuikPush().send(notification, msg);

        assert.deepStrictEqual(requests[0].data, { title: "Uptime Kuma", message: msg, timestamp });
    });

    test("an invalid API key is reported", async () => {
        mock.method(axios, "post", async () => {
            const error = new Error("Request failed with status code 401");
            error.response = { status: 401, statusText: "Unauthorized", data: { error: "invalid API key" } };
            throw error;
        });

        await assert.rejects(new QuikPush().send(notification, "Test"), /HTTP 401 Unauthorized/);
    });
});
