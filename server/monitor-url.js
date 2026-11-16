const { randomUUID } = require("crypto");
const { monitorUrlToStorage, browserUrlsFromStorage, browserUrlsFromPayload, browserUrlsToStorage } = require("../src/monitor-url");

/**
 * Apply a client URL before import and manage the server-owned rotation state.
 * @param {object} bean Monitor being created/edited
 * @param {string} type Incoming monitor type
 * @param {unknown} value API URL
 * @param {boolean} creating Initialize independent state for new/cloned monitors
 * @returns {string|null|undefined} Persistable URL
 */
function prepareMonitorUrl(bean, type, value, creating = false) {
    const stored = monitorUrlToStorage(type, value);
    if (type === "real-browser" && (creating || bean.type !== type ||
        JSON.stringify(browserUrlsFromStorage(bean.url)) !== JSON.stringify(browserUrlsFromStorage(stored)))) {
        bean.setConfigValue("browserUrlIndex", 0);
        bean.setConfigValue("browserUrlRevision", randomUUID());
    }
    return stored;
}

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

module.exports = { prepareMonitorUrl, convertBrowserUrls };

// Importing this module never starts the operator-only conversion.
if (require.main === module) {
    (async () => {
        const configPath = process.argv[2];
        if (!configPath) {
            throw new Error("Usage: node --import=tsx server/monitor-url.js /path/to/knex-config.json");
        }
        const { readFile } = require("node:fs/promises");
        const knex = require("knex");
        const db = knex(JSON.parse(await readFile(configPath, "utf8")));
        try {
            console.log(`Converted ${await convertBrowserUrls(db)} monitors`);
        } finally {
            await db.destroy();
        }
    })().catch((error) => {
        console.error(error.message);
        process.exitCode = 1;
    });
}
