import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import knex from "knex";
import { browserUrlsFromPayload, browserUrlsToStorage } from "../src/monitor-url.ts";

/**
 * Explicit, atomic conversion of experimental branch data. Never a runtime fallback.
 * @param {object} db Knex database supplied by the operator
 * @returns {Promise<number>} Number of converted monitors
 */
async function convertBrowserUrls(db) {
    return db.transaction(async (trx) => {
        const rows = await trx("monitor").where({ type: "real-browser" }).select("id", "config");
        let count = 0;
        for (const row of rows) {
            try {
                const config = typeof row.config === "string" ? JSON.parse(row.config) : { ...row.config };
                if (!Object.hasOwn(config, "browserUrls")) {
                    continue;
                }
                if (!Array.isArray(config.browserUrls)) {
                    throw new Error("browserUrls must be an array");
                }
                const urls = browserUrlsFromPayload(config.browserUrls);
                const url = browserUrlsToStorage(urls);
                delete config.browserUrls;
                if (!Number.isInteger(config.browserUrlIndex) || config.browserUrlIndex < 0 ||
                    config.browserUrlIndex >= urls.length || typeof config.browserUrlRevision !== "string" || !config.browserUrlRevision) {
                    config.browserUrlIndex = 0;
                    config.browserUrlRevision = randomUUID();
                }
                await trx("monitor").where({ id: row.id }).update({ url, config: JSON.stringify(config) });
                count++;
            } catch (error) {
                throw new Error(`Monitor ${row.id}: ${error.message}`);
            }
        }
        return count;
    });
}

// Require an explicit connection configuration; never select a personal database implicitly.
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
