import { afterEach, describe, test } from "node:test";
import assert from "node:assert";
import { createRequire } from "node:module";
import http from "node:http";
import https from "node:https";

const require = createRequire(import.meta.url);
const Monitor = require("../../server/model/monitor");
const { R } = require("redbean-node");
const { UptimeCalculator } = require("../../server/uptime-calculator");
const { Prometheus } = require("../../server/prometheus");
import { socketRoom } from "../../server/heartbeat-emit";

const { TEST_CERT, TEST_KEY } = require("../tls-test-cert");

const originals = {
    findOne: R.findOne,
    dispense: R.dispense,
    store: R.store,
    isoDateTimeMillis: R.isoDateTimeMillis,
    getUptimeCalculator: UptimeCalculator.getUptimeCalculator,
    sendNotification: Monitor.sendNotification,
    sendStats: Monitor.sendStats,
    isUnderMaintenance: Monitor.isUnderMaintenance,
    load: R.load,
    prometheusUpdate: Prometheus.prototype.update,
    prometheusRemove: Prometheus.prototype.remove,
    handleTlsInfo: Monitor.prototype.handleTlsInfo,
};

afterEach(() => {
    R.findOne = originals.findOne;
    R.dispense = originals.dispense;
    R.store = originals.store;
    R.isoDateTimeMillis = originals.isoDateTimeMillis;
    UptimeCalculator.getUptimeCalculator = originals.getUptimeCalculator;
    Monitor.sendNotification = originals.sendNotification;
    Monitor.sendStats = originals.sendStats;
    Monitor.isUnderMaintenance = originals.isUnderMaintenance;
    R.load = originals.load;
    Prometheus.prototype.update = originals.prometheusUpdate;
    Prometheus.prototype.remove = originals.prometheusRemove;
    Monitor.prototype.handleTlsInfo = originals.handleTlsInfo;
});

/**
 * Start an HTTP server that answers every request with 200 OK
 * @returns {Promise<{url: string, close: Function}>} Server URL and closer
 */
async function localServer() {
    const server = http.createServer((req, res) => {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("OK");
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    return {
        url: `http://127.0.0.1:${port}/`,
        close: () => new Promise((resolve) => server.close(resolve)),
    };
}

/**
 * Monitor instance with every field a beat reads
 * @param {string} url Monitor URL
 * @returns {object} Monitor
 */
function fakeMonitor(url) {
    return Object.assign(Object.create(Monitor.prototype), {
        id: 9002,
        name: "Beat Monitor",
        type: "http",
        url,
        interval: 60,
        retryInterval: 60,
        resendInterval: 0,
        maxretries: 0,
        maxredirects: 10,
        timeout: 5,
        user_id: "user1",
        active: 1,
        ignore_tls: 0,
        upside_down: 0,
        save_response: 0,
        save_error_response: 0,
        expiry_notification: 0,
        domain_expiry_notification: 0,
        accepted_statuscodes_json: '["200-299"]',
        headers: null,
        body: null,
        method: "get",
        auth_method: null,
        proxy_id: null,
        ipFamily: null,
        cacheBust: false,
        getTags: async () => [],
    });
}

/**
 * Start an HTTPS server with the self-signed test certificate
 * @returns {Promise<{url: string, close: Function}>} Server URL and closer
 */
async function localTlsServer() {
    const server = https.createServer({ key: TEST_KEY, cert: TEST_CERT }, (req, res) => {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("OK");
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    return {
        url: `https://127.0.0.1:${port}/`,
        close: () => new Promise((resolve) => server.close(resolve)),
    };
}

/**
 * IO with one client in the dashboard room
 * @returns {object} IO with captured events
 */
function fakeIo() {
    const events = [];
    return {
        events,
        sockets: { adapter: { rooms: new Map([[socketRoom, new Set(["socket"])]]) } },
        to(room) {
            return {
                emit(event, ...args) {
                    events.push({ room, event, args });
                },
            };
        },
    };
}

describe("Monitor beat over HTTP", () => {
    test("collects the certificate info from the TLS keylog event", async () => {
        const server = await localTlsServer();
        const monitor = fakeMonitor(server.url);
        monitor.ignoreTls = 1;
        const io = fakeIo();

        R.findOne = async () => null;
        R.dispense = () => ({
            monitor_id: monitor.id,
            toJSON() {
                return { monitor_id: this.monitor_id, status: this.status };
            },
        });
        R.store = async () => {};
        R.isoDateTimeMillis = () => "2024-01-01 00:00:00";
        UptimeCalculator.getUptimeCalculator = async () => ({
            update: async () => ({ unix: () => 1704067200 }),
        });
        Monitor.sendNotification = async () => {};
        Monitor.isUnderMaintenance = async () => false;
        Monitor.sendStats = async () => {};
        Prometheus.prototype.remove = () => {};

        let beatDone;
        const beatFinished = new Promise((resolve) => {
            beatDone = resolve;
        });
        Prometheus.prototype.update = () => {
            beatDone();
        };

        const tlsInfos = [];
        Monitor.prototype.handleTlsInfo = async function (tlsInfo) {
            tlsInfos.push(tlsInfo);
        };

        try {
            await monitor.start(io);
            await Promise.race([
                beatFinished,
                new Promise((_, reject) => setTimeout(() => reject(new Error("beat timeout")), 5000)),
            ]);
            await new Promise((resolve) => setImmediate(resolve));

            assert.strictEqual(tlsInfos.length, 1, "certificate info handled once");
            assert.ok(tlsInfos[0].certInfo, "certificate parsed");
            assert.strictEqual(typeof tlsInfos[0].hostnameMatchMonitorUrl, "boolean");
        } finally {
            monitor.stop();
            await server.close();
        }
    });

    test("checks, emits the heartbeat and updates prometheus", async () => {
        const server = await localServer();
        const monitor = fakeMonitor(server.url);
        const io = fakeIo();

        R.findOne = async () => null;
        R.dispense = () => ({
            monitor_id: monitor.id,
            toJSON() {
                return { monitor_id: this.monitor_id, status: this.status, msg: this.msg };
            },
        });
        R.store = async () => {};
        R.isoDateTimeMillis = () => "2024-01-01 00:00:00";
        UptimeCalculator.getUptimeCalculator = async () => ({
            update: async () => ({ unix: () => 1704067200 }),
        });
        Monitor.sendNotification = async () => {};
        Monitor.isUnderMaintenance = async () => false;
        const prometheusUpdates = [];
        let beatDone;
        const beatFinished = new Promise((resolve) => {
            beatDone = resolve;
        });
        Prometheus.prototype.update = (...args) => {
            prometheusUpdates.push(args);
            beatDone();
        };
        Prometheus.prototype.remove = () => {};

        Monitor.sendStats = async () => {};

        try {
            await monitor.start(io);
            // Prometheus is updated after the heartbeat was emitted and stored
            await Promise.race([
                beatFinished,
                new Promise((_, reject) => setTimeout(() => reject(new Error("beat timeout")), 5000)),
            ]);
            await new Promise((resolve) => setImmediate(resolve));

            const heartbeat = io.events.find((event) => event.event === "heartbeat");
            assert.ok(heartbeat, "heartbeat emitted");
            assert.strictEqual(heartbeat.args[0].status, 1);
            assert.strictEqual(prometheusUpdates.length, 1, "prometheus updated once");
            assert.strictEqual(prometheusUpdates[0][0].status, heartbeat.args[0].status);
        } finally {
            monitor.stop();
            await server.close();
        }
    });

    test("uses the proxy agents of an active proxy", async () => {
        const server = await localServer();
        const monitor = fakeMonitor(server.url);
        monitor.proxy_id = 42;
        const io = fakeIo();

        R.findOne = async () => null;
        R.dispense = () => ({
            monitor_id: monitor.id,
            toJSON() {
                return { monitor_id: this.monitor_id, status: this.status };
            },
        });
        R.store = async () => {};
        R.isoDateTimeMillis = () => "2024-01-01 00:00:00";
        R.load = async () => ({ id: 42, active: 1, protocol: "http", host: "127.0.0.1", port: 1, auth: false });
        UptimeCalculator.getUptimeCalculator = async () => ({
            update: async () => ({ unix: () => 1704067200 }),
        });
        Monitor.sendNotification = async () => {};
        Monitor.isUnderMaintenance = async () => false;
        Monitor.sendStats = async () => {};
        Prometheus.prototype.remove = () => {};

        let beatDone;
        const beatFinished = new Promise((resolve) => {
            beatDone = resolve;
        });
        Prometheus.prototype.update = () => {
            beatDone();
        };

        try {
            await monitor.start(io);
            await Promise.race([
                beatFinished,
                new Promise((_, reject) => setTimeout(() => reject(new Error("beat timeout")), 5000)),
            ]);
            await new Promise((resolve) => setImmediate(resolve));

            const heartbeat = io.events.find((event) => event.event === "heartbeat");
            assert.ok(heartbeat, "heartbeat emitted");
            // The proxy port is closed, so the check reports DOWN through the proxy
            assert.strictEqual(heartbeat.args[0].status, 0);
        } finally {
            monitor.stop();
            await server.close();
        }
    });

    test("does not replay cookies from one check to the next", async () => {
        // Cookies that reached "/protected", one entry per check
        const received = [];

        // Mimics mod_auth_openidc: "/" sets a new uniquely named state cookie and redirects
        let state = 0;
        const server = https.createServer({ key: TEST_KEY, cert: TEST_CERT }, (req, res) => {
            if (req.url === "/") {
                state++;
                res.writeHead(302, {
                    Location: "/protected",
                    "Set-Cookie": `oidc_state_${state}=${state}; Path=/; Max-Age=300`,
                });
                res.end();
                return;
            }

            received.push(req.headers.cookie ?? "");
            res.writeHead(200, { "Content-Type": "text/plain" });
            res.end("OK");
        });
        await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
        const { port } = server.address();

        const monitor = fakeMonitor(`https://127.0.0.1:${port}/`);
        monitor.interval = 1;
        monitor.ignoreTls = 1;
        const io = fakeIo();

        R.findOne = async () => null;
        R.dispense = () => ({
            monitor_id: monitor.id,
            toJSON() {
                return { monitor_id: this.monitor_id, status: this.status };
            },
        });
        R.store = async () => {};
        R.isoDateTimeMillis = () => "2024-01-01 00:00:00";
        UptimeCalculator.getUptimeCalculator = async () => ({
            update: async () => ({ unix: () => 1704067200 }),
        });
        Monitor.sendNotification = async () => {};
        Monitor.isUnderMaintenance = async () => false;
        Monitor.sendStats = async () => {};
        Prometheus.prototype.remove = () => {};

        let checks = 0;
        let bothDone;
        const twoChecks = new Promise((resolve) => {
            bothDone = resolve;
        });
        // The cert info also updates prometheus, without a heartbeat, so count only checks
        Prometheus.prototype.update = (bean) => {
            if (bean && ++checks === 2) {
                bothDone();
            }
        };

        try {
            await monitor.start(io);
            await Promise.race([
                twoChecks,
                new Promise((_, reject) => setTimeout(() => reject(new Error("beat timeout")), 15000)),
            ]);
            await new Promise((resolve) => setImmediate(resolve));

            assert.match(received[0], /oidc_state_1=1/, "the redirect of a check must replay its own cookie");
            assert.doesNotMatch(received[1], /oidc_state_1=1/, "a cookie from the previous check must not be replayed");
            assert.match(received[1], /oidc_state_2=2/);
        } finally {
            monitor.stop();
            await server.close();
        }
    });
});
