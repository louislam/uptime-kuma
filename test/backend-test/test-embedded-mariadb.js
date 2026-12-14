const { describe, test } = require("node:test");
const assert = require("node:assert");
const childProcess = require("child_process");
const { EmbeddedMariaDB } = require("../../server/embedded-mariadb");

/**
 * Spawn a real process that behaves like mariadbd: SIGINT is ignored, SIGTERM exits cleanly.
 * @param {number} shutdownDelayMs How long the process takes to exit after SIGTERM
 * @returns {Promise<import("child_process").ChildProcess>} The spawned process, once its handlers are installed
 */
async function spawnFakeServer(shutdownDelayMs) {
    const script = `
        process.on("SIGINT", () => {});
        process.on("SIGTERM", () => setTimeout(() => process.exit(0), ${shutdownDelayMs}));
        setInterval(() => {}, 1000);
        console.log("ready");
    `;
    const child = childProcess.spawn(process.execPath, ["-e", script]);

    // Wait for the handlers, a signal sent earlier uses the default action
    await new Promise((resolve) => {
        child.stdout.once("data", resolve);
    });
    return child;
}

describe("EmbeddedMariaDB.stop()", () => {
    test("waits for the child process to exit instead of returning immediately", async () => {
        const instance = new EmbeddedMariaDB();
        const child = await spawnFakeServer(300);
        instance.childProcess = child;

        let closed = false;
        child.once("close", () => {
            closed = true;
        });

        const startedAt = Date.now();
        await instance.stop();
        const elapsed = Date.now() - startedAt;

        assert.strictEqual(closed, true, "stop() returned before the child process exited");
        assert.strictEqual(instance.childProcess, null);
        assert.strictEqual(instance.stopping, true);

        // Signals are emulated on Windows, so only check the wait on POSIX
        if (process.platform !== "win32") {
            assert.ok(elapsed >= 300, `stop() returned after ${elapsed}ms, before the 300ms shutdown`);
        }
    });

    test("gives up after the timeout when the child process ignores SIGTERM", async () => {
        const instance = new EmbeddedMariaDB();
        const child = childProcess.spawn(process.execPath, [
            "-e",
            'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000); console.log("ready");',
        ]);
        await new Promise((resolve) => {
            child.stdout.once("data", resolve);
        });
        instance.childProcess = child;

        const startedAt = Date.now();
        await instance.stop(1);
        const elapsed = Date.now() - startedAt;

        if (process.platform !== "win32") {
            assert.ok(elapsed >= 1000, `stop() returned after ${elapsed}ms, before the 1000ms timeout`);
            assert.strictEqual(child.exitCode, null, "the child process should still be running");
        }

        child.kill("SIGKILL");
    });

    test("resolves when no child process was started", async () => {
        const instance = new EmbeddedMariaDB();
        await instance.stop();
        assert.strictEqual(instance.childProcess, null);
    });
});
