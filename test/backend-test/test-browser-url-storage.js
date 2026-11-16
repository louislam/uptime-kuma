const { after, before, describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { GenericContainer, Wait } = require("testcontainers");
const Monitor = require("../../server/model/monitor");

for (const engine of [ "SQLite", "MariaDB" ]) {
    describe(`Browser URL config storage (${engine})`, {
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
            assert.deepEqual(legacy.getBrowserUrls(), [ urls[0] ]);
            assert.equal(legacy.getConfigValue("browserUrlIndex", 0), 0);
            const existing = Object.assign(Object.create(Monitor.prototype), await db("monitor").where({ id: 2 }).first());
            assert.deepEqual(existing.getBrowserUrls(), urls);
            assert.equal(existing.getConfigValue("browserUrlIndex"), 1);
            assert.equal(existing.getConfigValue("browserUrlRevision"), revision);
            assert.equal(existing.getConfigValue("unrelated"), "keep");
            const info = await db("monitor").columnInfo();
            for (const column of [ "browser_urls", "browser_url_index", "browser_url_revision" ]) {
                assert.equal(column in info, false);
            }
        });

        test("stores and reloads 50 URLs with config larger than 65535 bytes", async () => {
            const targets = Array.from({ length: 50 }, (_, index) => `https://tenant-${index}.example/${"a".repeat(1500)}`);
            const item = Object.assign(Object.create(Monitor.prototype), await db("monitor").where({ id: 2 }).first());
            item.setBrowserUrls(targets);
            assert.ok(Buffer.byteLength(item.config) > 65535);
            await db("monitor").where({ id: 2 }).update({ config: item.config });
            const reloaded = Object.assign(Object.create(Monitor.prototype), await db("monitor").where({ id: 2 }).first());
            assert.deepEqual(reloaded.getBrowserUrls(), targets);
            assert.equal(reloaded.getConfigValue("unrelated"), "keep");
        });

    });
}
