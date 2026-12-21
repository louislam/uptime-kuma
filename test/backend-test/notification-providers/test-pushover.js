const { describe, test, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert");
const axios = require("axios");

const Pushover = require("../../../server/notification-providers/pushover");
const { Settings } = require("../../../server/settings");
const { DOWN, UP } = require("../../../src/util");

describe("Pushover notification provider", () => {
    const baseNotification = {
        pushoveruserkey: "user-key",
        pushoverapptoken: "app-token",
        pushoversounds: "siren",
        pushoversounds_up: "magic",
        pushoverpriority: "1",
        pushovertitle: "Default Title",
    };
    const monitor = {
        id: 42,
        name: "API Server",
        type: "http",
        url: "https://api.example.com/health",
    };
    const heartbeat = {
        status: DOWN,
        msg: "502 Bad Gateway",
        timezone: "UTC",
        localDateTime: "2026-12-21 12:00:00",
    };

    let post;
    let settingsGet;

    beforeEach(() => {
        post = mock.method(axios, "post", async () => ({ status: 200 }));
        settingsGet = mock.method(Settings, "get", async () => null);
    });

    afterEach(() => mock.restoreAll());

    test("sends default DOWN notification with timestamp", async () => {
        const provider = new Pushover();
        const result = await provider.send(baseNotification, "[API Server] [Down] 502 Bad Gateway", monitor, heartbeat);

        assert.strictEqual(result, "Sent Successfully.");
        assert.strictEqual(post.mock.callCount(), 1);
        const [url, data] = post.mock.calls[0].arguments;
        assert.strictEqual(url, "https://api.pushover.net/1/messages.json");
        assert.strictEqual(data.title, "Default Title");
        assert.strictEqual(data.sound, "siren");
        assert.strictEqual(data.message, "[API Server] [Down] 502 Bad Gateway\n<b>Time (UTC)</b>: 2026-12-21 12:00:00");
    });

    test("uses UP sound and monitor URL when primaryBaseURL is configured", async () => {
        settingsGet.mock.mockImplementation(async () => "https://status.example.com");
        const provider = new Pushover();
        await provider.send(baseNotification, "[API Server] [Up] 200 OK", monitor, { ...heartbeat, status: UP });

        const [, data] = post.mock.calls[0].arguments;
        assert.strictEqual(data.sound, "magic");
        assert.strictEqual(data.url, "https://status.example.com/dashboard/42");
        assert.strictEqual(data.url_title, "Link to Monitor");
    });

    test("renders custom title and message templates when pushoverUseTemplate is enabled", async () => {
        const provider = new Pushover();
        const notification = {
            ...baseNotification,
            pushoverUseTemplate: true,
            pushoverCustomTitle: "{{ status }} {{ name }}",
            pushoverCustomMessage: "Alert for {{ hostnameOrURL }}: {{ heartbeatJSON.msg }}",
        };

        await provider.send(notification, "raw msg", monitor, heartbeat);

        const [, data] = post.mock.calls[0].arguments;
        assert.strictEqual(data.title, "🔴 Down API Server");
        assert.strictEqual(data.message, "Alert for https://api.example.com/health: 502 Bad Gateway");
    });

    test("renders custom templates for test notifications when heartbeatJSON is null", async () => {
        const provider = new Pushover();
        const notification = {
            ...baseNotification,
            pushoverUseTemplate: true,
            pushoverCustomTitle: "{{ status }} Test",
            pushoverCustomMessage: "Message: {{ msg }}",
        };

        await provider.send(notification, "Testing Pushover", null, null);

        const [, data] = post.mock.calls[0].arguments;
        assert.strictEqual(data.title, "⚠️ Test Test");
        assert.strictEqual(data.message, "Message: Testing Pushover");
    });

    test("falls back to default title and message when custom templates are blank", async () => {
        const provider = new Pushover();
        const notification = {
            ...baseNotification,
            pushoverUseTemplate: true,
            pushoverCustomTitle: "   ",
            pushoverCustomMessage: "",
        };

        await provider.send(notification, "Alert message", monitor, heartbeat);

        const [, data] = post.mock.calls[0].arguments;
        assert.strictEqual(data.title, "Default Title");
        assert.strictEqual(data.message, "Alert message\n<b>Time (UTC)</b>: 2026-12-21 12:00:00");
    });

    test("ignores custom templates when pushoverUseTemplate is false", async () => {
        const provider = new Pushover();
        const notification = {
            ...baseNotification,
            pushoverUseTemplate: false,
            pushoverCustomTitle: "Custom {{ name }}",
            pushoverCustomMessage: "Custom {{ msg }}",
        };

        await provider.send(notification, "Testing", null, null);

        const [, data] = post.mock.calls[0].arguments;
        assert.strictEqual(data.title, "Default Title");
        assert.strictEqual(data.message, "Testing");
    });

    test("propagates axios errors through throwGeneralAxiosError", async () => {
        post.mock.mockImplementation(async () => {
            const error = new Error("Request failed");
            error.response = { status: 400, data: { errors: ["user identifier is invalid"] } };
            throw error;
        });

        await assert.rejects(new Pushover().send(baseNotification, "Testing"), /user identifier is invalid/);
    });
});
