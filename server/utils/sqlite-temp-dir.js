const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

/**
 * SQLite needs a writable temp directory for the statement journal it uses to
 * roll back a savepoint. When the directory is not writable, SQLite rolls the
 * transaction back on its own and knex then fails to roll back to the savepoint,
 * so the first failure is hidden behind "no such savepoint".
 */
class SqliteTempDir {
    /**
     * The directory SQLite uses for temporary files.
     * @returns {string} The SQLITE_TMPDIR value, or the system temp directory
     */
    static getDir() {
        return process.env.SQLITE_TMPDIR || os.tmpdir();
    }

    /**
     * Check that a temp directory can be written to.
     * @param {string} dir Directory to check, defaults to the directory SQLite uses
     * @returns {{ dir: string, writable: boolean, error: string }} The directory and whether it is writable
     */
    static check(dir = SqliteTempDir.getDir()) {
        let probe;
        try {
            probe = fs.mkdtempSync(path.join(dir, "uptime-kuma-tmp-"));
            return {
                dir,
                writable: true,
                error: "",
            };
        } catch (e) {
            return {
                dir,
                writable: false,
                error: e.message,
            };
        } finally {
            if (probe) {
                fs.rmSync(probe, { recursive: true, force: true });
            }
        }
    }

    /**
     * The message shown when SQLite has nowhere to write temporary files.
     * @param {{ dir: string, error: string }} result Result of check()
     * @returns {string} A log message naming the directory and how to fix it
     */
    static describe(result) {
        return (
            `The SQLite temp directory "${result.dir}" is not writable (${result.error}). ` +
            "SQLite needs it for the journal that rolls back a migration, so a migration can fail " +
            "with an unrelated error. Mount a writable directory and set SQLITE_TMPDIR to it, or mount a writable /tmp."
        );
    }
}

module.exports = {
    SqliteTempDir,
};
