const { describe, test, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert");
const axios = require("axios");

const Gotify = require("../../../server/notification-providers/gotify");
const { DOWN } = require("../../../src/util");

describe("Gotify notification provider", () => {
    const monitor = { id: 1, name: "API Gateway", type: "http", url: "https://api.example.com" };
    const heartbeat = { status: DOWN, msg: "502 Bad Gateway" };
    let post;
    let provider;

    beforeEach(() => {
        post = mock.method(axios, "post", async () => ({ status: 200 }));
        provider = new Gotify();
        mock.method(provider, "getAxiosConfigWithProxy", (config) => ({ ...config, proxy: false }));
    });

    afterEach(() => mock.restoreAll());

    test("sends default title and message when templating is disabled", async () => {
        const result = await provider.send(
            {
                gotifyserverurl: "https://gotify.example.com/",
                gotifyapplicationToken: "app-token",
                gotifyPriority: 7,
            },
            "[API Gateway] [🔴 Down] 502 Bad Gateway",
            monitor,
            heartbeat
        );

        assert.strictEqual(result, "Sent Successfully.");
        assert.strictEqual(post.mock.callCount(), 1);
        const [url, body] = post.mock.calls[0].arguments;
        assert.strictEqual(url, "https://gotify.example.com/message?token=app-token");
        assert.deepStrictEqual(body, {
            message: "[API Gateway] [🔴 Down] 502 Bad Gateway",
            priority: 7,
            title: "Uptime-Kuma",
        });
    });

    test("renders custom Liquid title and message templates when enabled", async () => {
        await provider.send(
            {
                gotifyserverurl: "https://gotify.example.com",
                gotifyapplicationToken: "app-token",
                gotifyUseTemplate: true,
                gotifyCustomTitle: "{{ name }} - {{ status }}",
                gotifyCustomMessage: "{{ hostnameOrURL }}: {{ msg }}",
            },
            "502 Bad Gateway",
            monitor,
            heartbeat
        );

        const [, body] = post.mock.calls[0].arguments;
        assert.deepStrictEqual(body, {
            title: "API Gateway - 🔴 Down",
            priority: 8,
            message: "https://api.example.com: 502 Bad Gateway",
        });
    });

    test("falls back to default title or message when custom template field is blank", async () => {
        await provider.send(
            {
                gotifyserverurl: "https://gotify.example.com",
                gotifyapplicationToken: "app-token",
                gotifyUseTemplate: true,
                gotifyCustomTitle: "{{ name }}",
                gotifyCustomMessage: "   ",
            },
            "Alert text",
            monitor,
            heartbeat
        );

        const [, body] = post.mock.calls[0].arguments;
        assert.deepStrictEqual(body, {
            title: "API Gateway",
            priority: 8,
            message: "Alert text",
        });
    });
});
