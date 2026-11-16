const { randomUUID } = require("crypto");
const { browserUrlsFromPayload, browserUrlsToStorage } = require("../src/monitor-url");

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

module.exports = { convertBrowserUrls };
