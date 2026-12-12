// Install only the npm packages needed by the release scripts, skipping the
// full project dependency tree (which is slow).
//
// Usage: node extra/release/install-deps.mjs

import * as childProcess from "child_process";
import path from "path";
import { fileURLToPath } from "url";

const releaseDir = path.dirname(fileURLToPath(import.meta.url));
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const result = childProcess.spawnSync(
    npm,
    ["--prefix", releaseDir, "install", "--no-package-lock", "--no-fund", "--no-audit"],
    { stdio: "inherit" }
);

if (result.status !== 0) {
    process.exit(result.status ?? 1);
}
