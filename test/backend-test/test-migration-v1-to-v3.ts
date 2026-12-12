import { test } from "node:test";
import assert from "node:assert";
import path from "node:path";
import { fileURLToPath } from "node:url";
import BetterSqlite3 from "better-sqlite3";
import bcrypt from "bcryptjs";
import { callOk, cookieFrom, prepareFixtureDataDir, withMigrationServer } from "../migration-test-helper";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const fixturePath = path.join(__dirname, "../fixtures/v1-kuma.db.gz");
const dataDir = path.join(__dirname, "../../data/test-migration-v1-upgrade");

const username = "admin";

// A password that Have I Been Pwned reports as breached, to cover the migration path from #7946.
const password = "Admin123!x";

test("A v1.23.17 database still works after upgrading to v3 (#7944, #7946)", { timeout: 180000 }, async () => {
    // Start from a real 1.23.17 database (see extra/prepare-test-db.mjs) and let the server
    // migrate it, exactly like a user upgrading the image with their data dir.
    prepareFixtureDataDir(fixturePath, dataDir);

    // Seed the admin with a breached password, so migrating it must skip the leak check (#7946).
    const seedDb = new BetterSqlite3(path.join(dataDir, "kuma.db"));
    seedDb.prepare("UPDATE user SET password = ? WHERE username = ?").run(await bcrypt.hash(password, 10), username);
    seedDb.close();

    await withMigrationServer(dataDir, async ({ baseUrl, getServerOutput, connectSocket }) => {
        // Log in. The legacy v1 user is migrated to better-auth on the first sign-in.
        const login = await fetch(`${baseUrl}/api/auth/sign-in/username`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ username, password }),
        });
        assert.strictEqual(login.status, 200, `login failed: ${login.status}\n${getServerOutput()}`);

        const socket = await connectSocket({ cookie: cookieFrom(login.headers) });

        // Monitors: the operations that were broken in #7944
        const monitor = (await callOk(socket, "getMonitor", 1)).monitor;
        monitor.name = "Renamed Monitor";
        await callOk(socket, "editMonitor", monitor);
        await callOk(socket, "pauseMonitor", 1);
        await callOk(socket, "resumeMonitor", 1);

        // Maintenance
        const maintenance = (await callOk(socket, "getMaintenance", 1)).maintenance;
        maintenance.title = "Renamed Maintenance";
        await callOk(socket, "editMaintenance", maintenance);

        // The other resources can be updated and deleted by the logged-in user.
        await callOk(
            socket,
            "addProxy",
            { protocol: "http", host: "127.0.0.1", port: 8081, auth: false, active: true, default: false },
            1
        );
        await callOk(
            socket,
            "addDockerHost",
            { dockerDaemon: "tcp://127.0.0.1:2375", dockerType: "socket", name: "Updated Docker" },
            1
        );
        // v1 has no remote_browser table, so the v3 migration creates it and this adds the first row
        await callOk(socket, "addRemoteBrowser", { name: "Updated Browser", url: "http://127.0.0.1:9222" }, null);
        await callOk(socket, "addNotification", { name: "Updated Notif", isDefault: false, active: true }, 1);

        await callOk(socket, "deleteProxy", 1);
        await callOk(socket, "deleteDockerHost", 1);
        await callOk(socket, "deleteRemoteBrowser", 1);
        await callOk(socket, "deleteNotification", 1);
        await callOk(socket, "deleteAPIKey", "legacy-1");
        await callOk(socket, "deleteMaintenance", 1);
        await callOk(socket, "deleteMonitor", 1);
    });
});
