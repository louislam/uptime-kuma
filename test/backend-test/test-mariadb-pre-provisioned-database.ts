import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import mysql from "mysql2/promise";
import { GenericContainer, Wait } from "testcontainers";
import Database from "../../server/database.js";

const dataDir = "./data/test-mariadb-pre-provisioned-database";

const servers = [
    {
        image: "mariadb:12",
        env: { MARIADB_ROOT_PASSWORD: "root", MARIADB_ROOT_HOST: "%", MARIADB_DATABASE: "kuma" },
        wait: Wait.forLogMessage("ready for connections", 2),
    },
    {
        image: "mysql:8.4",
        env: { MYSQL_ROOT_PASSWORD: "root", MYSQL_ROOT_HOST: "%", MYSQL_DATABASE: "kuma" },
        wait: Wait.forLogMessage(/ready for connections.*port: 3306/),
    },
];

for (const server of servers) {
    test(
        `${server.image}: a user without CREATE DATABASE can use a pre-provisioned database (#8084)`,
        {
            skip:
                (!!process.env.CI && (process.platform !== "linux" || process.arch !== "x64")) ||
                !!process.env.SKIP_TESTCONTAINER,
            timeout: 300000,
        },
        async () => {
            const container = await new GenericContainer(server.image)
                .withEnvironment(server.env)
                .withExposedPorts(3306)
                .withWaitStrategy(server.wait)
                .withStartupTimeout(120000)
                .start();

            const connectAs = async (username: string, dbName: string) => {
                Database.writeDBConfig({
                    type: "mariadb",
                    hostname: container.getHost(),
                    port: String(container.getMappedPort(3306)),
                    dbName,
                    username,
                    password: "password",
                });
                await Database.connect(true);
            };

            try {
                fs.rmSync(dataDir, { recursive: true, force: true });
                Database.initDataDir({ "data-dir": dataDir });

                const admin = await mysql.createConnection({
                    host: container.getHost(),
                    port: container.getMappedPort(3306),
                    user: "root",
                    password: "root",
                    multipleStatements: true,
                });
                // "restricted" stands in for a hosting panel user that cannot run CREATE DATABASE.
                // "outsider" has no privileges on the database at all.
                await admin.query(`
                    CREATE USER 'creator'@'%' IDENTIFIED BY 'password';
                    GRANT ALL ON *.* TO 'creator'@'%';
                    CREATE USER 'restricted'@'%' IDENTIFIED BY 'password';
                    GRANT SELECT, INSERT, UPDATE, DELETE, DROP, REFERENCES, INDEX, ALTER ON kuma.* TO 'restricted'@'%';
                    CREATE USER 'outsider'@'%' IDENTIFIED BY 'password';
                `);

                // Set up the tables, so the restricted user only needs to use them
                await connectAs("creator", "kuma");
                await Database.close();

                await connectAs("restricted", "kuma");
                await Database.close();

                // A missing database is still created
                await connectAs("creator", "kuma_new");
                await Database.close();
                const [rows] = await admin.query("SHOW DATABASES LIKE 'kuma_new'");
                assert.strictEqual((rows as unknown[]).length, 1);

                // Any other error still stops startup
                await assert.rejects(connectAs("outsider", "kuma"), /Access denied for user 'outsider'/);

                await admin.end();
            } finally {
                await container.stop();
                fs.rmSync(dataDir, { recursive: true, force: true });
            }
        }
    );
}
