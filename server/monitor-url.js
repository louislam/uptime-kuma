const { randomUUID } = require("crypto");
const { monitorUrlToStorage, browserUrlsFromStorage } = require("../src/monitor-url");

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

module.exports = { prepareMonitorUrl };
