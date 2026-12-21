const { describe, test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const axios = require("axios");

const AlertNow = require("../../../server/notification-providers/alertnow");
const { Settings } = require("../../../server/settings");
const { UP, DOWN } = require("../../../src/util");

describe("AlertNow.send()", () => {
    const provider = new AlertNow();
    const notification = { alertNowWebhookURL: "https://alertnow.example/hook" };
    const monitorJSON = { id: 1, name: "my monitor" };

    let originalPost;
    let originalGet;
    let posted;

    beforeEach(() => {
        originalPost = axios.post;
        originalGet = Settings.get;
        posted = [];
        axios.post = async (url, data) => {
            posted.push({ url, data });
            return { status: 200 };
        };
        Settings.get = async () => null;
    });

    afterEach(() => {
        axios.post = originalPost;
        Settings.get = originalGet;
    });

    test("down alert includes the monitor name in the summary", async () => {
        await provider.send(notification, "Request failed", monitorJSON, { status: DOWN, name: undefined });

        assert.strictEqual(posted.length, 1);
        assert.strictEqual(posted[0].data.summary, "[my monitor] 🔴 Application went down - Request failed");
        assert.strictEqual(posted[0].data.status, "open");
    });

    test("up alert is sent as a close event with the monitor name", async () => {
        await provider.send(notification, "Up", monitorJSON, { status: UP });

        assert.strictEqual(posted.length, 1);
        assert.strictEqual(posted[0].data.status, "close");
        assert.strictEqual(posted[0].data.event_type, "INFO");
        assert.strictEqual(posted[0].data.summary, "[my monitor] ✅ Application is back online - Up");
        assert.match(posted[0].data.event_id, /_mymonitor$/);
    });
});
