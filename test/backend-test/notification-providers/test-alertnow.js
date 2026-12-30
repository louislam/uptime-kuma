const { describe, test, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert");
const axios = require("axios");
const AlertNow = require("../../../server/notification-providers/alertnow");
const { Settings } = require("../../../server/settings");
const { UP, DOWN } = require("../../../src/util");

describe("AlertNow notification provider", () => {
    let sent;
    beforeEach(() => {
        sent = [];
        mock.method(Settings, "get", async () => null);
        mock.method(axios, "post", async (url, data) => {
            sent.push(data);
            return { status: 200, data: "" };
        });
    });
    afterEach(() => mock.restoreAll());
    const notification = { alertNowWebhookURL: "https://example.com/webhook" };
    const monitor = { id: 7, name: "My Monitor", type: "http", url: "https://example.com" };
    const heartbeat = (status) => ({ monitorID: 7, status, msg: "msg", time: "2026-01-01 00:00:00.000" });

    test("down alert uses monitor name", async () => {
        await new AlertNow().send(notification, "down", monitor, heartbeat(DOWN));
        assert.match(sent.at(-1).summary, /^\[My Monitor\]/);
        assert.strictEqual(sent.at(-1).status, "open");
    });
    test("up alert closes with monitor name", async () => {
        await new AlertNow().send(notification, "up", monitor, heartbeat(UP));
        assert.match(sent.at(-1).summary, /^\[My Monitor\]/);
        assert.strictEqual(sent.at(-1).status, "close");
        assert.match(sent.at(-1).event_id, /_MyMonitor$/);
    });
    test("missing monitor does not throw", async () => {
        await new AlertNow().send(notification, "up", null, heartbeat(UP));
        assert.match(sent.at(-1).summary, /^\[Unknown monitor\]/);
    });
});
