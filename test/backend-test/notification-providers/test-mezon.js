const { describe, test, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert");
const axios = require("axios");

const Mezon = require("../../../server/notification-providers/mezon");
const { UP, DOWN } = require("../../../src/util");

describe("Mezon notification provider", () => {
    let requests;

    beforeEach(() => {
        requests = [];
        mock.method(axios, "post", async (url, data) => {
            requests.push({ url, data });
            return { status: 200, data: "" };
        });
    });

    afterEach(() => mock.restoreAll());

    const mezonWebhookURL = "https://webhook.mezon.ai/webhooks/123/abc.def";
    const notification = { name: "Mezon", mezonWebhookURL };
    const monitor = { id: 42, name: "Website", type: "http", url: "https://example.com" };

    const marked = ({ t, mk }) => mk.map(({ type, s, e }) => [type, t.slice(s, e)]);

    test("DOWN shows the monitor, the error and the address", async () => {
        const result = await new Mezon().send(notification, "[Website] [🔴 Down] timeout", monitor, {
            status: DOWN,
            msg: "timeout",
        });

        assert.strictEqual(result, "Sent Successfully.");
        assert.strictEqual(requests.length, 1);
        assert.strictEqual(requests[0].url, mezonWebhookURL);
        assert.strictEqual(requests[0].data.type, "hook");
        assert.strictEqual(requests[0].data.message.t, "🔴 Website is down\ntimeout\nhttps://example.com");
        assert.deepStrictEqual(marked(requests[0].data.message), [
            ["b", "🔴 Website is down"],
            ["lk", "https://example.com"],
        ]);
    });

    test("UP shows the monitor, the answer and the address", async () => {
        await new Mezon().send(notification, "[Website] [✅ Up] 200 - OK", monitor, { status: UP, msg: "200 - OK" });

        assert.strictEqual(requests[0].data.message.t, "🟢 Website is up\n200 - OK\nhttps://example.com");
    });

    test("a heartbeat without a message falls back to the general one", async () => {
        await new Mezon().send(notification, "[Website] [✅ Up]", monitor, { status: UP, msg: "" });

        assert.strictEqual(requests[0].data.message.t, "🟢 Website is up\n[Website] [✅ Up]\nhttps://example.com");
    });

    test("a host name is not marked as a link", async () => {
        const ping = { id: 43, name: "Router", type: "ping", hostname: "192.0.2.1" };
        await new Mezon().send(notification, "[Router] [🔴 Down]", ping, { status: DOWN, msg: "timeout" });

        assert.strictEqual(requests[0].data.message.t, "🔴 Router is down\ntimeout\n192.0.2.1");
        assert.deepStrictEqual(marked(requests[0].data.message), [["b", "🔴 Router is down"]]);
    });

    test("the test button and expiry notices are sent as they are", async () => {
        const msg = "Domain name example.com will expire in 7 days";
        await new Mezon().send(notification, msg);

        assert.deepStrictEqual(requests[0].data.message, {
            t: `Uptime Kuma\n${msg}`,
            mk: [{ type: "b", s: 0, e: 11 }],
        });
    });

    test("a long error is cut, the address stays", async () => {
        await new Mezon().send(notification, "", monitor, { status: DOWN, msg: "x".repeat(5000) });

        assert.strictEqual(requests[0].data.message.t, `🔴 Website is down\n${"x".repeat(500)}\nhttps://example.com`);
    });

    test("a refused webhook is reported without its address", async () => {
        mock.method(axios, "post", async () => {
            const error = new Error("Request failed with status code 400");
            error.response = { status: 400, statusText: "Bad Request", data: "Invalid token" };
            throw error;
        });

        await assert.rejects(new Mezon().send(notification, "Test"), (error) => {
            assert.match(error.message, /HTTP 400 Bad Request\) Invalid token/);
            assert.ok(!error.message.includes("abc.def"));
            return true;
        });
    });
});
