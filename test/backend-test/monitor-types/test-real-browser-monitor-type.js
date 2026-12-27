/**
 * Regression tests for the remote-browser connection lifecycle in
 * `server/monitor-types/real-browser-monitor-type.js`.
 *
 * Issue: louislam/uptime-kuma#8400 -- every completed check using a remote
 * Playwright browser leaked one TCP/WS connection to the browser server
 * because the connected Browser was never closed.
 *
 * The tests stub `playwright-core` and a handful of heavy server modules
 * (database, settings, config) via `require.cache` so they run without
 * network, a real Chromium, a real database, or the better-auth stack.
 *
 * Run with:
 *   node --import tsx --test test/backend-test/monitor-types/test-real-browser-monitor-type.js
 */

const { describe, test, before, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const fs = require("node:fs");
const path = require("node:path");

const REAL_BROWSER_MODULE_PATH = require.resolve(
    "../../../server/monitor-types/real-browser-monitor-type",
);

/**
 * @param {string} file Absolute path to anchor the require function.
 * @returns {Module.Require} a require function rooted at the given file.
 */
function makeModuleRequire(file) {
    return Module.createRequire(file);
}

const req = makeModuleRequire(REAL_BROWSER_MODULE_PATH);
const REMOTE_BROWSER_MODULE_PATH = req.resolve("../remote-browser");
const MONITOR_TYPE_MODULE_PATH = req.resolve("./monitor-type");
const SRC_UTIL_MODULE_PATH = req.resolve("../../src/util");
const SETTINGS_MODULE_PATH = req.resolve("../settings");
const DATABASE_MODULE_PATH = req.resolve("../database");
const CONFIG_MODULE_PATH = req.resolve("../config");
const SERVER_UTIL_MODULE_PATH = req.resolve("../util");
const PLAYWRIGHT_KEY = require.resolve("playwright-core");

// `UP` is `1` per src/util.ts (`export const UP = 1;`). Hard-coding avoids
// requiring the .ts module here.
const UP = 1;

/**
 * Install stub modules so requiring the monitor-type file does not pull in
 * the real database, settings, config, etc.
 * @returns {void}
 */
function installStubs() {
    const stubs = {
        [PLAYWRIGHT_KEY]: {
            chromium: {
                connect: async () => makeFakeBrowser(),
            },
        },
        [REMOTE_BROWSER_MODULE_PATH]: {
            RemoteBrowser: {
                get: async (id) => ({ id, name: "fake", url: "ws://fake/" + id }),
            },
        },
        [MONITOR_TYPE_MODULE_PATH]: {
            MonitorType: class MonitorType {
                /**
                 *
                 */
                constructor() {
                    this.name = "stub";
                }
            },
        },
        [SRC_UTIL_MODULE_PATH]: {
            UP,
            DOWN: 0,
            PENDING: 2,
            MAINTENANCE: 3,
            log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
        },
        [SETTINGS_MODULE_PATH]: {
            Settings: {
                get: async () => undefined,
                set: async () => {},
            },
        },
        [DATABASE_MODULE_PATH]: {
            screenshotDir: "/tmp/uptime-kuma-test-screenshots",
        },
        [CONFIG_MODULE_PATH]: {
            args: {},
        },
        [SERVER_UTIL_MODULE_PATH]: {
            commandExists: async () => false,
        },
    };

    for (const [key, exports] of Object.entries(stubs)) {
        // eslint-disable-next-line no-undef
        require.cache[key] = {
            id: key,
            filename: key,
            loaded: true,
            exports,
        };
    }

    // eslint-disable-next-line no-undef
    delete require.cache[REAL_BROWSER_MODULE_PATH];
}

/**
 * Remove all stubs and the monitor-type module from `require.cache` so the
 * next test gets a fresh module instance.
 * @returns {void}
 */
function clearStubs() {
    const keys = [
        REAL_BROWSER_MODULE_PATH,
        PLAYWRIGHT_KEY,
        REMOTE_BROWSER_MODULE_PATH,
        MONITOR_TYPE_MODULE_PATH,
        SRC_UTIL_MODULE_PATH,
        SETTINGS_MODULE_PATH,
        DATABASE_MODULE_PATH,
        CONFIG_MODULE_PATH,
        SERVER_UTIL_MODULE_PATH,
    ];
    for (const key of keys) {
        // eslint-disable-next-line no-undef
        delete require.cache[key];
    }
}

/**
 * Build a fresh fake context whose `newPage()` returns a page with
 * `goto()` / `waitForTimeout()` / `screenshot()` matching the
 * real-browser monitor's expectations.
 * @param {object} overrides Optional overrides for the page behaviour.
 * @param {boolean} overrides.gotoThrows When true, `goto()` throws.
 * @param {string} overrides.gotoError Error message when `gotoThrows`.
 * @param {boolean} overrides.contextCloseThrows When true, `close()` throws.
 * @param {string} overrides.contextCloseError Error message when `contextCloseThrows`.
 * @returns {object} fake context.
 */
function makeFakeContext(overrides = {}) {
    return {
        closeCount: 0,
        async newPage() {
            return {
                async goto() {
                    if (overrides.gotoThrows) {
                        throw new Error(overrides.gotoError || "navigation failed");
                    }
                    return {
                        status: () => 200,
                        request: () => ({ timing: () => 42 }),
                    };
                },
                async waitForTimeout() {},
                async screenshot() {},
            };
        },
        async close() {
            if (overrides.contextCloseThrows) {
                throw new Error(overrides.contextCloseError || "context close failed");
            }
            this.closeCount++;
        },
    };
}

/**
 * Build a fresh fake Browser wrapping a fresh fake context. Each
 * `newContext()` call returns the same instance.
 * @param {object} overrides Forwarded to makeFakeContext.
 * @returns {object} fake browser.
 */
function makeFakeBrowser(overrides = {}) {
    return {
        closeCount: 0,
        context: makeFakeContext(overrides),
        async newContext() {
            return this.context;
        },
        async close() {
            this.closeCount++;
        },
    };
}

/**
 * Load the monitor-type module from its known absolute path. The call site
 * must have run `installStubs()` first.
 * @returns {object} The real-browser-monitor-type module exports.
 */
function loadModule() {
    // eslint-disable-next-line global-require
    return require(REAL_BROWSER_MODULE_PATH);
}

describe("RealBrowserMonitorType (issue #8400)", () => {
    /** @type {any} */
    let RealBrowserMonitorType;

    before(() => {
        installStubs();
        ({ RealBrowserMonitorType } = loadModule());
    });

    beforeEach(() => {
        clearStubs();
        installStubs();
        ({ RealBrowserMonitorType } = loadModule());
    });

    /**
     * Successful remote check: both context and Browser must close.
     * @returns {Promise<void>}
     */
    test("remote-browser check closes both the context and the Browser connection", async () => {
        /** @type {any} */
        let captured = null;
        // eslint-disable-next-line no-undef
        require.cache[PLAYWRIGHT_KEY].exports.chromium.connect = async () => {
            captured = makeFakeBrowser();
            return captured;
        };

        const monitor = {
            id: 1,
            url: "https://example.com",
            interval: 60,
            screenshot_delay: 0,
            remote_browser: 7,
        };
        const heartbeat = {};
        await new RealBrowserMonitorType().check(monitor, heartbeat, { fake: "server" });

        assert.ok(captured, "chromium.connect should be invoked");
        assert.strictEqual(heartbeat.status, UP, "heartbeat should be UP on HTTP 200");
        assert.strictEqual(captured.context.closeCount, 1, "context must be closed once");
        assert.strictEqual(
            captured.closeCount,
            1,
            "remote Browser must be closed once (regression for #8400)",
        );
    });

    /**
     * Failed navigation: Browser close must still run.
     * @returns {Promise<void>}
     */
    test("remote-browser check still closes Browser when page.goto throws", async () => {
        /** @type {any} */
        let captured = null;
        // eslint-disable-next-line no-undef
        require.cache[PLAYWRIGHT_KEY].exports.chromium.connect = async () => {
            captured = makeFakeBrowser({ gotoThrows: true, gotoError: "boom" });
            return captured;
        };

        const monitor = {
            id: 2,
            url: "https://example.com",
            interval: 60,
            screenshot_delay: 0,
            remote_browser: 11,
        };

        await assert.rejects(
            () => new RealBrowserMonitorType().check(monitor, {}, {}),
            /boom/,
        );
        assert.ok(captured, "chromium.connect should be invoked");
        assert.strictEqual(captured.context.closeCount, 1, "context must close on goto failure");
        assert.strictEqual(captured.closeCount, 1, "Browser must close on goto failure");
    });

    /**
     * Local path: chromium.connect must never be called.
     * @returns {Promise<void>}
     */
    test("local-browser path never invokes chromium.connect", async () => {
        let connectCalls = 0;
        // eslint-disable-next-line no-undef
        require.cache[PLAYWRIGHT_KEY].exports.chromium.connect = async () => {
            connectCalls++;
            return null;
        };

        // remote_browser null picks getBrowser() instead of getRemoteBrowser().
        // getBrowser() will fail because Settings.get returns undefined and
        // prepareChromeExecutable will throw. We only care that connect was
        // never invoked.
        const monitor = {
            id: 3,
            url: "https://example.com",
            interval: 60,
            screenshot_delay: 0,
            remote_browser: null,
        };
        await assert.rejects(() =>
            new RealBrowserMonitorType().check(monitor, {}, {}),
        );
        assert.strictEqual(connectCalls, 0, "chromium.connect must not run on the local path");
    });

    /**
     * When context.close throws, Browser close must still run.
     * @returns {Promise<void>}
     */
    test("remote-browser check still closes Browser when context.close throws", async () => {
        /** @type {any} */
        let captured = null;
        // eslint-disable-next-line no-undef
        require.cache[PLAYWRIGHT_KEY].exports.chromium.connect = async () => {
            captured = makeFakeBrowser({ contextCloseThrows: true });
            return captured;
        };

        const monitor = {
            id: 4,
            url: "https://example.com",
            interval: 60,
            screenshot_delay: 0,
            remote_browser: 13,
        };

        await assert.rejects(
            () => new RealBrowserMonitorType().check(monitor, {}, {}),
            /context close failed/,
        );
        assert.strictEqual(captured.closeCount, 1, "Browser must close even when context.close throws");
    });
});

describe("RealBrowserMonitorType cache hygiene", () => {
    /**
     * Static source check: ensures the second part of the fix is in place.
     * If the file is later changed to reassign `browser = ...` at module
     * scope inside getRemoteBrowser, this test will fail.
     * @returns {void}
     */
    test("getRemoteBrowser does not mutate the module-level browser cache", () => {
        const src = fs.readFileSync(REAL_BROWSER_MODULE_PATH, "utf8");
        const fnMatch = src.match(/async function getRemoteBrowser\([\s\S]*?\n\}/);
        assert.ok(fnMatch, "getRemoteBrowser should be present");
        assert.ok(
            !/^\s*browser\s*=\s*await\s+chromium\.connect/m.test(fnMatch[0]),
            "getRemoteBrowser must not assign to the module-level browser cache",
        );
    });
});

// Touch path to keep it imported.
void path;
