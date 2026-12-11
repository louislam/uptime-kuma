const { describe, test, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert");
const axios = require("axios");

const Opush = require("../../../server/notification-providers/opush");
const { DOWN, UP } = require("../../../src/util");

const KEY = "AbCdEfGhIjKlMnOpQrStUv";

describe("Opush notification provider", () => {
    const monitor = { id: 7, name: "Website", type: "http", url: "https://example.com/status" };
    const heartbeat = {
        status: DOWN,
        msg: "Connection timed out",
        timezone: "UTC",
        localDateTime: "2026-12-06 12:00:00",
    };
    let post;
    let provider;

    beforeEach(() => {
        post = mock.method(axios, "post", async () => ({ status: 200, data: { code: 200, message: "success" } }));
        provider = new Opush();
        mock.method(provider, "getAxiosConfigWithProxy", (config) => ({ ...config, proxy: false }));
        // No Primary Base URL is set, so no monitor link is added
        mock.method(provider, "primaryBaseURL", async () => null);
    });

    afterEach(() => mock.restoreAll());

    test("sends a DOWN event as a time-sensitive push", async () => {
        const result = await provider.send({ opushKey: KEY }, "Alert", monitor, heartbeat);

        assert.strictEqual(provider.name, "opush");
        assert.strictEqual(result, "Sent Successfully.");
        assert.strictEqual(post.mock.callCount(), 1);
        const [url, body, config] = post.mock.calls[0].arguments;
        assert.strictEqual(url, "https://opu.sh/push");
        assert.strictEqual(config.headers["Content-Type"], "application/json");
        assert.strictEqual(config.proxy, false);
        assert.deepStrictEqual(body, {
            device_key: KEY,
            group: "Uptime Kuma",
            title: "🔴 Website is down",
            body: "Connection timed out\nhttps://example.com/status\nTime (UTC): 2026-12-06 12:00:00",
            level: "timeSensitive",
        });
    });

    test("sends an UP event with the chosen level, group and sound", async () => {
        const notification = { opushKey: KEY, opushUpLevel: "passive", opushGroup: "Prod", opushSound: "chime" };
        await provider.send(notification, "Alert", monitor, { ...heartbeat, status: UP, msg: "200 - OK" });
        assert.deepStrictEqual(post.mock.calls[0].arguments[1], {
            device_key: KEY,
            group: "Prod",
            sound: "chime",
            title: "✅ Website is up",
            body: "200 - OK\nhttps://example.com/status\nTime (UTC): 2026-12-06 12:00:00",
            level: "passive",
        });
    });

    test("links to the monitor when the Primary Base URL is set", async () => {
        mock.method(provider, "primaryBaseURL", async () => "https://status.example.com");
        await provider.send({ opushKey: KEY }, "Alert", monitor, heartbeat);
        assert.strictEqual(post.mock.calls[0].arguments[1].url, "https://status.example.com/dashboard/7");
    });

    test("falls back to the default level when an unknown one is stored", async () => {
        await provider.send({ opushKey: KEY, opushDownLevel: "loud" }, "Alert", monitor, heartbeat);
        assert.strictEqual(post.mock.calls[0].arguments[1].level, "timeSensitive");
    });

    test("sends the test message when both JSON objects are null", async () => {
        await provider.send({ opushKey: KEY }, "Uptime Kuma test", null, null);
        assert.deepStrictEqual(post.mock.calls[0].arguments[1], {
            device_key: KEY,
            group: "Uptime Kuma",
            title: "Uptime Kuma",
            body: "Uptime Kuma test",
            level: "active",
        });
    });

    for (const message of [
        "[Website][https://example.com/status] server certificate example.com will expire in 7 days",
        "Domain name example.com will expire in 14 days",
    ]) {
        test(`sends an expiry message: ${message}`, async () => {
            await provider.send({ opushKey: KEY }, message, null, null);
            assert.deepStrictEqual(post.mock.calls[0].arguments[1], {
                device_key: KEY,
                group: "Uptime Kuma",
                title: "Uptime Kuma",
                body: message,
                level: "active",
            });
        });
    }

    test("uses the monitor name when only the heartbeat is missing", async () => {
        await provider.send({ opushKey: KEY }, "Certificate will expire in 7 days", monitor, null);
        const body = post.mock.calls[0].arguments[1];
        assert.strictEqual(body.title, "Website");
        assert.strictEqual(body.level, "active");
    });

    test("accepts a full push URL, a team channel URL and a company server", () => {
        assert.deepStrictEqual(provider.resolveTarget({ opushKey: `https://opu.sh/${KEY}` }), {
            endpoint: "https://opu.sh/push",
            deviceKey: KEY,
        });
        assert.deepStrictEqual(provider.resolveTarget({ opushKey: `https://opu.sh/c/${KEY}/` }), {
            endpoint: `https://opu.sh/c/${KEY}`,
            deviceKey: null,
        });
        assert.deepStrictEqual(provider.resolveTarget({ opushKey: `https://push.example.com/api/${KEY}` }), {
            endpoint: "https://push.example.com/api/push",
            deviceKey: KEY,
        });
        assert.deepStrictEqual(provider.resolveTarget({ opushKey: `https://push.example.com/api/c/${KEY}` }), {
            endpoint: `https://push.example.com/api/c/${KEY}`,
            deviceKey: null,
        });
        assert.deepStrictEqual(
            provider.resolveTarget({ opushKey: KEY, opushServerURL: "https://push.example.com/api/" }),
            {
                endpoint: "https://push.example.com/api/push",
                deviceKey: KEY,
            }
        );
    });

    test("posts a team channel push without a device key", async () => {
        await provider.send({ opushKey: `https://opu.sh/c/${KEY}` }, "Alert", monitor, heartbeat);
        const [url, body] = post.mock.calls[0].arguments;
        assert.strictEqual(url, `https://opu.sh/c/${KEY}`);
        assert.strictEqual(body.device_key, undefined);
    });

    test("rejects a missing or malformed key", async () => {
        await assert.rejects(provider.send({ opushKey: "" }, "Alert", null, null), /push key is missing/);
        await assert.rejects(provider.send({ opushKey: "short" }, "Alert", null, null), /22 letters and digits/);
        assert.strictEqual(post.mock.callCount(), 0);
    });

    test("reports the server's error message", async () => {
        post.mock.mockImplementation(async () => {
            const error = new Error("Request failed with status code 400");
            error.response = {
                status: 400,
                data: { code: 400, message: "failed to get device token: device key not found" },
            };
            throw error;
        });
        await assert.rejects(provider.send({ opushKey: KEY }, "Alert", null, null), /device key not found/);
    });
});
