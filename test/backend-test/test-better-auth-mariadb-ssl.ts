import { test } from "node:test";
import assert from "node:assert";
import Database from "../../server/database.js";

const baseConfig = {
    type: "mariadb",
    hostname: "127.0.0.1",
    port: "3306",
    dbName: "kuma",
    username: "kuma",
    password: "kuma",
};

test("The better-auth MariaDB pool uses the configured SSL options (#8297)", async () => {
    const pool = Database.createAuthDatabase({ ...baseConfig, ssl: true, ca: "my-ca" });
    try {
        assert.deepStrictEqual(pool.pool.config.connectionConfig.ssl, { rejectUnauthorized: true, ca: ["my-ca"] });
    } finally {
        await pool.end();
    }
});

test("The better-auth MariaDB pool does not use SSL when it is disabled", async () => {
    const pool = Database.createAuthDatabase({ ...baseConfig, ssl: false });
    try {
        assert.strictEqual(pool.pool.config.connectionConfig.ssl, false);
    } finally {
        await pool.end();
    }
});
