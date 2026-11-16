const { describe, test, before, after, mock } = require("node:test");
const assert = require("node:assert/strict");
const { R } = require("redbean-node");
const Monitor = require("../../server/model/monitor");
const { RealBrowserMonitorType } = require("../../server/monitor-types/real-browser-monitor-type");

/**
 * Create a monitor using the production URL methods.
 * @returns {object} Monitor fixture
 */
function monitor() {
    return {
        id: 1,
        url: "https://a.example/",
        config: "{}",
        getConfig: Monitor.prototype.getConfig,
        setConfig: Monitor.prototype.setConfig,
        getConfigValue: Monitor.prototype.getConfigValue,
        setConfigValue: Monitor.prototype.setConfigValue,
        getBrowserUrls: Monitor.prototype.getBrowserUrls,
        setBrowserUrls: Monitor.prototype.setBrowserUrls,
    };
}

describe("Browser URL rotation", () => {
    let db;
    before(async () => {
        db = require("knex")({ client: "better-sqlite3", connection: { filename: ":memory:" }, useNullAsDefault: true });
        R.setup(db);
        await db.schema.createTable("monitor", (table) => {
            table.increments("id");
            table.text("url");
            table.text("config", "longtext").notNullable().defaultTo("{}");
        });
        await db("monitor").insert({ id: 1, url: "https://a.example/" });
    });
    after(async () => {
        assert.equal(await db.schema.hasColumn("monitor", "browser_urls"), false);
        await db.destroy();
    });

    test("legacy monitors keep their target and default cursor without changing stored config", async () => {
        const row = Object.assign(monitor(), await db("monitor").first());
        assert.equal(row.config, "{}");
        assert.equal(row.getConfigValue("browserUrlIndex", 0), 0);
        assert.deepEqual(Monitor.prototype.getBrowserUrls.call(row), [ row.url ]);
    });

    test("validates all targets and preserves the cursor on unchanged lists", () => {
        const item = monitor();
        for (const invalid of [ [], null, [ "file:///tmp/test" ], [ "https://a.example/", "invalid" ], [ 42 ] ]) {
            assert.throws(() => item.setBrowserUrls(invalid));
        }
        item.setBrowserUrls([ "https://a.example/", "https://b.example/" ]);
        item.setConfigValue("browserUrlIndex", 1);
        const revision = item.getConfigValue("browserUrlRevision");
        item.setBrowserUrls(item.getBrowserUrls());
        assert.equal(item.getConfigValue("browserUrlIndex"), 1);
        assert.equal(item.getConfigValue("browserUrlRevision"), revision);
        item.setBrowserUrls([ "https://b.example/", "https://a.example/" ]);
        assert.equal(item.getConfigValue("browserUrlIndex"), 0);
        assert.notEqual(item.getConfigValue("browserUrlRevision"), revision);
        assert.equal(item.url, "https://b.example/");
    });

    test("accepts 50 URLs and rejects 51 without changing saved state", () => {
        const item = monitor();
        const urls = Array.from({ length: 50 }, (_, index) => `https://tenant-${index}.example/`);
        item.setBrowserUrls(urls);
        assert.deepEqual(item.getBrowserUrls(), urls);
        item.setConfigValue("browserUrlIndex", 49);
        const before = { ...item };
        assert.throws(() => item.setBrowserUrls([ ...urls, "https://extra.example/" ]), /At most 50 browser URLs/);
        assert.deepEqual(item, before);
    });

    test("reads config objects returned by a JSON database driver", () => {
        const item = monitor();
        item.config = { browserUrls: [ "https://a.example/", "https://b.example/" ], unrelated: "keep" };
        assert.deepEqual(item.getBrowserUrls(), item.config.browserUrls);
        item.setBrowserUrls(item.getBrowserUrls());
        assert.deepEqual(item.getBrowserUrls(), [ "https://a.example/", "https://b.example/" ]);
    });

    test("rotates, survives reload, pins failures and resumes after recovery", async () => {
        const item = monitor();
        item.setBrowserUrls([ "https://a.example/", "https://b.example/" ]);
        await db("monitor").where({ id: 1 }).update({ config: item.config });
        const type = new RealBrowserMonitorType();
        const visited = [];
        let fail = false;
        type.checkUrl = async (monitor, heartbeat, server, url) => {
            visited.push(url);
            if (fail) {
                throw new Error("503");
            }
            heartbeat.msg = "200";
        };
        await type.check(item, {}, {});
        const reloaded = Object.assign(monitor(), await db("monitor").first());
        assert.equal(reloaded.getConfigValue("browserUrlIndex"), 1);
        fail = true;
        await assert.rejects(type.check(reloaded, {}, {}), /b.example.*503/);
        await assert.rejects(type.check(reloaded, {}, {}));
        assert.equal(JSON.parse((await db("monitor").first()).config).browserUrlIndex, 1);
        fail = false;
        await type.check(reloaded, {}, {});
        await type.check(reloaded, {}, {});
        assert.deepEqual(visited, [ item.url, "https://b.example/", "https://b.example/", "https://b.example/", item.url ]);
    });

    test("an in-flight check cannot overwrite a list edit", async () => {
        const item = Object.assign(monitor(), await db("monitor").first());
        const type = new RealBrowserMonitorType();
        type.checkUrl = async () => {
            const edited = Object.assign(monitor(), await db("monitor").first());
            edited.setBrowserUrls([ "https://new.example/", "https://b.example/" ]);
            await db("monitor").where({ id: 1 }).update({ config: edited.config });
        };
        await type.check(item, {}, {});
        assert.equal(JSON.parse((await db("monitor").first()).config).browserUrlIndex, 0);
    });

    test("an in-flight check preserves unrelated config edits", async () => {
        const item = Object.assign(monitor(), await db("monitor").first());
        const type = new RealBrowserMonitorType();
        type.checkUrl = async () => {
            const edited = Object.assign(monitor(), await db("monitor").first());
            edited.setConfigValue("systemServiceName", "changed");
            await db("monitor").where({ id: 1 }).update({ config: edited.config });
        };
        await type.check(item, {}, {});
        const reloaded = Object.assign(monitor(), await db("monitor").first());
        assert.equal(reloaded.getConfigValue("systemServiceName"), "changed");
        assert.equal(reloaded.getConfigValue("browserUrlIndex"), 0);
    });

    test("single targets work without cursor writes and credentials are hidden", async () => {
        const item = monitor();
        item.url = "https://user:secret@a.example/";
        const type = new RealBrowserMonitorType();
        type.checkUrl = async (monitor, heartbeat) => {
            heartbeat.msg = "200";
        };
        const heartbeat = {};
        await type.check(item, heartbeat, {});
        assert.equal(heartbeat.msg, "https://a.example/: 200");
        type.checkUrl = async () => {
            throw new Error(`Navigation failed: ${item.url}`);
        };
        await assert.rejects(type.check(item, {}, {}), (error) => {
            assert.ok(!error.message.includes("secret"));
            assert.ok(!error.message.includes("user"));
            return true;
        });
    });
    test("browser navigation keeps the latest screenshot when a later navigation fails", async () => {
        const { RemoteBrowser } = require("../../server/remote-browser");
        const { chromium } = require("playwright-core");
        const Database = require("../../server/database");
        const screenshotDir = Database.screenshotDir;
        Database.screenshotDir = "/tmp";
        const item = monitor();
        item.remote_browser = 1;
        item.interval = 60;
        let fail = false;
        let captures = 0;
        let closed = 0;
        const visited = [];
        const page = {
            goto: async (url) => {
                visited.push(url);
                if (fail) {
                    throw new Error("Navigation timed out");
                }
                return { status: () => 200, request: () => ({ timing: () => ({ responseEnd: 10 }) }) };
            },
            screenshot: async () => captures++,
        };
        const remote = mock.method(RemoteBrowser, "get", async () => ({ url: "ws://browser.example" }));
        const connect = mock.method(chromium, "connect", async () => ({
            newContext: async () => ({ newPage: async () => page, close: async () => closed++ }),
        }));
        try {
            const type = new RealBrowserMonitorType();
            const heartbeat = {};
            await type.check(item, heartbeat, { jwtSecret: "test-secret" });
            assert.equal(heartbeat.status, 1);
            assert.equal(heartbeat.ping, 10);
            fail = true;
            await assert.rejects(type.check(item, {}, { jwtSecret: "test-secret" }), /timed out/);
            assert.equal(captures, 1);
            assert.equal(closed, 2);
            assert.deepEqual(visited, [ item.url, item.url ]);
        } finally {
            Database.screenshotDir = screenshotDir;
            remote.mock.restore();
            connect.mock.restore();
        }
    });

});
