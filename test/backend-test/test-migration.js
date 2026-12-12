const { describe, test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const knex = require("knex");
const { R } = require("redbean-node");
const { GenericContainer, Wait } = require("testcontainers");
const { MySqlContainer } = require("@testcontainers/mysql");
const { createTables } = require("../../db/knex_init_db.js");

const migrationsDirectory = path.join(__dirname, "../../db/knex_migrations");
const skipContainer =
    (!!process.env.CI && (process.platform !== "linux" || process.arch !== "x64")) || process.env.SKIP_TESTCONTAINER;

/**
 * Create a fresh SQLite test database, initialize tables via knex_init_db, run the test callback, and clean up.
 * @param {string} dbFilename Filename inside data/
 * @param {() => Promise<void>} fn Test body
 * @returns {Promise<void>}
 */
async function withSqliteMigrationDb(dbFilename, fn) {
    const testDbPath = path.join(__dirname, "../../data", dbFilename);
    const testDbDir = path.dirname(testDbPath);

    if (!fs.existsSync(testDbDir)) {
        fs.mkdirSync(testDbDir, { recursive: true });
    }

    if (fs.existsSync(testDbPath)) {
        fs.unlinkSync(testDbPath);
    }

    const db = knex({
        client: "better-sqlite3",
        connection: {
            filename: testDbPath,
        },
        useNullAsDefault: true,
    });

    R.setup(db);

    try {
        await createTables();
        await fn();
    } finally {
        await R.knex.destroy();
        if (fs.existsSync(testDbPath)) {
            fs.unlinkSync(testDbPath);
        }
    }
}

/**
 * Run fresh-database migrations against a MySQL-protocol container and verify lowercase table names.
 * @param {() => Promise<{ container: object, connection: object }>} startContainer Container starter
 * @returns {Promise<void>}
 */
async function runMysqlFamilyFreshMigration(startContainer) {
    const { container, connection } = await startContainer();
    const knexInstance = knex({
        client: "mysql2",
        connection: {
            ...connection,
            connectTimeout: 60000,
        },
        pool: {
            min: 0,
            max: 10,
            acquireTimeoutMillis: 60000,
            idleTimeoutMillis: 60000,
        },
    });

    R.setup(knexInstance);

    try {
        await createTables();
        await R.knex.migrate.latest({ directory: migrationsDirectory });

        // MySQL with lower_case_table_names=1 stores table names in lower case, so an
        // upper-case name is reported as a missing table (#8205)
        const tableNames = await R.getAll(
            "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE()"
        );
        assert.deepStrictEqual(
            tableNames.map((table) => table.name).filter((name) => name !== name.toLowerCase()),
            [],
            "migration table names must be lower case"
        );
    } finally {
        try {
            await R.knex.destroy();
        } catch (e) {
            // Ignore cleanup errors
        }
        try {
            await container.stop();
        } catch (e) {
            // Ignore cleanup errors
        }
    }
}

describe("Database Migration", () => {
    test("SQLite migrations run successfully from fresh database", async () => {
        await withSqliteMigrationDb("test-migration.db", async () => {
            await R.knex.migrate.latest({ directory: migrationsDirectory });

            // MySQL with lower_case_table_names=1 stores table names in lower case, so an
            // upper-case name is reported as a missing table (#8205)
            const tableNames = await R.knex("sqlite_master").where({ type: "table" }).pluck("name");
            assert.deepStrictEqual(
                tableNames.filter((name) => name !== name.toLowerCase()),
                [],
                "migration table names must be lower case"
            );
        });
    });

    test("SQLite moves system_service_name into monitor config and back", async () => {
        await withSqliteMigrationDb("test-migration-config.db", async () => {
            // Stop after the config column exists, so the next step has data to migrate
            for (let i = 0; i < 100 && !(await R.knex("monitor").columnInfo()).config; i++) {
                await R.knex.migrate.up({ directory: migrationsDirectory });
            }

            await R.knex("monitor").insert([
                { name: "svc", type: "system-service", system_service_name: "nginx" },
                { name: "pm2", type: "pm2", system_service_name: "api" },
                { name: "web", type: "http" },
            ]);

            await R.knex.migrate.up({ directory: migrationsDirectory });

            const columns = await R.knex("monitor").columnInfo();
            assert.strictEqual(columns.system_service_name, undefined, "system_service_name should be dropped");

            const migrated = await R.knex("monitor").orderBy("id").select("config");
            assert.deepStrictEqual(
                migrated.map((monitor) => JSON.parse(monitor.config)),
                [{ systemServiceName: "nginx" }, { systemServiceName: "api" }, {}]
            );

            await R.knex.migrate.down({ directory: migrationsDirectory });

            const restored = await R.knex("monitor").orderBy("id").select("system_service_name");
            assert.deepStrictEqual(
                restored.map((monitor) => monitor.system_service_name),
                ["nginx", "api", null]
            );

            await R.knex.migrate.down({ directory: migrationsDirectory });

            const afterDown = await R.knex("monitor").columnInfo();
            assert.strictEqual(afterDown.config, undefined, "config should be dropped");
        });
    });

    test("SQLite lowers the 2FA table name and keeps its rows (#8205)", async () => {
        await withSqliteMigrationDb("test-migration-2fa-lowercase.db", async () => {
            // Stop as soon as the 2FA table exists, as a 3.0.0-beta.1 database has it
            for (let i = 0; i < 100 && !(await R.knex.schema.hasTable("better_auth_twoFactor")); i++) {
                await R.knex.migrate.up({ directory: migrationsDirectory });
            }

            await R.knex("better_auth_user").insert({
                id: "two-factor-user",
                name: "admin",
                email: "admin@noreply.uptime-kuma.internal",
                emailVerified: 0,
                createdAt: new Date(),
                updatedAt: new Date(),
            });
            await R.knex("better_auth_twoFactor").insert({
                id: "two-factor-row",
                secret: "secret",
                backupCodes: "[]",
                verified: 1,
                userId: "two-factor-user",
            });

            await R.knex.migrate.latest({ directory: migrationsDirectory });

            assert.strictEqual(await R.knex.schema.hasTable("better_auth_twoFactor"), false);
            assert.strictEqual(await R.knex.schema.hasTable("better_auth_twofactor"), true);
            assert.deepStrictEqual(await R.knex("better_auth_twofactor").pluck("id"), ["two-factor-row"]);
        });
    });

    test("MariaDB migrations run successfully from fresh database", { skip: skipContainer }, async () => {
        await runMysqlFamilyFreshMigration(async () => {
            // Start MariaDB container (using MariaDB 12 to match current production)
            const container = await new GenericContainer("mariadb:12")
                .withEnvironment({
                    MYSQL_ROOT_PASSWORD: "root",
                    MYSQL_DATABASE: "kuma_test",
                    MYSQL_USER: "kuma",
                    MYSQL_PASSWORD: "kuma",
                })
                .withExposedPorts(3306)
                .withWaitStrategy(Wait.forLogMessage("ready for connections", 2))
                .withStartupTimeout(120000)
                .start();

            // Wait a bit more to ensure MariaDB is fully ready
            await new Promise((resolve) => setTimeout(resolve, 2000));

            return {
                container,
                connection: {
                    host: container.getHost(),
                    port: container.getMappedPort(3306),
                    user: "kuma",
                    password: "kuma",
                    database: "kuma_test",
                },
            };
        });
    });

    test("MySQL migrations run successfully from fresh database", { skip: skipContainer }, async () => {
        await runMysqlFamilyFreshMigration(async () => {
            // Start MySQL 8.0 container (the version mentioned in the issue)
            const container = await new MySqlContainer("mysql:8.0").withStartupTimeout(120000).start();

            return {
                container,
                connection: {
                    host: container.getHost(),
                    port: container.getPort(),
                    user: container.getUsername(),
                    password: container.getUserPassword(),
                    database: container.getDatabase(),
                },
            };
        });
    });
});
