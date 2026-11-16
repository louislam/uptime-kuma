const { after, before, describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { GenericContainer, Wait } = require("testcontainers");
const { browserUrlsFromStorage, browserUrlsToStorage } = require("../../src/monitor-url");
const { prepareMonitorUrl } = require("../../server/monitor-url");
const { convertBrowserUrls } = require("../../server/convert-browser-urls");
const Monitor = require("../../server/model/monitor");

for (const engine of [ "SQLite", "MariaDB" ]) {
    describe(`Browser URL CSV storage (${engine})`, {
        skip: engine === "MariaDB" && !!process.env.CI && (process.platform !== "linux" || process.arch !== "x64"),
    }, () => {
        let db;
        let container;
        const urls = [ "https://a.example/", "https://b.example/" ];
        const revision = "7f05bcd4-39ad-45f2-9d32-bc793826b324";

        before(async () => {
            let config;
            if (engine === "SQLite") {
                config = { client: "better-sqlite3", connection: { filename: ":memory:" }, useNullAsDefault: true };
            } else {
                container = await new GenericContainer("mariadb:12")
                    .withEnvironment({ MARIADB_ROOT_PASSWORD: "test", MARIADB_DATABASE: "kuma_test" })
                    .withExposedPorts(3306)
                    .withWaitStrategy(Wait.forLogMessage("ready for connections", 2))
                    .withStartupTimeout(120000)
                    .start();
                config = {
                    client: "mysql2",
                    connection: {
                        host: container.getHost(), port: container.getMappedPort(3306),
                        user: "root", password: "test", database: "kuma_test",
                    },
                };
            }
            db = require("knex")(config);
            await db.schema.createTable("monitor", (table) => {
                table.increments("id");
                table.string("type").defaultTo("real-browser");
                table.text("url");
                table.text("config", "longtext").notNullable().defaultTo("{}");
            });
            await db("monitor").insert({ id: 1, url: urls[0], config: "{}" });
            await db("monitor").insert({ id: 2, url: urls[0], config: JSON.stringify({ browserUrls: urls, browserUrlIndex: 1, browserUrlRevision: revision, unrelated: "keep" }) });
        });

        after(async () => {
            try {
                if (db) {
                    await db.destroy();
                }
            } finally {
                if (container) {
                    await container.stop();
                }
            }
        });

        test("existing schema supports legacy URLs and ordered targets with persistent rotation state", async () => {
            const legacy = Object.assign(Object.create(Monitor.prototype), await db("monitor").where({ id: 1 }).first());
            assert.deepEqual(browserUrlsFromStorage(legacy.url), [ urls[0] ]);
            assert.equal(legacy.getConfigValue("browserUrlIndex", 0), 0);
            assert.equal(await convertBrowserUrls(db), 1);
            assert.equal(await convertBrowserUrls(db), 0);
            const existing = Object.assign(Object.create(Monitor.prototype), await db("monitor").where({ id: 2 }).first());
            assert.deepEqual(browserUrlsFromStorage(existing.url), urls);
            assert.equal(existing.getConfigValue("browserUrlIndex"), 1);
            assert.equal(existing.getConfigValue("browserUrlRevision"), revision);
            assert.equal(existing.getConfigValue("unrelated"), "keep");
            assert.equal(existing.getConfigValue("browserUrls"), undefined);
            const info = await db("monitor").columnInfo();
            for (const column of [ "browser_urls", "browser_url_index", "browser_url_revision" ]) {
                assert.equal(column in info, false);
            }
        });

        test("stores and reloads 25 long URLs within TEXT capacity", async () => {
            const targets = Array.from({ length: 25 }, (_, index) => `https://tenant-${index}.example/${"a".repeat(1500)}`);
            const item = Object.assign(Object.create(Monitor.prototype), await db("monitor").where({ id: 2 }).first());
            item.url = prepareMonitorUrl(item, "real-browser", targets);
            assert.ok(Buffer.byteLength(item.url) < 65535);
            await db("monitor").where({ id: 2 }).update({ url: item.url, config: item.config });
            const reloaded = Object.assign(Object.create(Monitor.prototype), await db("monitor").where({ id: 2 }).first());
            assert.deepEqual(browserUrlsFromStorage(reloaded.url), targets);
            assert.equal(reloaded.getConfigValue("unrelated"), "keep");
        });

        test("invalid conversion rolls back every monitor and identifies the invalid row", async () => {
            await db("monitor").insert([
                { id: 3, type: "real-browser", url: urls[0], config: JSON.stringify({ browserUrls: urls, unrelated: "keep" }) },
                { id: 4, type: "real-browser", url: urls[0], config: JSON.stringify({ browserUrls: ["invalid"] }) },
                { id: 5, type: "http", url: urls[0], config: JSON.stringify({ browserUrls: "leave unchanged" }) },
            ]);
            const before = await db("monitor").orderBy("id");
            await assert.rejects(convertBrowserUrls(db), /Monitor 4/);
            assert.deepEqual(await db("monitor").orderBy("id"), before);
            await db("monitor").where({ id: 4 }).update({ config: JSON.stringify({ browserUrls: urls[0] }) });
            await assert.rejects(convertBrowserUrls(db), /Monitor 4.*array/);
            await db("monitor").where({ id: 4 }).update({ config: "{}" });
            assert.equal(await convertBrowserUrls(db), 1);
            const row = await db("monitor").where({ id: 3 }).first();
            assert.equal(row.url, browserUrlsToStorage(urls));
            assert.equal(JSON.parse(row.config).browserUrlIndex, 0);
            assert.equal(JSON.parse((await db("monitor").where({ id: 5 }).first()).config).browserUrls, "leave unchanged");
        });

    });
}
