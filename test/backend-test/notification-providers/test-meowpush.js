const { describe, test, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const axios = require("axios");
const MeowPush = require("../../../server/notification-providers/meowpush");

describe("MeowPush notification provider", () => {
    const provider = new MeowPush();
    const key = "mpap" + "0".repeat(26);
    const settings = { meowpushKey: ` ${key} ` };
    let post;

    beforeEach(() => {
        post = mock.method(axios, "post", async () => ({ data: { accepted: 1, failed: 0 } }));
        mock.method(provider, "getAxiosConfigWithProxy", (config) => ({ ...config, proxy: false }));
    });
    afterEach(() => mock.restoreAll());

    test("sends the test message without a monitor", async () => {
        assert.equal(await provider.send(settings, "Testing"), "Sent Successfully.");
        assert.equal(post.mock.callCount(), 1);
        const [url, payload, config] = post.mock.calls[0].arguments;
        assert.equal(url, "https://send.meowpush.com/");
        assert.deepEqual(payload, { key, title: "Uptime Kuma", body: "Testing" });
        assert.equal(config.maxRedirects, 0);
        assert.equal(config.proxy, false);
        assert.ok(config.timeout > 0);
    });

    for (const [msg, heartbeat] of [
        ["Site down", { status: 0 }],
        ["Site up", { status: 1 }],
    ]) {
        test(`preserves the event message: ${msg}`, async () => {
            await provider.send(settings, msg, { name: "Site", url: "https://private.example.org" }, heartbeat);
            assert.deepEqual(post.mock.calls[0].arguments[1], { key, title: "Site", body: msg });
        });
    }

    for (const msg of ["Certificate expires tomorrow", "Domain expires tomorrow"]) {
        test(`sends expiry text without a monitor or heartbeat: ${msg}`, async () => {
            await provider.send(settings, msg);
            assert.deepEqual(post.mock.calls[0].arguments[1], { key, title: "Uptime Kuma", body: msg });
        });
    }

    test("trims the optional group and counts Unicode characters", async () => {
        const group = "🐱".repeat(64);
        await provider.send({ ...settings, meowpushGroup: ` ${group} ` }, "Down", { name: "Site" });
        assert.deepEqual(post.mock.calls[0].arguments[1], { key, title: "Site", body: "Down", group });
    });

    test("omits a blank group", async () => {
        await provider.send({ ...settings, meowpushGroup: "  " }, "Testing");
        assert.ok(!Object.hasOwn(post.mock.calls[0].arguments[1], "group"));
    });

    test("rejects groups longer than 64 characters before sending", async () => {
        await assert.rejects(
            provider.send({ ...settings, meowpushGroup: "🐱".repeat(65) }, "Testing"),
            /64 characters/
        );
        assert.equal(post.mock.callCount(), 0);
    });

    test("clips Unicode messages without splitting surrogate pairs", async () => {
        await provider.send(settings, "a" + "🐱".repeat(4000), { name: "a" + "🐱".repeat(256) });
        const payload = post.mock.calls[0].arguments[1];
        assert.equal(payload.title, "a" + "🐱".repeat(255));
        assert.equal(payload.body, "a" + "🐱".repeat(3999));
    });

    test("forwards other push key formats to MeowPush", async () => {
        for (const pushKey of ["mpdv0000000000000001", "mp", "mpFuture:ABC+/_="]) {
            await provider.send({ meowpushKey: pushKey }, "Testing");
            assert.equal(post.mock.calls.at(-1).arguments[1].key, pushKey);
        }
    });

    test("rejects keys without the mp prefix locally", async () => {
        for (const meowpushKey of [undefined, " ", "invalid", "MPexample"]) {
            await assert.rejects(provider.send({ meowpushKey }, "Testing"), /must start with/);
        }
        assert.equal(post.mock.callCount(), 0);
    });

    for (const data of [{ accepted: 0, failed: 0 }, { accepted: 1, failed: 1 }, { accepted: 1 }, null]) {
        test(`rejects incomplete delivery: ${JSON.stringify(data)}`, async () => {
            post.mock.mockImplementation(async () => ({ data }));
            await assert.rejects(provider.send(settings, "Testing"), /MeowPush/);
            assert.equal(post.mock.callCount(), 1);
        });
    }

    test("reports timeouts without retrying", async () => {
        post.mock.mockImplementation(async () => {
            throw Object.assign(new Error("timeout"), { code: "ECONNABORTED" });
        });
        await assert.rejects(provider.send(settings, "Testing"), /ECONNABORTED/);
        assert.equal(post.mock.callCount(), 1);
    });

    test("does not expose provider response data on HTTP errors", async () => {
        post.mock.mockImplementation(async () => {
            throw Object.assign(new Error("test-key"), { response: { status: 403, data: "device-key" } });
        });
        await assert.rejects(provider.send(settings, "Testing"), (error) => {
            assert.match(error.message, /403/);
            assert.doesNotMatch(error.message, /test-key|device-key/);
            return true;
        });
    });
});
