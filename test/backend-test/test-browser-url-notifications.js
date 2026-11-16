const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Notification } = require("../../server/notification");
const NotificationProvider = require("../../server/notification-providers/notification-provider");

test("notification providers receive a primary URL without mutating API data", async () => {
    const monitor = { type: "real-browser", url: [ "https://a.example/path?q=a,b", "https://b.example/" ] };
    const original = Notification.providerList;
    let received;
    Notification.providerList = {};
    Notification.providerList["browser-url-test"] = {
        async send(notification, msg, monitorJSON, heartbeat) {
            received = { monitorJSON, heartbeat };
            return "ok";
        },
    };
    try {
        const heartbeat = { msg: "https://b.example/: 200" };
        await Notification.send({ type: "browser-url-test" }, "up", monitor, heartbeat);
        assert.equal(received.monitorJSON.url, monitor.url[0]);
        assert.equal(received.heartbeat, heartbeat);
        assert.equal(monitor.url.length, 2);
        assert.equal(new NotificationProvider().extractAddress(received.monitorJSON), monitor.url[0]);
    } finally {
        Notification.providerList = original;
    }
});
