const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { UP, DOWN, PENDING, MAINTENANCE } = require("../../src/util");
// Load the monitor types in the same order as the server entry point.
require("../../server/uptime-kuma-server");
const Monitor = require("../../server/model/monitor");
const { GroupMonitorType } = require("../../server/monitor-types/group");

describe("Group monitor", () => {
    /**
     * Set up a group with the given latest child heartbeats.
     * @param {import("node:test").TestContext} t Test context
     * @param {Array<number|null>} statuses Latest statuses, or null for missing heartbeats
     * @param {object} options Group options
     * @param {string|null} options.mode Group mode, or null for a legacy group
     * @param {number[]} options.paused Indexes of paused children
     * @returns {() => Promise<object>} Run one group check and return its heartbeat
     */
    function setupGroup(t, statuses, { mode = "any", paused = [] } = {}) {
        const monitor = Object.assign(Object.create(Monitor.prototype), { id: 1 });
        if (mode !== null) {
            monitor.applyClientConfig({ groupMode: mode });
        }

        t.mock.method(Monitor, "getChildren", async (id) => {
            assert.equal(id, monitor.id);
            return statuses.map((_, index) => ({
                id: index + 2,
                name: `Child ${index + 1}`,
                active: !paused.includes(index),
            }));
        });
        t.mock.method(Monitor, "getPreviousHeartbeat", async (id) => {
            assert.ok(!paused.includes(id - 2));
            const status = statuses[id - 2];
            return status === null ? null : { status };
        });

        const group = new GroupMonitorType();
        return async () => {
            const heartbeat = { status: DOWN };
            await group.check(monitor, heartbeat);
            return heartbeat;
        };
    }

    test("reports UP with the number of available active children", async (t) => {
        const check = setupGroup(t, [DOWN, UP]);
        assert.deepEqual(await check(), { status: UP, msg: "1 of 2 active child monitors up" });
    });

    test("throws when every active child is DOWN", async (t) => {
        const check = setupGroup(t, [DOWN, DOWN]);
        await assert.rejects(check, /Child monitors down: Child 1, Child 2/);
    });

    test("reports PENDING when no child is UP and a check is pending", async (t) => {
        const check = setupGroup(t, [DOWN, PENDING, null]);
        assert.deepEqual(await check(), { status: PENDING, msg: "Awaiting child monitors: Child 2, Child 3" });
    });

    test("ignores paused children, even with a previous UP heartbeat", async (t) => {
        const check = setupGroup(t, [UP, DOWN], { paused: [0] });
        await assert.rejects(check, /Child monitors down: Child 2$/);
    });

    test("reports PENDING with no active children", async (t) => {
        const check = setupGroup(t, [UP], { paused: [0] });
        assert.deepEqual(await check(), { status: PENDING, msg: "No active child monitors" });
    });

    test("reports PENDING for an empty OR group", async (t) => {
        const check = setupGroup(t, []);
        assert.equal((await check()).status, PENDING);
    });

    test("uses the failure path when the only child outside maintenance is DOWN", async (t) => {
        const check = setupGroup(t, [DOWN, MAINTENANCE]);
        await assert.rejects(check, /Child monitors down: Child 1$/);
    });

    test("reports PENDING when every active child is under maintenance", async (t) => {
        const check = setupGroup(t, [MAINTENANCE, MAINTENANCE, UP], { paused: [2] });
        assert.deepEqual(await check(), { status: PENDING, msg: "All active child monitors under maintenance" });
    });

    test("reports UP for a reachable child during another child's maintenance", async (t) => {
        const check = setupGroup(t, [UP, MAINTENANCE]);
        assert.deepEqual(await check(), { status: UP, msg: "1 of 2 active child monitors up" });
    });

    test("still reports PENDING for a child awaiting a check during maintenance", async (t) => {
        const check = setupGroup(t, [DOWN, MAINTENANCE, PENDING, null]);
        assert.deepEqual(await check(), { status: PENDING, msg: "Awaiting child monitors: Child 3, Child 4" });
    });

    test("recovers as soon as one child is UP", async (t) => {
        const statuses = [DOWN, DOWN];
        const check = setupGroup(t, statuses);
        await assert.rejects(check, /Child monitors down/);

        statuses[0] = UP;
        assert.equal((await check()).status, UP);
    });

    for (const mode of [null, "all"]) {
        test(`retains AND behavior with mode ${mode ?? "unset"}`, async (t) => {
            const statuses = [UP, DOWN, PENDING];
            const check = setupGroup(t, statuses, { mode });
            await assert.rejects(check, /Child monitors down: Child 2; pending: Child 3/);

            statuses[1] = MAINTENANCE;
            assert.equal((await check()).status, PENDING);

            statuses[2] = UP;
            assert.deepEqual(await check(), { status: UP, msg: "All children up and running" });
        });
    }
});
