import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { createRequire } from "node:module";
import dayjs from "dayjs";
import promClient from "prom-client";

// @ts-ignore
import TestDB from "../mock-testdb";
import { UptimeKumaServer } from "../../server/uptime-kuma-server";

const require = createRequire(import.meta.url);
const { R } = require("redbean-node");
const { DOWN, UP } = require("../../src/util");
const { MonitorStats } = require("../../server/monitor-stats");
const { Prometheus } = require("../../server/prometheus");
const { updatePrometheusStats } = require("../../server/prometheus-monitor");

const MINUTE = 60;
const HOUR = 3600;
const DAY = 86400;

/** 30 seconds before midnight, so one minute later the minute, hour and day all roll over */
const T0 = dayjs.utc("2024-06-15T23:59:30Z");
const T1 = T0.add(1, "minute");

/**
 * Start of each window, the same bounds as MonitorStats.collect()
 * @param {dayjs.Dayjs} now Current time
 * @returns {{minutely: number, hourly: number, daily: number}} Window starts (unix seconds)
 */
function windowStarts(now) {
    const unix = now.unix();
    return {
        minutely: Math.floor(unix / MINUTE) * MINUTE - MINUTE * (24 * 60 - 1),
        hourly: Math.floor(unix / HOUR) * HOUR - HOUR * (24 * 30 - 1),
        daily: Math.floor(unix / DAY) * DAY - DAY * (365 - 1),
    };
}

/**
 * Exported values of a monitor's gauge
 * @param {string} name Metric name
 * @param {number} monitorID Monitor id
 * @returns {Promise<Record<string, number>>} window (or "value") -> value
 */
async function gauge(name, monitorID) {
    const metric = await promClient.register.getSingleMetric(name).get();
    const result = {};
    for (const entry of metric.values) {
        if (entry.labels.monitor_id === monitorID) {
            result[entry.labels.window ?? "value"] = entry.value;
        }
    }
    return result;
}

/**
 * Assert the uptime and windowed response time gauges equal the cached stats
 * @param {number} monitorID Monitor id
 * @param {number[]} uptime Expected 1d, 30d, 365d ratios
 * @param {number[]} avgPing Expected 1d, 30d, 365d average ping (ms)
 * @returns {Promise<void>}
 */
async function assertWindows(monitorID, uptime, avgPing) {
    const stats = MonitorStats.get(monitorID);
    assert.ok(stats, "the stats cache holds the monitor");
    assert.deepStrictEqual(await gauge("monitor_uptime_ratio", monitorID), {
        "1d": stats.uptime24,
        "30d": stats.uptime720,
        "365d": stats.uptime1y,
    });
    assert.deepStrictEqual(await gauge("monitor_response_time_seconds", monitorID), {
        "1d": stats.avgPing / 1000,
        "30d": stats.avgPing720 / 1000,
        "365d": stats.avgPing1y / 1000,
    });
    const ratios = [stats.uptime24, stats.uptime720, stats.uptime1y];
    const pings = [stats.avgPing, stats.avgPing720, stats.avgPing1y];
    for (let i = 0; i < 3; i++) {
        assert.ok(Math.abs(ratios[i] - uptime[i]) < 1e-9, `uptime[${i}] ${ratios[i]} != ${uptime[i]}`);
        assert.strictEqual(pings[i], Number(avgPing[i].toFixed(2)), `avgPing[${i}]`);
    }
}

/**
 * Store one stat bucket
 * @param {string} table stat table
 * @param {number} monitorID Monitor id
 * @param {number} timestamp Bucket start (unix seconds)
 * @param {number} up Up beats
 * @param {number} down Down beats
 * @param {number} ping Average ping of the up beats
 * @returns {Promise<void>}
 */
async function seedStat(table, monitorID, timestamp, up, down, ping) {
    await R.exec(`INSERT INTO ${table} (monitor_id, timestamp, up, down, ping) VALUES (?, ?, ?, ?, ?)`, [
        monitorID,
        timestamp,
        up,
        down,
        ping,
    ]);
}

test("Push API feeds the Prometheus uptime gauges from the stats cache", async (t) => {
    const testDb = new TestDB("./data/test-push-prometheus");
    let apiServer: http.Server;
    let baseUrl = "";
    let monitor;

    t.mock.timers.enable({ apis: ["Date"], now: T0.valueOf() });

    t.before(async () => {
        fs.rmSync("./data/test-push-prometheus", { recursive: true, force: true });
        await testDb.create();
        await Prometheus.init();

        const bean = R.dispense("monitor");
        bean.name = "push-prometheus";
        bean.type = "push";
        bean.push_token = "push-prometheus-token";
        bean.interval = 90;
        bean.active = 1;
        bean.maxretries = 0;
        bean.resendInterval = 0;
        bean.upsideDown = false;
        await R.store(bean);
        monitor = await R.findOne("monitor", " id = ? ", [bean.id]);

        // History before the pushes: one beat just inside, one just outside each window
        const since = windowStarts(T0);
        const minuteKey = Math.floor(T0.unix() / MINUTE) * MINUTE;
        const hourKey = Math.floor(T0.unix() / HOUR) * HOUR;
        const dayKey = Math.floor(T0.unix() / DAY) * DAY;
        await seedStat("stat_minutely", monitor.id, minuteKey - 10 * MINUTE, 3, 0, 400);
        await seedStat("stat_minutely", monitor.id, since.minutely, 0, 1, 0);
        await seedStat("stat_minutely", monitor.id, since.minutely - MINUTE, 0, 5, 0);
        await seedStat("stat_hourly", monitor.id, hourKey - 10 * DAY, 7, 0, 500);
        await seedStat("stat_hourly", monitor.id, since.hourly, 0, 1, 0);
        await seedStat("stat_hourly", monitor.id, since.hourly - HOUR, 0, 5, 0);
        await seedStat("stat_daily", monitor.id, dayKey - 200 * DAY, 15, 0, 600);
        await seedStat("stat_daily", monitor.id, since.daily, 0, 1, 0);
        await seedStat("stat_daily", monitor.id, since.daily - DAY, 0, 5, 0);

        const { default: apiRouter } = await import("../../server/routers/api-router");
        const app = express();
        app.set("query parser", UptimeKumaServer.getInstance().app.get("query parser"));
        app.use(apiRouter);
        apiServer = app.listen(0, "127.0.0.1");
        await new Promise((resolve) => apiServer.once("listening", resolve));
        baseUrl = `http://127.0.0.1:${(apiServer.address() as AddressInfo).port}`;
    });

    t.after(async () => {
        if (apiServer) {
            await new Promise((resolve) => apiServer.close(resolve));
        }
        await testDb.destroy();
    });

    /**
     * Push a heartbeat
     * @param {string} query Query string
     * @returns {Promise<void>}
     */
    async function push(query) {
        const response = await fetch(`${baseUrl}/api/push/${monitor.push_token}?${query}`);
        assert.deepStrictEqual(await response.json(), { ok: true });
    }

    await t.test("an on-time push exports every window without a missed heartbeat", async () => {
        await MonitorStats.refresh([monitor.id]);

        await push("status=up&msg=OK&ping=200");

        assert.deepStrictEqual(await gauge("monitor_status", monitor.id), { value: UP });
        assert.deepStrictEqual(await gauge("monitor_response_time", monitor.id), { value: 200 });
        await assertWindows(monitor.id, [4 / 5, 8 / 9, 16 / 17], [1400 / 4, 3700 / 8, 9200 / 16]);
    });

    await t.test("pushes after a missed heartbeat refresh the windows", async () => {
        // A missed heartbeat, recorded the way the scheduled push check does it
        t.mock.timers.setTime(T0.add(10, "second").valueOf());
        const downBeat = R.dispense("heartbeat");
        downBeat.monitor_id = monitor.id;
        downBeat.status = DOWN;
        downBeat.time = R.isoDateTimeMillis(dayjs.utc());
        downBeat.msg = "No heartbeat in the time window";
        downBeat.ping = null;
        downBeat.important = 1;
        await R.store(downBeat);
        await MonitorStats.recordBeat(monitor.id, DOWN, parseFloat(downBeat.ping));
        updatePrometheusStats(new Prometheus(monitor, []), monitor.id, downBeat, undefined);
        await assertWindows(monitor.id, [4 / 6, 8 / 10, 16 / 18], [1400 / 4, 3700 / 8, 9200 / 16]);

        t.mock.timers.setTime(T0.add(20, "second").valueOf());
        await push("status=up&msg=OK&ping=500");
        assert.deepStrictEqual(await gauge("monitor_status", monitor.id), { value: UP });
        await assertWindows(monitor.id, [5 / 7, 9 / 11, 17 / 19], [1900 / 5, 4200 / 9, 9700 / 17]);

        // The next minute, hour and day: the oldest DOWN of each window expires
        t.mock.timers.setTime(T1.valueOf());
        await push("status=up&msg=OK&ping=300");
        await assertWindows(monitor.id, [6 / 7, 10 / 11, 18 / 19], [2200 / 6, 4500 / 10, 10000 / 18]);
    });

    await t.test("a fresh process exports the windows after its stats warm-up", async () => {
        // What a restart loses: the in-memory gauges and the stats cache
        for (const name of [
            "monitor_status",
            "monitor_response_time",
            "monitor_uptime_ratio",
            "monitor_response_time_seconds",
        ]) {
            promClient.register.getSingleMetric(name).reset();
        }
        MonitorStats.cache.clear();
        MonitorStats.windows.clear();

        // Before the warm-up, like scheduled monitors: status only, no uptime gauges
        t.mock.timers.setTime(T1.add(5, "second").valueOf());
        await push("status=up&msg=OK&ping=100");
        assert.deepStrictEqual(await gauge("monitor_status", monitor.id), { value: UP });
        assert.deepStrictEqual(await gauge("monitor_response_time", monitor.id), { value: 100 });
        assert.deepStrictEqual(await gauge("monitor_uptime_ratio", monitor.id), {});

        // After the warm-up the next push exports what the grouped SQL holds plus that push
        await MonitorStats.refresh([monitor.id]);
        const warm = structuredClone(MonitorStats.windows.get(monitor.id));
        t.mock.timers.setTime(T1.add(10, "second").valueOf());
        await push("status=up&msg=OK&ping=700");
        const sums = [warm.minutely, warm.hourly30, warm.daily365];
        await assertWindows(
            monitor.id,
            sums.map((sum) => (sum.up + 1) / (sum.up + 1 + sum.down)),
            sums.map((sum) => (sum.pingSum + 700) / (sum.up + 1))
        );
    });
});
