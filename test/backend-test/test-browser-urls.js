const { describe, test, before, after, mock } = require("node:test");
const assert = require("node:assert/strict");
const { R } = require("redbean-node");
const { browserUrlsFromStorage } = require("../../src/monitor-url");
const { prepareMonitorUrl } = require("../../server/monitor-url");
const Monitor = require("../../server/model/monitor");
const { RealBrowserMonitorType } = require("../../server/monitor-types/real-browser-monitor-type");

/**
 * Create a monitor using the production URL methods.
 * @returns {object} Monitor fixture
 */
function monitor() {
    return {
        type: "real-browser",
        id: 1,
        url: "https://a.example/",
        config: "{}",
        getConfig: Monitor.prototype.getConfig,
        setConfig: Monitor.prototype.setConfig,
        getConfigValue: Monitor.prototype.getConfigValue,
        setConfigValue: Monitor.prototype.setConfigValue,
        getTargets() {
            return browserUrlsFromStorage(this.url);
        },
        setTargets(urls) {
            this.url = prepareMonitorUrl(this, this.type, urls);
        },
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
        assert.deepEqual(row.getTargets(), [ row.url ]);
    });

    test("validates all targets and preserves the cursor on unchanged lists", () => {
        const item = monitor();
        for (const invalid of [ [], null, [ "file:///tmp/test" ], [ "https://a.example/", "invalid" ], [ 42 ] ]) {
            assert.throws(() => item.setTargets(invalid));
        }
        item.setTargets([ "https://a.example/", "https://b.example/" ]);
        item.setConfigValue("browserUrlIndex", 1);
        const revision = item.getConfigValue("browserUrlRevision");
        item.setTargets(item.getTargets());
        assert.equal(item.getConfigValue("browserUrlIndex"), 1);
        assert.equal(item.getConfigValue("browserUrlRevision"), revision);
        item.setTargets([ "https://b.example/", "https://a.example/" ]);
        assert.equal(item.getConfigValue("browserUrlIndex"), 0);
        assert.notEqual(item.getConfigValue("browserUrlRevision"), revision);
        assert.equal(item.getTargets()[0], "https://b.example/");
    });

    test("accepts 25 URLs and rejects 26 without changing saved state", () => {
        const item = monitor();
        const urls = Array.from({ length: 25 }, (_, index) => `https://tenant-${index}.example/`);
        item.setTargets(urls);
        assert.deepEqual(item.getTargets(), urls);
        item.setConfigValue("browserUrlIndex", 24);
        const before = { ...item };
        assert.throws(() => item.setTargets([ ...urls, "https://extra.example/" ]), /Expected 1 to 25 browser URLs/);
        assert.deepEqual(item, before);
    });

    test("reads config objects returned by a JSON database driver", () => {
        const item = monitor();
        item.config = { unrelated: "keep" };
        item.setTargets([ "https://a.example/", "https://b.example/" ]);
        item.setTargets(item.getTargets());
        assert.deepEqual(item.getTargets(), [ "https://a.example/", "https://b.example/" ]);
    });

    test("rotates, survives reload, pins failures and resumes after recovery", async () => {
        const item = monitor();
        item.setTargets([ "https://a.example/", "https://b.example/" ]);
        await db("monitor").where({ id: 1 }).update({ config: item.config, url: item.url });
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
        assert.deepEqual(visited, [ item.getTargets()[0], "https://b.example/", "https://b.example/", "https://b.example/", item.getTargets()[0] ]);
    });

    test("an in-flight check cannot overwrite a list edit", async () => {
        const item = Object.assign(monitor(), await db("monitor").first());
        const type = new RealBrowserMonitorType();
        type.checkUrl = async () => {
            const edited = Object.assign(monitor(), await db("monitor").first());
            edited.setTargets([ "https://new.example/", "https://b.example/" ]);
            await db("monitor").where({ id: 1 }).update({ config: edited.config, url: edited.url });
        };
        await type.check(item, {}, {});
        assert.equal(JSON.parse((await db("monitor").first()).config).browserUrlIndex, 0);
    });

    test("restoring the same list still invalidates an older beat", async () => {
        const item = Object.assign(monitor(), await db("monitor").first());
        const original = item.getTargets();
        const type = new RealBrowserMonitorType();
        type.checkUrl = async () => {
            const edited = Object.assign(monitor(), await db("monitor").first());
            edited.setTargets([ "https://temporary.example/" ]);
            edited.setTargets(original);
            await db("monitor").where({ id: 1 }).update({ url: edited.url, config: edited.config });
        };
        await type.check(item, {}, {});
        const row = await db("monitor").first();
        assert.equal(JSON.parse(row.config).browserUrlIndex, 0);
        assert.notEqual(JSON.parse(row.config).browserUrlRevision, item.getConfigValue("browserUrlRevision"));
    });

    test("clones keep URLs and receive independent rotation state", () => {
        const source = monitor();
        source.setTargets([ "https://a.example/", "https://b.example/" ]);
        source.setConfigValue("browserUrlIndex", 1);
        const clone = monitor();
        clone.url = prepareMonitorUrl(clone, "real-browser", source.getTargets(), true);
        assert.equal(clone.url, source.url);
        assert.equal(clone.getConfigValue("browserUrlIndex"), 0);
        assert.notEqual(clone.getConfigValue("browserUrlRevision"), source.getConfigValue("browserUrlRevision"));
    });

    test("an in-flight check preserves unrelated config edits", async () => {
        const item = Object.assign(monitor(), await db("monitor").first());
        const type = new RealBrowserMonitorType();
        type.checkUrl = async () => {
            const edited = Object.assign(monitor(), await db("monitor").first());
            edited.setConfigValue("systemServiceName", "changed");
            await db("monitor").where({ id: 1 }).update({ config: edited.config, url: edited.url });
        };
        await type.check(item, {}, {});
        const reloaded = Object.assign(monitor(), await db("monitor").first());
        assert.equal(reloaded.getConfigValue("systemServiceName"), "changed");
        assert.equal(reloaded.getConfigValue("browserUrlIndex"), 0);
    });

    test("single targets work without cursor writes", async () => {
        const item = monitor();
        const type = new RealBrowserMonitorType();
        type.checkUrl = async (monitor, heartbeat) => {
            heartbeat.msg = "200";
        };
        const heartbeat = {};
        await type.check(item, heartbeat, {});
        assert.equal(heartbeat.msg, "https://a.example/: 200");
    });
    test("single target failures identify the destination and preserve config", async () => {
        const item = monitor();
        const originalConfig = item.config;
        const type = new RealBrowserMonitorType();
        type.checkUrl = async () => {
            throw new Error("Navigation timed out");
        };
        await assert.rejects(type.check(item, {}, {}), { message: "https://a.example/: Navigation timed out" });
        assert.equal(item.config, originalConfig);
        assert.equal(item.url, "https://a.example/");
    });

    test("browser navigation keeps the latest screenshot when a later navigation fails", async () => {
        const { RemoteBrowser } = require("../../server/remote-browser");
        const { chromium } = require("playwright-core");
        const Database = require("../../server/database");
        const screenshotDir = Database.screenshotDir;
        Database.screenshotDir = "/tmp";
        const item = monitor();
        item.setTargets([ "https://a.example/", "https://b.example/" ]);
        await db("monitor").where({ id: 1 }).update({ url: item.url, config: item.config });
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
            await type.check(item, {}, { jwtSecret: "test-secret" });
            fail = true;
            await assert.rejects(type.check(item, {}, { jwtSecret: "test-secret" }), /timed out/);
            assert.equal(captures, 2);
            assert.equal(closed, 3);
            assert.deepEqual(visited, [ "https://a.example/", "https://b.example/", "https://a.example/" ]);
        } finally {
            Database.screenshotDir = screenshotDir;
            remote.mock.restore();
            connect.mock.restore();
        }
    });

});
