import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import mysql from "mysql2/promise";
import { GenericContainer, Wait } from "testcontainers";
import { R } from "redbean-node";
import { auth } from "../../server/better-auth";
import { createFirstAdmin } from "../../server/routers/better-auth-router";
import Database from "../../server/database.js";

const dataDir = "./data/test-better-auth-mariadb-ssl";

// Create a CA and a server certificate for localhost, then start MySQL with TLS required
const startScript = `
set -e
mkdir -p /certs && cd /certs
openssl req -x509 -newkey rsa:2048 -nodes -keyout ca-key.pem -out ca.pem -days 1 -subj "/CN=Test CA"
openssl req -newkey rsa:2048 -nodes -keyout server-key.pem -out server.csr -subj "/CN=localhost"
printf "subjectAltName=DNS:localhost,IP:127.0.0.1\\n" > ext.cnf
openssl x509 -req -in server.csr -CA ca.pem -CAkey ca-key.pem -CAcreateserial -out server-cert.pem -days 1 -extfile ext.cnf
chown -R mysql:mysql /certs
exec docker-entrypoint.sh mysqld --require-secure-transport=ON --ssl-ca=/certs/ca.pem --ssl-cert=/certs/server-cert.pem --ssl-key=/certs/server-key.pem
`;

test(
    "The first admin can be created on a MySQL server that requires secure transport (#8297)",
    {
        skip:
            (!!process.env.CI && (process.platform !== "linux" || process.arch !== "x64")) ||
            !!process.env.SKIP_TESTCONTAINER,
        timeout: 300000,
    },
    async () => {
        process.env.UPTIME_KUMA_DISABLE_LEAK_PWD_CHECK = "1";

        const mysqlContainer = await new GenericContainer("mysql:9")
            .withEntrypoint(["sh", "-c", startScript])
            .withEnvironment({
                MYSQL_ROOT_PASSWORD: "root",
                MYSQL_ROOT_HOST: "%",
                MYSQL_DATABASE: "kuma",
            })
            .withExposedPorts(3306)
            .withWaitStrategy(Wait.forLogMessage(/ready for connections.*port: 3306/))
            .withStartupTimeout(120000)
            .start();

        try {
            const ca = (await mysqlContainer.exec(["cat", "/certs/ca.pem"])).output;
            const connectionOptions = {
                host: "127.0.0.1",
                port: mysqlContainer.getMappedPort(3306),
                user: "root",
                password: "root",
            };

            // The server must reject connections without TLS for this test to mean anything
            await assert.rejects(mysql.createConnection(connectionOptions), /insecure transport are prohibited/);

            fs.rmSync(dataDir, { recursive: true, force: true });
            Database.initDataDir({ "data-dir": dataDir });
            Database.dbConfig = {
                type: "mariadb",
                hostname: connectionOptions.host,
                port: String(connectionOptions.port),
                dbName: "kuma",
                username: "root",
                password: "root",
                ssl: true,
                ca,
            };
            Database.writeDBConfig(Database.dbConfig);

            await Database.connect(true);
            await R.knex.migrate.latest({
                directory: Database.knexMigrationsPath,
            });
            auth(true);

            // better-auth uses its own connection pool, which failed here in the issue
            await createFirstAdmin("admin", "Kuma-Test-8f4Q2xR9p");

            const [rows] = await Database.authMariaDB.query("SHOW SESSION STATUS LIKE 'Ssl_cipher'");
            assert.notStrictEqual(rows[0].Value, "", "the better-auth connection must use TLS");
            assert.strictEqual(await R.getCell("SELECT username FROM better_auth_user"), "admin");
        } finally {
            try {
                await Database.close();
            } catch {
                // Ignore cleanup errors
            }
            await mysqlContainer.stop();
            fs.rmSync(dataDir, { recursive: true, force: true });
        }
    }
);
