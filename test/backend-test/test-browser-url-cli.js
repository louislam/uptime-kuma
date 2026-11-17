const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { mkdtemp, writeFile, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const knex = require("knex");

const modulePath = path.resolve(__dirname, "../../server/monitor-url.js");
const scriptPath = path.resolve(__dirname, "../../extra/convert-browser-urls.mjs");

test("URL helper imports do not run the conversion CLI", () => {
    const result = spawnSync(process.execPath, [ "--import=tsx", "-e", `require(${JSON.stringify(modulePath)})` ], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, "");
});

test("the conversion script requires explicit configuration and converts a fixture idempotently", async () => {
    const missing = spawnSync(process.execPath, [ "--import=tsx", scriptPath ], { encoding: "utf8" });
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /Usage:.*extra\/convert-browser-urls.mjs/);
    const dir = await mkdtemp(path.join(tmpdir(), "kuma-browser-url-cli-"));
    const config = { client: "better-sqlite3", connection: { filename: path.join(dir, "fixture.db") }, useNullAsDefault: true };
    const configPath = path.join(dir, "knex.json");
    const db = knex(config);
    try {
        await db.schema.createTable("monitor", (table) => {
            table.increments("id");
            table.string("type");
            table.text("url");
            table.text("config");
        });
        await db("monitor").insert({ type: "real-browser", url: "https://a.example/", config: JSON.stringify({ browserUrls: [ "https://a.example/", "https://b.example/" ], unrelated: "keep" }) });
        await writeFile(configPath, JSON.stringify(config));
        for (const count of [ 1, 0 ]) {
            const result = spawnSync(process.execPath, [ "--import=tsx", scriptPath, configPath ], { encoding: "utf8" });
            assert.equal(result.status, 0, result.stderr);
            assert.equal(result.stdout.trim(), `Converted ${count} monitors`);
        }
        const row = await db("monitor").first();
        assert.equal(row.url, '"https://a.example/","https://b.example/"');
        assert.equal(JSON.parse(row.config).browserUrls, undefined);
        assert.equal(JSON.parse(row.config).unrelated, "keep");
    } finally {
        await db.destroy();
        await rm(dir, { recursive: true, force: true });
    }
});
