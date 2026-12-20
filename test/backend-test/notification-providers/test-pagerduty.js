const { describe, test, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert");
const axios = require("axios");
const { R } = require("redbean-node");

const Monitor = require("../../../server/model/monitor");
const { Notification } = require("../../../server/notification");
const PagerDuty = require("../../../server/notification-providers/pagerduty");
const { Settings } = require("../../../server/settings");
const { UptimeKumaServer } = require("../../../server/uptime-kuma-server");
const { UP, DOWN, PENDING, MAINTENANCE } = require("../../../src/util");

describe("PagerDuty auto-resolve on monitor pause and delete", () => {
    let requests;
    let originalProviderList;

    const baseMonitor = {
        id: 42,
        name: "Checkout API",
        type: "http",
        url: "https://example.com/health",
        hostname: null,
        port: null,
    };

    const pdResolveNotification = {
        id: 1,
        name: "On-call PD",
        config: JSON.stringify({
            type: "PagerDuty",
            pagerdutyIntegrationUrl: "https://events.pagerduty.com/v2/enqueue",
            pagerdutyIntegrationKey: "routing-key-123",
            pagerdutyPriority: "critical",
            pagerdutyAutoResolve: "resolve",
        }),
    };

    beforeEach(() => {
        requests = [];
        originalProviderList = Notification.providerList;
        Notification.providerList = {
            PagerDuty: new PagerDuty(),
        };

        mock.method(axios, "request", async (options) => {
            requests.push(options);
            return { status: 202, statusText: "Accepted" };
        });
        mock.method(Settings, "get", async () => null);
    });

    afterEach(() => {
        Notification.providerList = originalProviderList;
        mock.restoreAll();
    });

    test("resolvePagerDutyIfDown() sends resolve when last heartbeat is DOWN and auto-resolve is enabled", async () => {
        mock.method(R, "findOne", async (table) => {
            if (table === "monitor") {
                return baseMonitor;
            }
            if (table === "heartbeat") {
                return { status: DOWN };
            }
            return null;
        });
        mock.method(R, "getAll", async () => [pdResolveNotification]);

        await Monitor.resolvePagerDutyIfDown(42, "Uptime Kuma Monitor Paused", "Monitor paused");

        assert.strictEqual(requests.length, 1);
        assert.strictEqual(requests[0].method, "POST");
        assert.strictEqual(requests[0].url, "https://events.pagerduty.com/v2/enqueue");
        assert.deepStrictEqual(requests[0].data, {
            payload: {
                summary: "[Uptime Kuma Monitor Paused] [Checkout API] Monitor paused",
                severity: "critical",
                source: "https://example.com/health",
            },
            routing_key: "routing-key-123",
            event_action: "resolve",
            dedup_key: "Uptime Kuma/42",
        });
    });

    test("resolvePagerDutyIfDown() skips monitors whose last heartbeat is not DOWN", async () => {
        const nonDownHeartbeats = [null, { status: UP }, { status: PENDING }, { status: MAINTENANCE }];
        mock.method(R, "getAll", async () => [pdResolveNotification]);

        for (const hb of nonDownHeartbeats) {
            mock.method(R, "findOne", async (table) => {
                if (table === "monitor") {
                    return baseMonitor;
                }
                if (table === "heartbeat") {
                    return hb;
                }
                return null;
            });

            await Monitor.resolvePagerDutyIfDown(42, "Uptime Kuma Monitor Paused", "Monitor paused");
            R.findOne.mock.restore();
        }

        assert.strictEqual(requests.length, 0);
    });

    test("resolvePagerDutyIfDown() skips non-PagerDuty and non-auto-resolve notifications", async () => {
        mock.method(R, "findOne", async (table) => {
            if (table === "monitor") {
                return baseMonitor;
            }
            if (table === "heartbeat") {
                return { status: DOWN };
            }
            return null;
        });
        mock.method(R, "getAll", async () => [
            {
                id: 2,
                name: "Slack",
                config: JSON.stringify({ type: "slack" }),
            },
            {
                id: 3,
                name: "PD Do Nothing",
                config: JSON.stringify({
                    type: "PagerDuty",
                    pagerdutyIntegrationUrl: "https://events.pagerduty.com/v2/enqueue",
                    pagerdutyIntegrationKey: "key-off",
                    pagerdutyAutoResolve: "0",
                }),
            },
            {
                id: 4,
                name: "PD Acknowledge Only",
                config: JSON.stringify({
                    type: "PagerDuty",
                    pagerdutyIntegrationUrl: "https://events.pagerduty.com/v2/enqueue",
                    pagerdutyIntegrationKey: "key-ack",
                    pagerdutyAutoResolve: "acknowledge",
                }),
            },
            {
                id: 5,
                name: "PD Unset",
                config: JSON.stringify({
                    type: "PagerDuty",
                    pagerdutyIntegrationUrl: "https://events.pagerduty.com/v2/enqueue",
                    pagerdutyIntegrationKey: "key-unset",
                }),
            },
        ]);

        await Monitor.resolvePagerDutyIfDown(42, "Uptime Kuma Monitor Paused", "Monitor paused");

        assert.strictEqual(requests.length, 0);
    });

    test("resolvePagerDutyIfDown() skips gracefully when monitor does not exist", async () => {
        mock.method(R, "findOne", async () => null);
        const getAllMock = mock.method(R, "getAll", async () => [pdResolveNotification]);

        await Monitor.resolvePagerDutyIfDown(999, "Uptime Kuma Monitor Deleted", "Monitor deleted");

        assert.strictEqual(getAllMock.mock.callCount(), 0);
        assert.strictEqual(requests.length, 0);
    });

    test("resolvePagerDutyIfDown() isolates errors and continues to remaining notifications", async () => {
        mock.method(R, "findOne", async (table) => {
            if (table === "monitor") {
                return baseMonitor;
            }
            if (table === "heartbeat") {
                return { status: DOWN };
            }
            return null;
        });
        mock.method(R, "getAll", async () => [
            { id: 10, name: "Broken JSON", config: "{not-json" },
            {
                id: 11,
                name: "Failing PD",
                config: JSON.stringify({
                    type: "PagerDuty",
                    pagerdutyIntegrationUrl: "https://events.pagerduty.com/v2/enqueue",
                    pagerdutyIntegrationKey: "fail-key",
                    pagerdutyAutoResolve: "resolve",
                }),
            },
            pdResolveNotification,
        ]);

        axios.request.mock.restore();
        mock.method(axios, "request", async (options) => {
            requests.push(options);
            if (options.data.routing_key === "fail-key") {
                throw new Error("PagerDuty unavailable");
            }
            return { status: 202, statusText: "Accepted" };
        });

        await assert.doesNotReject(() =>
            Monitor.resolvePagerDutyIfDown(42, "Uptime Kuma Monitor Paused", "Monitor paused")
        );

        assert.strictEqual(requests.length, 2);
        assert.strictEqual(requests[1].data.routing_key, "routing-key-123");
        assert.strictEqual(requests[1].data.event_action, "resolve");
    });

    test("deleteMonitor() stops monitor, resolves PagerDuty before deleting row, and deletes even if resolve fails", async () => {
        const events = [];
        const fakeServer = {
            monitorList: {
                42: {
                    stop: async () => {
                        events.push("stop");
                    },
                },
            },
        };
        mock.method(UptimeKumaServer, "getInstance", () => fakeServer);
        mock.method(R, "findOne", async (table) => {
            if (table === "monitor") {
                events.push("findMonitor");
                return baseMonitor;
            }
            if (table === "heartbeat") {
                return { status: DOWN };
            }
            return null;
        });
        mock.method(R, "getAll", async () => [pdResolveNotification]);
        mock.method(R, "exec", async (sql) => {
            if (sql.includes("DELETE FROM monitor")) {
                events.push("delete");
            }
        });

        axios.request.mock.restore();
        mock.method(axios, "request", async (options) => {
            events.push("pagerduty:" + options.data.event_action);
            requests.push(options);
            throw new Error("network down");
        });

        await assert.doesNotReject(() => Monitor.deleteMonitor(42));

        assert.strictEqual(42 in fakeServer.monitorList, false);
        assert.deepStrictEqual(events, ["stop", "findMonitor", "pagerduty:resolve", "delete"]);
        assert.strictEqual(requests.length, 1);
        assert.strictEqual(
            requests[0].data.payload.summary,
            "[Uptime Kuma Monitor Deleted] [Checkout API] Monitor deleted"
        );
    });
});
