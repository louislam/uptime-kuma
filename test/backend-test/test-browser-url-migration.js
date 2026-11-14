const { after, before, describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { GenericContainer, Wait } = require("testcontainers");
const Monitor = require("../../server/model/monitor");
const originalMigration = require("../../db/knex_migrations/2026-11-13-0000-browser-urls");
const jsonMigration = require("../../db/knex_migrations/2026-11-14-0000-browser-urls-json");

for (const engine of [ "SQLite", "MariaDB" ]) {
    describe(`Browser URL JSON migration (${engine})`, {
        skip: engine === "MariaDB" && !!process.env.CI && (process.platform !== "linux" || process.arch !== "x64"),
    }, () => {
        let db;
        let container;
        const urls = [ "https://a.example/", "https://b.example/" ];
        const revision = "7f05bcd4-39ad-45f2-9d32-bc793826b324";

        before(async () => {
            let config;
            if (engine === "SQLite") {
                const Dialect = require("knex/lib/dialects/sqlite3/index.js");
                Dialect.prototype._driver = () => require("@louislam/sqlite3");
                config = { client: Dialect, connection: { filename: ":memory:" }, useNullAsDefault: true };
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
                table.text("url");
            });
            await originalMigration.up(db);
            await db("monitor").insert({ id: 1, url: urls[0] });
            await db("monitor").insert({ id: 2, url: urls[0], browser_urls: JSON.stringify(urls), browser_url_index: 1, browser_url_revision: revision });
            await jsonMigration.up(db);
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

        test("upgrade preserves legacy URLs, array order, cursor and revision", async () => {
            const legacy = await db("monitor").where({ id: 1 }).first();
            assert.deepEqual(Monitor.prototype.getBrowserUrls.call(legacy), [ urls[0] ]);
            assert.equal(legacy.browser_urls, null);
            assert.equal(legacy.browser_url_index, 0);
            const existing = await db("monitor").where({ id: 2 }).first();
            assert.deepEqual(Monitor.prototype.getBrowserUrls.call(existing), urls);
            assert.equal(existing.browser_url_index, 1);
            assert.equal(existing.browser_url_revision, revision);
            const info = await db("monitor").columnInfo();
            assert.equal(info.browser_urls.type, engine === "SQLite" ? "json" : "longtext");
        });

        test("stores and reloads 50 URLs with JSON larger than 65535 bytes", async () => {
            const targets = Array.from({ length: 50 }, (_, index) => `https://tenant-${index}.example/${"a".repeat(1500)}`);
            const item = Object.assign(Object.create(Monitor.prototype), { url: urls[0] });
            item.setBrowserUrls(targets);
            assert.ok(Buffer.byteLength(item.browser_urls) > 65535);
            await db("monitor").where({ id: 2 }).update({ browser_urls: item.browser_urls });
            const reloaded = await db("monitor").where({ id: 2 }).first();
            assert.deepEqual(Monitor.prototype.getBrowserUrls.call(reloaded), targets);
        });

        test("rollback and reapply preserve existing monitor data", async () => {
            await db("monitor").where({ id: 2 }).update({ browser_urls: JSON.stringify(urls) });
            await jsonMigration.down(db);
            const info = await db("monitor").columnInfo();
            assert.equal(info.browser_urls.type, "text");
            await jsonMigration.up(db);
            const existing = await db("monitor").where({ id: 2 }).first();
            assert.deepEqual(Monitor.prototype.getBrowserUrls.call(existing), urls);
            assert.equal(existing.browser_url_index, 1);
            assert.equal(existing.browser_url_revision, revision);
        });
    });
}
