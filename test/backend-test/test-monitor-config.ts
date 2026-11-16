import { describe, test } from "node:test";
import assert from "node:assert";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Monitor = require("../../server/model/monitor");
const { monitorConfigSchema } = require("../../server/types");

/**
 * Create a mock monitor with a stored config
 * @param {object} config Stored config
 * @returns {object} Mock monitor object
 */
function createMonitor(config) {
    return Object.create(Monitor.prototype, {
        config: {
            value: JSON.stringify(config),
            writable: true,
            enumerable: true,
        },
    });
}

describe("monitorConfigSchema", () => {
    test("strips keys a client may not write", () => {
        assert.deepStrictEqual(monitorConfigSchema.parse({ systemServiceName: "nginx", injected: 1 }), {
            systemServiceName: "nginx",
        });
    });
});

describe("Monitor.getConfig()", () => {
    test("returns the whole config", () => {
        assert.deepStrictEqual(createMonitor({ a: 1 }).getConfig(), { a: 1 });
    });

    test("returns an empty object for invalid JSON", () => {
        const monitor = Object.create(Monitor.prototype, { config: { value: "{oops", writable: true } });

        assert.deepStrictEqual(monitor.getConfig(), {});
    });

    test("returns an empty object for a missing config", () => {
        assert.deepStrictEqual(Object.create(Monitor.prototype).getConfig(), {});
    });
});

describe("Monitor.getConfigValue()", () => {
    test("returns one key", () => {
        assert.strictEqual(createMonitor({ a: 1 }).getConfigValue("a"), 1);
    });

    test("returns the default for a missing key", () => {
        assert.strictEqual(createMonitor({}).getConfigValue("a", "fallback"), "fallback");
    });
});

describe("Monitor.setConfigValue()", () => {
    test("sets one key and keeps the others", () => {
        const monitor = createMonitor({ a: 1 });

        monitor.setConfigValue("b", 2);

        assert.deepStrictEqual(monitor.getConfig(), { a: 1, b: 2 });
    });
});

describe("Monitor.applyClientConfig()", () => {
    test("writes a known key one at a time", () => {
        const monitor = createMonitor({});

        monitor.applyClientConfig({ systemServiceName: "nginx" });

        assert.deepStrictEqual(monitor.getConfig(), { systemServiceName: "nginx" });
    });

    test("keeps stored keys the client did not send", () => {
        const monitor = createMonitor({ server_key: 1 });

        monitor.applyClientConfig({ systemServiceName: "nginx" });

        assert.deepStrictEqual(monitor.getConfig(), { server_key: 1, systemServiceName: "nginx" });
    });

    test("ignores keys the client is not allowed to write", () => {
        const monitor = createMonitor({ server_key: 1 });

        monitor.applyClientConfig({ server_key: 2, injected: "x" });

        assert.deepStrictEqual(monitor.getConfig(), { server_key: 1 });
    });

    test("ignores a payload without a config", () => {
        const monitor = createMonitor({ server_key: 1 });

        monitor.applyClientConfig(undefined);
        monitor.applyClientConfig(null);

        assert.deepStrictEqual(monitor.getConfig(), { server_key: 1 });
    });

    test("validates browser targets and keeps rotation state under server control", () => {
        const monitor = createMonitor({ unrelated: "keep" });
        monitor.type = "real-browser";
        monitor.url = "https://a.example/";
        monitor.applyClientConfig({
            browserUrls: [" https://a.example/ ", "https://b.example/"],
            browserUrlIndex: 49,
            browserUrlRevision: "client-revision",
        });
        assert.deepStrictEqual(monitor.getBrowserUrls(), ["https://a.example/", "https://b.example/"]);
        assert.strictEqual(monitor.getConfigValue("unrelated"), "keep");
        assert.strictEqual(monitor.getConfigValue("browserUrlIndex"), 0);
        assert.notStrictEqual(monitor.getConfigValue("browserUrlRevision"), "client-revision");
        monitor.setConfigValue("browserUrlIndex", 1);
        const revision = monitor.getConfigValue("browserUrlRevision");
        monitor.applyClientConfig({ browserUrls: monitor.getBrowserUrls() });
        assert.strictEqual(monitor.getConfigValue("browserUrlIndex"), 1);
        assert.strictEqual(monitor.getConfigValue("browserUrlRevision"), revision);
        monitor.applyClientConfig({ browserUrls: ["https://new.example/"] });
        assert.strictEqual(monitor.getConfigValue("browserUrlIndex"), 0);
        assert.notStrictEqual(monitor.getConfigValue("browserUrlRevision"), revision);
        assert.strictEqual(monitor.url, "https://new.example/");
    });

    test("rejects invalid browser config without changing stored targets", () => {
        const monitor = createMonitor({ browserUrls: ["https://a.example/"], browserUrlIndex: 0 });
        monitor.type = "real-browser";
        monitor.url = "https://a.example/";
        const original = monitor.config;
        for (const browserUrls of [[], [42], ["file:///tmp/test"], ["not-a-url"], Array(51).fill("https://a.example/")]) {
            assert.throws(() => monitor.applyClientConfig({ browserUrls }));
            assert.strictEqual(monitor.config, original);
        }
    });

    test("does not apply browser targets to another monitor type", () => {
        const monitor = createMonitor({ systemServiceName: "nginx" });
        monitor.type = "http";
        monitor.applyClientConfig({ browserUrls: ["https://example.com/"] });
        assert.deepStrictEqual(monitor.getConfig(), { systemServiceName: "nginx" });
    });

    test("rejects a service name that is not a string", () => {
        const monitor = createMonitor({});

        assert.throws(() => monitor.applyClientConfig({ systemServiceName: 42 }), /systemServiceName/);
        assert.deepStrictEqual(monitor.getConfig(), {});
    });
});
