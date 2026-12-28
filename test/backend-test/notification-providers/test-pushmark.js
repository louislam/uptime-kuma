const { describe, test, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert");
const axios = require("axios");

const Pushmark = require("../../../server/notification-providers/pushmark");
const { UP, DOWN } = require("../../../src/util");

describe("Pushmark notification provider", () => {
    let requests;

    beforeEach(() => {
        requests = [];
        mock.method(axios, "post", async (url, data) => {
            requests.push({ url, data });
            return { status: 202, data: { message: "Notification queued" } };
        });
    });

    afterEach(() => mock.restoreAll());

    const notification = { name: "Pushmark", pushmarkChannel: "aB3-dE_7z" };
    const monitor = { id: 42, name: "Website" };

    test("DOWN is sent as an error", async () => {
        const result = await new Pushmark().send(notification, "[Website] [🔴 Down] timeout", monitor, {
            status: DOWN,
            msg: "timeout",
        });

        assert.strictEqual(result, "Sent Successfully.");
        assert.deepStrictEqual(requests, [
            {
                url: "https://api.pushmark.app/aB3-dE_7z",
                data: { title: "Website is down", message: "timeout", type: "error" },
            },
        ]);
    });

    test("UP is sent as a success", async () => {
        await new Pushmark().send(notification, "[Website] [✅ Up] 200 - OK", monitor, { status: UP, msg: "200 - OK" });

        assert.deepStrictEqual(requests[0].data, { title: "Website is up", message: "200 - OK", type: "success" });
    });

    test("a heartbeat without a message falls back to the general one", async () => {
        await new Pushmark().send(notification, "[Website] [✅ Up]", monitor, { status: UP, msg: "" });

        assert.strictEqual(requests[0].data.message, "[Website] [✅ Up]");
    });

    test("the test button and expiry notices are sent as they are", async () => {
        const msg = "Domain name example.com will expire in 7 days";
        await new Pushmark().send(notification, msg);

        assert.deepStrictEqual(requests[0].data, { title: "Uptime Kuma", message: msg, type: "info" });
    });

    test("the channel can be pasted as an address", async () => {
        for (const pushmarkChannel of ["https://api.pushmark.app/aB3-dE_7z", " https://api.pushmark.app/aB3-dE_7z/ "]) {
            await new Pushmark().send({ ...notification, pushmarkChannel }, "Test");
        }

        assert.deepStrictEqual(
            requests.map(({ url }) => url),
            ["https://api.pushmark.app/aB3-dE_7z", "https://api.pushmark.app/aB3-dE_7z"]
        );
    });

    test("an unknown channel is reported", async () => {
        mock.method(axios, "post", async () => {
            const error = new Error("Request failed with status code 404");
            error.response = { status: 404, statusText: "Not Found", data: { error: "Channel not found" } };
            throw error;
        });

        await assert.rejects(new Pushmark().send(notification, "Test"), /HTTP 404 Not Found/);
    });
});
