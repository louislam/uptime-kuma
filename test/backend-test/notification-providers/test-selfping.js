const { describe, test, afterEach, mock } = require("node:test");
const assert = require("node:assert");
const axios = require("axios");

const SelfPing = require("../../../server/notification-providers/selfping");

describe("SelfPing notification provider", () => {
    afterEach(() => mock.restoreAll());

    const notification = { selfpingApiKey: "test-key" };

    test("send() posts the message with the API key", async () => {
        const post = mock.method(axios, "post", async () => ({ status: 200, data: { ok: true } }));

        const result = await new SelfPing().send(notification, "[Shop] [🔴 Down] timeout");

        assert.strictEqual(result, "Sent Successfully.");
        assert.strictEqual(post.mock.callCount(), 1);

        const [url, data, config] = post.mock.calls[0].arguments;
        assert.strictEqual(url, "https://www.selfping.com/api/sms");
        assert.deepStrictEqual(data, { message: "[Shop] [🔴 Down] timeout" });
        assert.strictEqual(config.headers.Authorization, "Bearer test-key");
    });
});
