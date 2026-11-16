import { readFile } from "node:fs/promises";
import knex from "knex";
import { convertBrowserUrls } from "../server/convert-browser-urls.js";

// Explicit connection configuration avoids silently choosing a personal database.
const configPath = process.argv[2];
if (!configPath) {
    throw new Error("Usage: node --import=tsx extra/convert-browser-urls.mjs /path/to/knex-config.json");
}
const db = knex(JSON.parse(await readFile(configPath, "utf8")));
try {
    console.log(`Converted ${await convertBrowserUrls(db)} monitors`);
} finally {
    await db.destroy();
}
