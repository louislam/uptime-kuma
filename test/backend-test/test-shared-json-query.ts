process.env.UPTIME_KUMA_HIDE_LOG = [
    "info_db",
    "info_server",
    "info_monitor",
    "warn_monitor",
    "warn_shared-response",
    "debug",
].join(",");

import { describe, test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type { AddressInfo } from "node:net";
import express from "express";
import { createRequire } from "node:module";

// @ts-ignore
import TestDB from "../mock-testdb";
import { UptimeKumaServer } from "../../server/uptime-kuma-server";

const require = createRequire(import.meta.url);
const { R } = require("redbean-node");
const dayjs = require("dayjs");
const Monitor = require("../../server/model/monitor");
const { Notification } = require("../../server/notification");
const { UptimeCalculator } = require("../../server/uptime-calculator");
const SharedResponse = require("../../server/shared-response");
const { Prometheus } = require("../../server/prometheus");
const { UP, DOWN, PENDING, MAINTENANCE } = require("../../src/util");

const DATA_DIR = "./data/test-shared-json-query";
const OWNER = "shared-json-owner";
const OTHER_USER = "shared-json-other";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Poll until fn() returns a truthy value
 * @param fn Polled function
 * @param label Used in the timeout message
 * @param timeout Milliseconds before giving up
 * @returns The truthy value
 */
async function waitFor<T>(fn: () => Promise<T> | T, label: string, timeout = 8000): Promise<T> {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
        const value = await fn();
        if (value) {
            return value;
        }
        await sleep(20);
    }
    throw new Error(`Timed out waiting for: ${label}`);
}

type FixtureMode = { status: number; body: string; delayMs?: number };

/**
 * Health endpoint that counts requests and answers with the current mode
 */
const fixture = {
    server: null as http.Server | null,
    url: "",
    requests: 0,
    mode: { status: 200, body: "{}" } as FixtureMode,
    onRequest: null as (() => void) | null,
};

/**
 * Webhook receiver that records which monitor each notification was for.
 * delayMs makes the notification slow, which keeps the dependent's beat running.
 */
const notifications = {
    server: null as http.Server | null,
    url: "",
    delayMs: 0,
    received: 0,
    hits: [] as { monitorId: number; status: number }[],
};

const io = { to: () => ({ emit: () => {} }), sockets: { adapter: { rooms: new Map() } } };
const running: any[] = [];

/**
 * Set what the health endpoint returns next
 * @param status HTTP status
 * @param body Raw body text, or a value sent as JSON
 * @param delayMs Delay before answering
 * @returns {void}
 */
function respondWith(status: number, body: unknown, delayMs = 0) {
    fixture.mode = { status, body: typeof body === "string" ? body : JSON.stringify(body), delayMs };
}

/**
 * Store a monitor row
 * @param fields Column values
 * @returns Monitor bean
 */
async function createMonitor(fields: Record<string, unknown>) {
    const bean = R.dispense("monitor");
    Object.assign(bean, {
        user_id: OWNER,
        active: 1,
        interval: 3600,
        retryInterval: 3600,
        maxretries: 0,
        resendInterval: 0,
        timeout: 2,
        method: "get",
        maxredirects: 10,
        accepted_statuscodes_json: '["200-299"]',
        upsideDown: 0,
        ...fields,
    });
    if (fields.sourceMonitorId !== undefined) {
        delete bean.sourceMonitorId;
        bean.setConfigValue("sourceMonitorId", fields.sourceMonitorId);
    }
    await R.store(bean);
    return bean;
}

/**
 * Source monitor pointing at the fixture. Its interval is long so that only
 * runSourceCycle() triggers a cycle, unless a test sets a short one.
 * @param fields Column overrides
 * @returns Monitor bean
 */
async function createSource(fields: Record<string, unknown> = {}) {
    return createMonitor({
        name: "health",
        type: "json-query",
        url: fixture.url,
        jsonPath: "status",
        jsonPathOperator: "==",
        expectedValue: "ok",
        ...fields,
    });
}

/**
 * Dependent monitor evaluating one component of the shared response, linked to the webhook
 * @param sourceId Source monitor ID
 * @param jsonPath JSONata expression
 * @param expectedValue Expected value
 * @param fields Column overrides
 * @returns Monitor bean
 */
async function createDependent(
    sourceId: number,
    jsonPath: string,
    expectedValue: string,
    fields: Record<string, unknown> = {}
) {
    const bean = await createMonitor({
        name: `dep ${jsonPath}`,
        type: "json-query-shared",
        jsonPath,
        jsonPathOperator: "==",
        expectedValue,
        sourceMonitorId: sourceId,
        ...fields,
    });
    const link = R.dispense("monitor_notification");
    link.monitor_id = bean.id;
    link.notification_id = notificationId;
    await R.store(link);
    return bean;
}

/**
 * Start a monitor from its stored row, as server.js startMonitor() does
 * @param id Monitor ID
 * @returns Running monitor
 */
async function startMonitor(id: number) {
    const monitor = await R.findOne("monitor", " id = ? ", [id]);
    running.push(monitor);
    await monitor.start(io);
    return monitor;
}

/**
 * Stop a running monitor, as server.js pauseMonitor() does
 * @param monitor Running monitor
 * @returns {Promise<void>}
 */
async function stopMonitor(monitor: any) {
    await monitor.stop();
    const index = running.indexOf(monitor);
    if (index >= 0) {
        running.splice(index, 1);
    }
}

/**
 * Heartbeats of a monitor, oldest first
 * @param id Monitor ID
 * @returns Heartbeat rows
 */
async function beatsOf(id: number) {
    return R.getAll("SELECT * FROM heartbeat WHERE monitor_id = ? ORDER BY id ASC", [id]);
}

/**
 * Wait until a monitor has at least count heartbeats
 * @param id Monitor ID
 * @param count Number of heartbeats
 * @param timeout Milliseconds before giving up
 * @returns Heartbeat rows
 */
async function waitForBeats(id: number, count: number, timeout = 8000) {
    return waitFor(
        async () => {
            const beats = await beatsOf(id);
            return beats.length >= count ? beats : null;
        },
        `${count} heartbeats of monitor #${id}`,
        timeout
    );
}

/**
 * Run exactly one cycle of a source by starting it from its row (its long interval
 * keeps the timer from firing), then wait for each dependent to store its beat.
 * @param sourceId Source monitor ID
 * @param dependentIds Dependents that must record this cycle
 * @returns {Promise<void>}
 */
async function runSourceCycle(sourceId: number, dependentIds: number[] = []) {
    const before = await Promise.all(dependentIds.map(async (id) => (await beatsOf(id)).length));
    const sourceBefore = (await beatsOf(sourceId)).length;
    const source = await startMonitor(sourceId);
    await waitForBeats(sourceId, sourceBefore + 1);
    await stopMonitor(source);
    await Promise.all(dependentIds.map((id, i) => waitForBeats(id, before[i] + 1)));
}

/**
 * Assert that a failure did not leave a stale UP behind
 * @param id Monitor ID
 * @param sinceId Heartbeats with a higher ID were stored after the failure began
 * @returns {Promise<void>}
 */
async function assertNoStaleUp(id: number, sinceId: number) {
    const beats = await beatsOf(id);
    const latest = beats[beats.length - 1];
    assert.notStrictEqual(latest.status, UP, `latest beat of #${id} must not be UP: ${latest.msg}`);
    const upAfter = beats.filter((beat: any) => beat.id > sinceId && beat.status === UP);
    assert.deepStrictEqual(upAfter, [], `no UP beat may be stored for #${id} after the failure`);
}

/**
 * Highest heartbeat ID so far
 * @returns Heartbeat ID
 */
async function lastBeatId() {
    return (await R.getCell("SELECT MAX(id) FROM heartbeat")) ?? 0;
}

const timing = { interval: 3600, retryInterval: 3600, timeout: 2 };

/**
 * A successful source cycle, as a source beat hands it to dispatch()
 * @param body Response body
 * @param fields Overrides, such as time
 * @returns Cycle
 */
function okCycle(body: unknown, fields: Record<string, unknown> = {}) {
    return { ...timing, ok: true, statusCode: 200, rawBody: JSON.stringify(body), ping: 1, ...fields };
}

/**
 * A failed source cycle
 * @param errorMessage Error message of the source request
 * @param fields Overrides, such as time
 * @returns Cycle
 */
function failedCycle(errorMessage: string, fields: Record<string, unknown> = {}) {
    return { ...timing, ok: false, errorKind: "timeout", errorMessage, ...fields };
}

let notificationId = 0;

describe("Shared JSON Query monitors", () => {
    before(async () => {
        fs.rmSync(DATA_DIR, { recursive: true, force: true });
        const testDb = new TestDB(DATA_DIR);
        await testDb.create();
        (globalThis as any).sharedJsonTestDb = testDb;
        Notification.init();
        Prometheus.prototype.update = () => {};
        Prometheus.prototype.remove = () => {};

        for (const id of [OWNER, OTHER_USER]) {
            await R.knex("better_auth_user").insert({
                id,
                name: id,
                email: `${id}@noreply.uptime-kuma.internal`,
                emailVerified: 1,
                username: id,
                displayUsername: id,
                createdAt: new Date(),
                updatedAt: new Date(),
            });
        }

        fixture.server = http.createServer((request, response) => {
            fixture.requests++;
            fixture.onRequest?.();
            const { status, body, delayMs } = fixture.mode;
            setTimeout(() => {
                response.writeHead(status, { "Content-Type": "application/json" });
                response.end(body);
            }, delayMs ?? 0);
        });
        await new Promise<void>((resolve) => fixture.server!.listen(0, "127.0.0.1", resolve));
        fixture.url = `http://127.0.0.1:${(fixture.server.address() as AddressInfo).port}/health`;

        notifications.server = http.createServer((request, response) => {
            notifications.received++;
            let raw = "";
            request.on("data", (chunk) => (raw += chunk));
            request.on("end", () => {
                const payload = JSON.parse(raw);
                setTimeout(() => {
                    notifications.hits.push({ monitorId: payload.monitor?.id, status: payload.heartbeat?.status });
                    response.end("ok");
                }, notifications.delayMs);
            });
        });
        await new Promise<void>((resolve) => notifications.server!.listen(0, "127.0.0.1", resolve));
        notifications.url = `http://127.0.0.1:${(notifications.server.address() as AddressInfo).port}/notify`;

        const notification = R.dispense("notification");
        notification.name = "shared-json-webhook";
        notification.active = 1;
        notification.user_id = OWNER;
        notification.config = JSON.stringify({
            type: "webhook",
            webhookURL: notifications.url,
            webhookContentType: "json",
        });
        await R.store(notification);
        notificationId = notification.id;

        UptimeKumaServer.getInstance();
    });

    after(async () => {
        for (const monitor of [...running]) {
            await stopMonitor(monitor);
        }
        await new Promise((resolve) => fixture.server?.close(resolve));
        await new Promise((resolve) => notifications.server?.close(resolve));
        await (globalThis as any).sharedJsonTestDb.destroy();
    });

    beforeEach(() => {
        fixture.requests = 0;
        fixture.onRequest = null;
        notifications.hits = [];
        notifications.received = 0;
        notifications.delayMs = 0;
        SharedResponse.watchdog.graceMs = 10 * 1000;
        SharedResponse.cycleQueue.maxLength = 50;
        UptimeCalculator.currentDate = null;
        respondWith(200, { status: "ok", db: "up", cache: "down", queue: 3 });
    });

    afterEach(async () => {
        for (const monitor of [...running]) {
            await stopMonitor(monitor);
        }
        UptimeCalculator.currentDate = null;
    });

    test("beat() sends one request per scheduled source cycle and each dependent evaluates it independently", async () => {
        SharedResponse.watchdog.graceMs = 5000;
        const source = await createSource({ interval: 1, retryInterval: 1, timeout: 0.8 });
        const db = await createDependent(source.id, "db", "up");
        const cache = await createDependent(source.id, "cache", "up");
        const queue = await createDependent(source.id, "queue", "3");
        for (const dependent of [db, cache, queue]) {
            await startMonitor(dependent.id);
        }

        const runningSource = await startMonitor(source.id);
        await waitForBeats(source.id, 3, 10000);
        await stopMonitor(runningSource);
        const sourceBeats = (await beatsOf(source.id)).length;
        for (const dependent of [db, cache, queue]) {
            await waitForBeats(dependent.id, sourceBeats);
        }

        assert.ok(sourceBeats >= 3);
        assert.strictEqual(fixture.requests, sourceBeats, "one request per source cycle, none from dependents");
        for (const dependent of [db, cache, queue]) {
            assert.strictEqual(
                (await beatsOf(dependent.id)).length,
                sourceBeats,
                `one beat per cycle for #${dependent.id}`
            );
        }
        assert.ok((await beatsOf(db.id)).every((beat: any) => beat.status === UP));
        assert.ok((await beatsOf(cache.id)).every((beat: any) => beat.status === DOWN));
        assert.ok((await beatsOf(queue.id)).every((beat: any) => beat.status === UP));
    });

    test("beat() keeps standalone HTTP and JSON Query monitors unchanged when nobody subscribes", async () => {
        const plain = await createMonitor({ name: "plain", type: "http", url: fixture.url });
        const query = await createSource({
            name: "standalone query",
            jsonPath: "queue",
            jsonPathOperator: ">",
            expectedValue: "2",
        });

        await runSourceCycle(plain.id);
        await runSourceCycle(query.id);

        const [plainBeat] = await beatsOf(plain.id);
        const [queryBeat] = await beatsOf(query.id);
        assert.strictEqual(plainBeat.status, UP);
        assert.strictEqual(plainBeat.msg, "200 - OK");
        assert.strictEqual(queryBeat.status, UP);
        assert.strictEqual(queryBeat.msg, "JSON query passes (comparing 3 > 2)");
        assert.strictEqual(fixture.requests, 2);
    });

    test("beat() stores separate history, uptime and notifications for each dependent", async () => {
        const source = await createSource();
        const db = await createDependent(source.id, "db", "up");
        const cache = await createDependent(source.id, "cache", "up");
        await startMonitor(db.id);
        await startMonitor(cache.id);

        await runSourceCycle(source.id, [db.id, cache.id]);
        notifications.hits = [];
        respondWith(200, { status: "ok", db: "down", cache: "down" });
        await runSourceCycle(source.id, [db.id, cache.id]);

        await waitFor(() => notifications.hits.length >= 1, "notification for db");
        await sleep(200);
        assert.deepStrictEqual(
            notifications.hits,
            [{ monitorId: db.id, status: DOWN }],
            "only the dependent whose status changed notifies"
        );
        assert.deepStrictEqual(
            (await beatsOf(db.id)).map((beat: any) => beat.status),
            [UP, DOWN]
        );
        assert.deepStrictEqual(
            (await beatsOf(cache.id)).map((beat: any) => beat.status),
            [DOWN, DOWN]
        );

        const dbUptime = (await UptimeCalculator.getUptimeCalculator(db.id)).get24Hour().uptime;
        const cacheUptime = (await UptimeCalculator.getUptimeCalculator(cache.id)).get24Hour().uptime;
        assert.strictEqual(dbUptime, 0.5);
        assert.strictEqual(cacheUptime, 0);
    });

    test("status page heartbeat API lists each dependent with its own history and uptime", async () => {
        const source = await createSource();
        const db = await createDependent(source.id, "db", "up");
        const cache = await createDependent(source.id, "cache", "up");
        await startMonitor(db.id);
        await startMonitor(cache.id);
        await runSourceCycle(source.id, [db.id, cache.id]);

        const statusPage = R.dispense("status_page");
        statusPage.slug = "shared-json";
        statusPage.title = "Shared JSON";
        statusPage.icon = "/icon.svg";
        statusPage.theme = "light";
        statusPage.published = 1;
        statusPage.search_engine_index = 0;
        statusPage.show_tags = 0;
        await R.store(statusPage);
        const group = R.dispense("group");
        group.name = "Components";
        group.public = 1;
        group.status_page_id = statusPage.id;
        await R.store(group);
        for (const [weight, monitor] of [db, cache].entries()) {
            const entry = R.dispense("monitor_group");
            entry.monitor_id = monitor.id;
            entry.group_id = group.id;
            entry.weight = weight;
            await R.store(entry);
        }

        const { default: statusPageRouter } = await import("../../server/routers/status-page-router.js");
        const app = express();
        app.use(statusPageRouter);
        const server = app.listen(0, "127.0.0.1");
        await new Promise((resolve) => server.once("listening", resolve));
        try {
            const port = (server.address() as AddressInfo).port;
            const response = await fetch(`http://127.0.0.1:${port}/api/status-page/heartbeat/shared-json`);
            const body = await response.json();

            assert.strictEqual(response.status, 200);
            assert.strictEqual(body.heartbeatList[db.id].length, 1);
            assert.strictEqual(body.heartbeatList[db.id][0].status, UP);
            assert.strictEqual(body.heartbeatList[cache.id][0].status, DOWN);
            assert.strictEqual(body.uptimeList[`${db.id}_24`], 1);
            assert.strictEqual(body.uptimeList[`${cache.id}_24`], 0);
        } finally {
            await new Promise((resolve) => server.close(resolve));
        }
    });

    test("beat() evaluates the body of an accepted non-2xx response", async () => {
        const source = await createSource({ accepted_statuscodes_json: '["200-299","503"]' });
        const db = await createDependent(source.id, "db", "up");
        const cache = await createDependent(source.id, "cache", "up");
        await startMonitor(db.id);
        await startMonitor(cache.id);
        respondWith(503, { status: "degraded", db: "up", cache: "down" });

        await runSourceCycle(source.id, [db.id, cache.id]);

        const [dbBeat] = await beatsOf(db.id);
        const [cacheBeat] = await beatsOf(cache.id);
        assert.strictEqual(dbBeat.status, UP);
        assert.strictEqual(cacheBeat.status, DOWN);
        assert.match(cacheBeat.msg, /JSON query does not pass/);
        assert.strictEqual(fixture.requests, 1);
    });

    test("beat() marks every dependent DOWN when the source status code is not accepted", async () => {
        const source = await createSource();
        const db = await createDependent(source.id, "db", "up");
        const cache = await createDependent(source.id, "cache", "down");
        await startMonitor(db.id);
        await startMonitor(cache.id);
        await runSourceCycle(source.id, [db.id, cache.id]);
        const failureStart = await lastBeatId();

        respondWith(503, { status: "degraded", db: "up", cache: "down" });
        await runSourceCycle(source.id, [db.id, cache.id]);

        for (const dependent of [db, cache]) {
            const beats = await beatsOf(dependent.id);
            assert.strictEqual(beats.at(-1).status, DOWN);
            assert.strictEqual(beats.at(-1).msg, "Source request failed: Request failed with status code 503");
            await assertNoStaleUp(dependent.id, failureStart);
        }
    });

    test("beat() marks every dependent DOWN in the same cycle when the source request times out", async () => {
        const source = await createSource({ timeout: 0.3 });
        const db = await createDependent(source.id, "db", "up");
        const cache = await createDependent(source.id, "cache", "down");
        await startMonitor(db.id);
        await startMonitor(cache.id);
        await runSourceCycle(source.id, [db.id, cache.id]);
        const failureStart = await lastBeatId();

        respondWith(200, { status: "ok", db: "up", cache: "down" }, 1500);
        await runSourceCycle(source.id, [db.id, cache.id]);

        for (const dependent of [db, cache]) {
            const latest = (await beatsOf(dependent.id)).at(-1);
            assert.strictEqual(latest.status, DOWN);
            assert.match(latest.msg, /^Source request failed: .*timeout/);
            await assertNoStaleUp(dependent.id, failureStart);
        }
        assert.strictEqual(fixture.requests, 2);
    });

    test("beat() marks every dependent DOWN when the shared body is not valid JSON", async () => {
        const source = await createSource({ type: "http" });
        const db = await createDependent(source.id, "db", "up");
        const anything = await createDependent(source.id, "$", "oops", { jsonPathOperator: "contains" });
        await startMonitor(db.id);
        await startMonitor(anything.id);
        await runSourceCycle(source.id, [db.id, anything.id]);
        const failureStart = await lastBeatId();

        respondWith(200, "<html>oops</html>");
        await runSourceCycle(source.id, [db.id, anything.id]);

        assert.strictEqual((await beatsOf(source.id)).at(-1).status, UP, "the HTTP source itself is still UP");
        for (const dependent of [db, anything]) {
            const latest = (await beatsOf(dependent.id)).at(-1);
            assert.strictEqual(latest.status, DOWN);
            assert.strictEqual(latest.msg, "Shared response is not valid JSON (HTTP 200)");
            await assertNoStaleUp(dependent.id, failureStart);
        }
    });

    test("beat() keeps a JSON string body for a dependent that resumes while the request is in flight", async () => {
        const source = await createSource({ type: "http" });
        const literal = await createDependent(source.id, "$", "ok");
        respondWith(200, '"ok"', 400);
        let requestSeen = false;
        fixture.onRequest = () => (requestSeen = true);

        const runningSource = await startMonitor(source.id);
        await waitFor(() => requestSeen, "source request in flight");
        await startMonitor(literal.id);
        await waitForBeats(source.id, 1);
        await stopMonitor(runningSource);
        const [beat] = await waitForBeats(literal.id, 1);

        assert.strictEqual(beat.status, UP, beat.msg);
        assert.strictEqual(beat.msg, "JSON query passes (comparing ok == ok)");
    });

    test("beat() recovers on the next valid response and sends one recovery notification", async () => {
        const source = await createSource();
        const db = await createDependent(source.id, "db", "up");
        await startMonitor(db.id);
        await runSourceCycle(source.id, [db.id]);
        respondWith(200, "not json");
        await runSourceCycle(source.id, [db.id]);
        await waitFor(() => notifications.hits.length >= 1, "DOWN notification");
        notifications.hits = [];

        respondWith(200, { status: "ok", db: "up" });
        await runSourceCycle(source.id, [db.id]);

        const beats = await beatsOf(db.id);
        assert.deepStrictEqual(
            beats.map((beat: any) => beat.status),
            [UP, DOWN, UP]
        );
        assert.strictEqual(beats.at(-1).important, 1);
        await waitFor(() => notifications.hits.length >= 1, "recovery notification");
        await sleep(200);
        assert.deepStrictEqual(notifications.hits, [{ monitorId: db.id, status: UP }]);
    });

    test("beat() counts retries in source cycles and notifies once when they run out", async () => {
        const source = await createSource();
        const db = await createDependent(source.id, "db", "up", { maxretries: 2 });
        await startMonitor(db.id);
        await runSourceCycle(source.id, [db.id]);
        notifications.hits = [];

        respondWith(500, "boom");
        for (let i = 0; i < 3; i++) {
            await runSourceCycle(source.id, [db.id]);
        }

        const beats = await beatsOf(db.id);
        assert.deepStrictEqual(
            beats.map((beat: any) => beat.status),
            [UP, PENDING, PENDING, DOWN]
        );
        assert.deepStrictEqual(
            beats.map((beat: any) => beat.retries),
            [0, 1, 2, 3]
        );
        await waitFor(() => notifications.hits.length >= 1, "DOWN notification");
        await sleep(200);
        assert.deepStrictEqual(notifications.hits, [{ monitorId: db.id, status: DOWN }]);
        assert.strictEqual(fixture.requests, 4, "retries add no requests");

        respondWith(200, { status: "ok", db: "up" });
        await runSourceCycle(source.id, [db.id]);
        const latest = (await beatsOf(db.id)).at(-1);
        assert.strictEqual(latest.status, UP);
        assert.strictEqual(latest.retries, 0);
    });

    test("beat() never turns a failed source into UP for an upside-down dependent", async () => {
        const source = await createSource({ timeout: 0.5 });
        const inverted = await createDependent(source.id, "db", "down", { upsideDown: 1 });
        await startMonitor(inverted.id);
        await runSourceCycle(source.id, [inverted.id]);
        assert.strictEqual((await beatsOf(inverted.id))[0].status, UP, "a failing expression is UP when upside down");
        const failureStart = await lastBeatId();

        respondWith(503, "unavailable");
        await runSourceCycle(source.id, [inverted.id]);
        respondWith(200, "not json");
        await runSourceCycle(source.id, [inverted.id]);
        respondWith(200, { status: "ok", db: "up" }, 1500);
        await runSourceCycle(source.id, [inverted.id]);

        const beats = await beatsOf(inverted.id);
        assert.deepStrictEqual(
            beats.map((beat: any) => beat.status),
            [UP, DOWN, DOWN, DOWN]
        );
        await assertNoStaleUp(inverted.id, failureStart);
    });

    test("stop() and start() pause a dependent without rows and resume it on the next cycle", async () => {
        const source = await createSource();
        const db = await createDependent(source.id, "db", "up");
        const runningDb = await startMonitor(db.id);
        await runSourceCycle(source.id, [db.id]);

        await stopMonitor(runningDb);
        await runSourceCycle(source.id);
        await sleep(200);
        assert.strictEqual((await beatsOf(db.id)).length, 1, "no beats while paused");
        assert.strictEqual(SharedResponse.subscriberCount(source.id), 0);

        await startMonitor(db.id);
        await runSourceCycle(source.id, [db.id]);
        assert.strictEqual((await beatsOf(db.id)).length, 2);
        assert.strictEqual(fixture.requests, 3);
    });

    test("stop() of a replaced instance keeps the instance that replaced it subscribed", async () => {
        const source = await createSource();
        const db = await createDependent(source.id, "db", "up");
        const first = await startMonitor(db.id);
        await startMonitor(db.id);

        await stopMonitor(first);
        await runSourceCycle(source.id, [db.id]);

        assert.strictEqual(SharedResponse.subscriberCount(source.id), 1);
        assert.strictEqual((await beatsOf(db.id)).length, 1);
    });

    test("watchdog marks a dependent DOWN when its source is paused", async () => {
        SharedResponse.watchdog.graceMs = 100;
        const source = await createSource({ interval: 0.2, retryInterval: 0.2, timeout: 0.1 });
        const db = await createDependent(source.id, "db", "up");
        await startMonitor(db.id);
        await runSourceCycle(source.id, [db.id]);
        const failureStart = await lastBeatId();

        await R.exec("UPDATE monitor SET active = 0 WHERE id = ?", [source.id]);
        const beats = await waitForBeats(db.id, 2);

        assert.strictEqual(beats[1].status, DOWN);
        assert.strictEqual(beats[1].msg, `Source monitor #${source.id} is paused`);
        await assertNoStaleUp(db.id, failureStart);
    });

    test("watchdog marks a dependent DOWN when its source is deleted", async () => {
        SharedResponse.watchdog.graceMs = 100;
        const source = await createSource({ interval: 0.2, retryInterval: 0.2, timeout: 0.1 });
        const db = await createDependent(source.id, "db", "up");
        await startMonitor(db.id);
        await runSourceCycle(source.id, [db.id]);
        const failureStart = await lastBeatId();

        await Monitor.deleteMonitor(source.id);
        const beats = await waitForBeats(db.id, 2);

        assert.strictEqual(beats[1].status, DOWN);
        assert.strictEqual(beats[1].msg, "Source monitor not found");
        await assertNoStaleUp(db.id, failureStart);
    });

    test("watchdog marks a dependent DOWN when its source changes to an unsupported type", async () => {
        SharedResponse.watchdog.graceMs = 100;
        const source = await createSource({ interval: 0.2, retryInterval: 0.2, timeout: 0.1 });
        const db = await createDependent(source.id, "db", "up");
        await startMonitor(db.id);
        await runSourceCycle(source.id, [db.id]);
        const failureStart = await lastBeatId();

        await R.exec("UPDATE monitor SET type = 'port' WHERE id = ?", [source.id]);
        const beats = await waitForBeats(db.id, 2);

        assert.strictEqual(beats[1].status, DOWN);
        assert.strictEqual(
            beats[1].msg,
            `Source monitor #${source.id} is not an HTTP(s), keyword or JSON Query monitor`
        );
        await assertNoStaleUp(db.id, failureStart);
    });

    test("watchdog marks a dependent DOWN when an active source stops sending cycles", async () => {
        SharedResponse.watchdog.graceMs = 100;
        const source = await createSource({ interval: 0.2, retryInterval: 0.2, timeout: 0.1 });
        const db = await createDependent(source.id, "db", "up", { maxretries: 1 });
        await startMonitor(db.id);
        await runSourceCycle(source.id, [db.id]);
        const failureStart = await lastBeatId();

        const beats = await waitForBeats(db.id, 3);

        assert.deepStrictEqual(
            beats.slice(0, 3).map((beat: any) => beat.status),
            [UP, PENDING, DOWN],
            "watchdog beats use up retries"
        );
        assert.match(beats[2].msg, new RegExp(`^No response from source monitor #${source.id} within \\d+s$`));
        await assertNoStaleUp(db.id, failureStart);
    });

    test("watchdog reports MAINTENANCE when the source is under maintenance", async () => {
        SharedResponse.watchdog.graceMs = 100;
        const source = await createSource({ interval: 0.2, retryInterval: 0.2, timeout: 0.1 });
        const db = await createDependent(source.id, "db", "up");
        const original = Monitor.isUnderMaintenance;
        Monitor.isUnderMaintenance = async (id: number) => id === source.id;
        try {
            await startMonitor(db.id);
            const [beat] = await waitForBeats(db.id, 1);
            assert.strictEqual(beat.status, MAINTENANCE);
            assert.strictEqual(beat.msg, `Source monitor #${source.id} is under maintenance`);
        } finally {
            Monitor.isUnderMaintenance = original;
        }
    });

    test("sharedHandler() stores every cycle in order while a beat is running", async () => {
        const source = await createSource();
        const db = await createDependent(source.id, "db", "up");
        await startMonitor(db.id);
        SharedResponse.dispatch(source.id, okCycle({ db: "down" }));
        await waitForBeats(db.id, 1);

        notifications.delayMs = 500;
        SharedResponse.dispatch(source.id, okCycle({ db: "up" }));
        await waitFor(() => notifications.received >= 1, "slow recovery notification started");
        SharedResponse.dispatch(source.id, failedCycle("timeout of 2000ms exceeded"));
        SharedResponse.dispatch(source.id, okCycle({ db: "up" }));
        const beats = await waitForBeats(db.id, 4, 10000);
        await waitFor(() => notifications.hits.length >= 4, "DOWN and recovery notifications", 10000);

        assert.deepStrictEqual(
            beats.map((beat: any) => beat.status),
            [DOWN, UP, DOWN, UP],
            "the brief failure between two successes is kept in history"
        );
        assert.strictEqual(beats[2].msg, "Source request failed: timeout of 2000ms exceeded");
        assert.deepStrictEqual(notifications.hits, [
            { monitorId: db.id, status: DOWN },
            { monitorId: db.id, status: UP },
            { monitorId: db.id, status: DOWN },
            { monitorId: db.id, status: UP },
        ]);
    });

    test("sharedHandler() stores each heartbeat at the cycle's observation time", async () => {
        const source = await createSource();
        const db = await createDependent(source.id, "db", "up");
        await startMonitor(db.id);
        const firstTime = dayjs.utc().subtract(3, "minute").startOf("minute").add(5, "second");
        const secondTime = firstTime.add(1, "minute");

        SharedResponse.dispatch(source.id, okCycle({ db: "up" }, { time: R.isoDateTimeMillis(firstTime) }));
        SharedResponse.dispatch(source.id, failedCycle("boom", { time: R.isoDateTimeMillis(secondTime) }));
        const beats = await waitForBeats(db.id, 2);

        assert.deepStrictEqual(
            beats.map((beat: any) => [beat.status, beat.time]),
            [
                [UP, R.isoDateTimeMillis(firstTime)],
                [DOWN, R.isoDateTimeMillis(secondTime)],
            ]
        );
        const calculator = await UptimeCalculator.getUptimeCalculator(db.id);
        const first = calculator.minutelyUptimeDataList[firstTime.startOf("minute").unix()];
        const second = calculator.minutelyUptimeDataList[secondTime.startOf("minute").unix()];
        assert.deepStrictEqual([first?.up, first?.down], [1, 0], "UP counted in the first cycle's minute");
        assert.deepStrictEqual([second?.up, second?.down], [0, 1], "DOWN counted in the second cycle's minute");
        const current = calculator.minutelyUptimeDataList[dayjs.utc().startOf("minute").unix()];
        assert.strictEqual((current?.up ?? 0) + (current?.down ?? 0), 0, "nothing counted at processing time");
    });

    test("enqueueCycle() records an overflow as a non-UP heartbeat when cycles are skipped", async () => {
        SharedResponse.cycleQueue.maxLength = 2;
        const source = await createSource();
        const db = await createDependent(source.id, "db", "up");
        await startMonitor(db.id);
        SharedResponse.dispatch(source.id, okCycle({ db: "down" }));
        await waitForBeats(db.id, 1);

        notifications.delayMs = 500;
        SharedResponse.dispatch(source.id, okCycle({ db: "up" }));
        await waitFor(() => notifications.received >= 1, "slow recovery notification started");
        SharedResponse.dispatch(source.id, failedCycle("timeout of 2000ms exceeded"));
        SharedResponse.dispatch(source.id, okCycle({ db: "up" }));
        SharedResponse.dispatch(source.id, okCycle({ db: "up" }));
        const beats = await waitForBeats(db.id, 4, 10000);
        await sleep(300);

        assert.deepStrictEqual(
            (await beatsOf(db.id)).map((beat: any) => beat.status),
            [DOWN, UP, DOWN, UP]
        );
        assert.strictEqual(beats[2].msg, "Skipped 2 source cycles (1 failed) while busy");
    });

    describe("SharedResponse", () => {
        test("dispatch() hands a cycle to every dependent even if one of them throws", async () => {
            const received: number[] = [];
            const failing = () => {
                throw new Error("broken dependent");
            };
            const working = (cycle: any) => received.push(cycle.statusCode);
            SharedResponse.subscribe(99901, 1, failing);
            SharedResponse.subscribe(99901, 2, working);

            const count = SharedResponse.dispatch(99901, { ok: true, statusCode: 204 });
            await sleep(10);

            assert.strictEqual(count, 2);
            assert.deepStrictEqual(received, [204]);
            SharedResponse.unsubscribe(99901, 1, failing);
            SharedResponse.unsubscribe(99901, 2, working);
            assert.strictEqual(SharedResponse.subscriberCount(99901), 0);
        });

        test("enqueueCycle() keeps waiting cycles in order and summarizes skipped ones beyond the limit", () => {
            SharedResponse.cycleQueue.maxLength = 2;
            const queue: any[] = [];

            SharedResponse.enqueueCycle(queue, { ...okCycle({}), cycleId: 1, time: "t1" }, "dep");
            SharedResponse.enqueueCycle(queue, { ...okCycle({}), cycleId: 2, time: "t2" }, "dep");
            assert.deepStrictEqual(
                queue.map((cycle) => cycle.cycleId),
                [1, 2]
            );

            SharedResponse.enqueueCycle(queue, { ...okCycle({}), cycleId: 3, time: "t3" }, "dep");
            assert.strictEqual(queue.length, 2);
            assert.deepStrictEqual(
                { ...queue[0] },
                { overflow: true, sourceId: undefined, skipped: 2, failed: 0, time: "t2" }
            );
            assert.strictEqual(queue[1].cycleId, 3);
        });

        test("evaluateSharedCycle() stores an overflow without failures as PENDING, never UP", async () => {
            const bean: any = { status: DOWN };
            await SharedResponse.evaluateSharedCycle(
                { jsonPath: "db", jsonPathOperator: "==", expectedValue: "up" },
                bean,
                { overflow: true, skipped: 3, failed: 0 },
                async () => ({ status: true, response: "up" })
            );
            assert.strictEqual(bean.status, PENDING);
            assert.strictEqual(bean.msg, "Skipped 3 source cycles (0 failed) while busy");
        });

        test("validateSharedSource() rejects a missing, foreign, non-HTTP or self source", async () => {
            const source = await createSource({ interval: 45 });
            const foreign = await createSource({ user_id: OTHER_USER });
            const port = await createMonitor({ name: "port", type: "port", hostname: "127.0.0.1", port: 1 });
            const self = await createDependent(source.id, "db", "up");

            /**
             * Dependent bean that is not stored
             * @param sourceMonitorId Source monitor ID
             * @param fields Column overrides
             * @returns Monitor bean
             */
            const draft = (sourceMonitorId: unknown, fields: Record<string, unknown> = {}) => {
                const bean = R.dispense("monitor");
                Object.assign(bean, {
                    type: "json-query-shared",
                    user_id: OWNER,
                    jsonPath: "db",
                    jsonPathOperator: "==",
                    expectedValue: "up",
                    interval: 20,
                    ...fields,
                });
                bean.setConfigValue("sourceMonitorId", sourceMonitorId);
                return bean;
            };

            await assert.rejects(SharedResponse.validateSharedSource(draft(null)), /Source monitor is required/);
            await assert.rejects(SharedResponse.validateSharedSource(draft(987654)), /Source monitor not found/);
            await assert.rejects(SharedResponse.validateSharedSource(draft(foreign.id)), /Source monitor not found/);
            await assert.rejects(SharedResponse.validateSharedSource(draft(port.id)), /must be an HTTP/);
            await assert.rejects(
                SharedResponse.validateSharedSource(draft(self.id, { id: self.id })),
                /cannot use itself/
            );
            await assert.rejects(SharedResponse.validateSharedSource(draft(self.id)), /must be an HTTP/, "no chains");
            await assert.rejects(
                SharedResponse.validateSharedSource(draft(source.id, { jsonPath: "" })),
                /Json Query Expression is required/
            );
            await assert.rejects(
                SharedResponse.validateSharedSource(draft(source.id, { expectedValue: "" })),
                /Expected Value is required/
            );

            const valid = draft(source.id);
            await SharedResponse.validateSharedSource(valid);
            assert.strictEqual(valid.interval, 45, "the interval follows the source");
            assert.strictEqual(valid.retryInterval, 45);
        });

        test("syncDependentIntervals() copies an edited source interval to that source's dependents only", async () => {
            const source = await createSource({ interval: 60 });
            const other = await createSource({ interval: 60 });
            const db = await createDependent(source.id, "db", "up", { interval: 60, retryInterval: 60 });
            const cache = await createDependent(source.id, "cache", "up", { interval: 60, retryInterval: 60 });
            const unrelated = await createDependent(other.id, "db", "up", { interval: 60, retryInterval: 60 });
            const foreign = await createDependent(source.id, "db", "up", {
                user_id: OTHER_USER,
                interval: 60,
                retryInterval: 60,
            });

            source.interval = 120;
            await R.store(source);
            const updated = await SharedResponse.syncDependentIntervals(source);

            /**
             * Stored interval and retry interval of a monitor
             * @param id Monitor ID
             * @returns Both values
             */
            const intervalsOf = async (id: number) => {
                const row = await R.findOne("monitor", " id = ? ", [id]);
                return [row.interval, row.retryInterval];
            };
            assert.deepStrictEqual(updated.sort(), [db.id, cache.id].sort());
            assert.deepStrictEqual(await intervalsOf(db.id), [120, 120]);
            assert.deepStrictEqual(await intervalsOf(cache.id), [120, 120]);
            assert.deepStrictEqual(await intervalsOf(unrelated.id), [60, 60], "another source's dependent");
            assert.deepStrictEqual(await intervalsOf(foreign.id), [60, 60], "another user's monitor");
            assert.deepStrictEqual(await SharedResponse.syncDependentIntervals(source), [], "nothing left to change");
        });
    });
});

describe("Shared response translations", () => {
    const LANG_DIR = path.join("src", "lang");
    const KEYS = [
        "sharedResponse",
        "sharedResponseSourceMonitor",
        "sharedResponseDescription",
        "sharedResponseNoSourceMonitor",
        "sharedResponseIntervalDescription",
        "sharedResponseDeleteSourceWarning",
    ];

    /**
     * Locale files of the languages offered in the UI (src/i18n.js languageList), plus en
     * @returns {string[]} File names
     */
    function supportedLocaleFiles() {
        const source = fs.readFileSync(path.join("src", "i18n.js"), "utf8");
        const list = source.slice(source.indexOf("const languageList = {"), source.indexOf("};"));
        const codes = [...list.matchAll(/^\s+"?([\w-]+)"?:/gm)].map((match) => match[1]);
        return ["en", ...codes]
            .map((code) => `${code}.json`)
            .filter((file) => fs.existsSync(path.join(LANG_DIR, file)));
    }

    test("every supported locale file has the shared response keys with placeholders and plural forms intact", () => {
        const files = supportedLocaleFiles();
        for (const key of KEYS) {
            assert.match(key, /^sharedResponse[A-Za-z0-9]*$/, `${key} is camelCase with the sharedResponse prefix`);
        }
        assert.ok(files.includes("en.json"), "en.json is checked");
        assert.ok(files.length > 1, "at least one translated locale is checked");

        for (const file of files) {
            const messages = JSON.parse(fs.readFileSync(path.join(LANG_DIR, file), "utf8"));
            for (const key of KEYS) {
                assert.strictEqual(typeof messages[key], "string", `${file} is missing ${key}`);
                assert.notStrictEqual(messages[key].trim(), "", `${file} has an empty ${key}`);
            }
            const forms = messages.sharedResponseDeleteSourceWarning.split(" | ");
            assert.strictEqual(forms.length, 2, `${file} must keep both plural forms`);
            assert.ok(forms[1].includes("{count}"), `${file} must keep {count} in the plural form`);
            const sharedKeys = Object.keys(messages).filter((key) => key.toLowerCase().startsWith("sharedresponse"));
            assert.deepStrictEqual(sharedKeys.sort(), [...KEYS].sort(), `${file} uses one camelCase key style`);
        }
    });
});
