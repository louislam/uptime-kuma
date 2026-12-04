const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { SqliteTempDir } = require("../../server/utils/sqlite-temp-dir");

describe("SqliteTempDir", () => {
    const originalEnv = process.env.SQLITE_TMPDIR;

    afterEach(() => {
        if (originalEnv === undefined) {
            delete process.env.SQLITE_TMPDIR;
        } else {
            process.env.SQLITE_TMPDIR = originalEnv;
        }
    });

    it("uses SQLITE_TMPDIR when it is set", () => {
        process.env.SQLITE_TMPDIR = "/tmp/somewhere";
        assert.equal(SqliteTempDir.getDir(), "/tmp/somewhere");
    });

    it("falls back to the system temp directory", () => {
        delete process.env.SQLITE_TMPDIR;
        assert.equal(SqliteTempDir.getDir(), os.tmpdir());
    });

    it("reports a writable directory and leaves no probe behind", () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kuma-test-"));
        try {
            const result = SqliteTempDir.check(dir);
            assert.equal(result.writable, true);
            assert.equal(result.error, "");
            assert.deepEqual(fs.readdirSync(dir), []);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    it("reports a directory that cannot be written to", () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kuma-test-"));
        try {
            fs.chmodSync(dir, 0o500);
            const result = SqliteTempDir.check(dir);
            // A privileged user ignores the mode, so only assert the failure path when it applies.
            if (process.getuid?.() !== 0) {
                assert.equal(result.writable, false);
                assert.notEqual(result.error, "");
                assert.match(SqliteTempDir.describe(result), /not writable/);
                assert.match(SqliteTempDir.describe(result), /SQLITE_TMPDIR/);
            }
        } finally {
            fs.chmodSync(dir, 0o700);
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    it("reports a directory that does not exist", () => {
        const result = SqliteTempDir.check(path.join(os.tmpdir(), "kuma-missing-dir-that-does-not-exist"));
        assert.equal(result.writable, false);
        assert.notEqual(result.error, "");
    });
});
