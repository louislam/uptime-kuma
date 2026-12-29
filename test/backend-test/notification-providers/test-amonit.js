const { describe, test, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert");
const axios = require("axios");

const Amonit = require("../../../server/notification-providers/amonit");
const { UP, DOWN } = require("../../../src/util");

describe("Amonit notification provider", () => {
    let requests;

    beforeEach(() => {
        requests = [];
        mock.method(axios, "post", async (url, data) => {
            requests.push({ url, data });
            return { status: 200, data: {} };
        });
    });

    afterEach(() => mock.restoreAll());

    const url = "https://example.amonit.dev/api/v1/integrations/token/events";
    const notification = { name: "Amonit", amonitIntegrationURL: url };
    const monitor = { id: 42, name: "Website", type: "http", url: "https://example.com" };

    for (const [name, status] of [
        ["DOWN", DOWN],
        ["UP", UP],
    ]) {
        test(`${name} is sent with the monitor and the heartbeat`, async () => {
            const heartbeat = { monitorID: 42, status, msg: "some reason" };
            const result = await new Amonit().send(notification, "some message", monitor, heartbeat);

            assert.strictEqual(result, "Sent Successfully.");
            assert.deepStrictEqual(requests, [{ url, data: { heartbeat, monitor, msg: "some message" } }]);
        });
    }

    test("the test button and expiry notices are sent as a message only", async () => {
        const msg = "Domain name example.com will expire in 7 days";
        await new Amonit().send(notification, msg);

        assert.deepStrictEqual(requests, [{ url, data: { heartbeat: null, monitor: null, msg } }]);
    });

    test("spaces around a pasted URL are ignored", async () => {
        await new Amonit().send({ ...notification, amonitIntegrationURL: ` ${url}\n` }, "Amonit Testing");

        assert.strictEqual(requests[0].url, url);
    });

    test("a wrong token is reported", async () => {
        mock.method(axios, "post", async () => {
            const error = new Error("Request failed with status code 401");
            error.response = {
                status: 401,
                statusText: "Unauthorized",
                data: { message: "Invalid or missing integration token." },
            };
            throw error;
        });

        await assert.rejects(
            new Amonit().send(notification, "Amonit Testing"),
            /HTTP 401 Unauthorized.*Invalid or missing/
        );
    });
});
