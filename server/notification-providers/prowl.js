const NotificationProvider = require("./notification-provider");
const axios = require("axios");
const { DOWN, UP, getMonitorRelativeURL } = require("../../src/util");
const { setting } = require("../util");

const ENDPOINT = "https://api.prowl.app/2/add";
const PRIORITIES = ["very_low", "moderate", "normal", "high", "emergency"];

class Prowl extends NotificationProvider {
    name = "prowl";

    /**
     * @inheritdoc
     */
    async send(notification, msg, monitorJSON = null, heartbeatJSON = null) {
        const okMsg = "Sent Successfully.";

        const data = {
            apikeys: this.apiKeys(notification.prowlApiKey),
            application: "Uptime Kuma",
            ...this.buildContent(notification, msg, monitorJSON, heartbeatJSON),
        };

        // Opens the monitor in Uptime Kuma when the notification is tapped
        const baseURL = await this.primaryBaseURL();
        if (baseURL && monitorJSON) {
            data.url = baseURL + getMonitorRelativeURL(monitorJSON.id);
        }

        let result;
        try {
            const config = this.getAxiosConfigWithProxy({
                headers: { "Content-Type": "application/json" },
            });
            result = await axios.post(ENDPOINT, data, config);
        } catch (error) {
            this.throwGeneralAxiosError(error);
        }

        // Prowl answers 200 when at least one key is valid, and reports each key separately
        const failed = (result.data?.notifications || []).filter((n) => n.status !== "sent");
        if (failed.length > 0) {
            const reasons = [...new Set(failed.map((n) => n.error || "unknown"))].join(", ");
            throw new Error(
                `Prowl did not deliver to ${failed.length} of ${data.apikeys.length} API keys (${reasons})`
            );
        }
        return okMsg;
    }

    /**
     * Reads the Primary Base URL setting, used to link back to the monitor.
     * @returns {Promise<?string>} The base URL, or null when it is not set
     */
    async primaryBaseURL() {
        return await setting("primaryBaseURL");
    }

    /**
     * Splits the API key field into a list. Several keys can be given,
     * separated by commas, spaces or new lines, to notify several devices.
     * @param {?string} value API key field
     * @returns {string[]} API keys
     * @throws {Error} No API key is set
     */
    apiKeys(value) {
        const keys = (value || "")
            .split(/[\s,]+/)
            .map((key) => key.trim())
            .filter(Boolean);
        if (keys.length === 0) {
            throw new Error("Prowl API key is missing");
        }
        return keys;
    }

    /**
     * Builds the event, description and priority for an event.
     * Both monitorJSON and heartbeatJSON are null for the test button;
     * only heartbeatJSON is null for certificate and domain expiry.
     * @param {BeanModel} notification Notification settings
     * @param {string} msg Message from Uptime Kuma
     * @param {?object} monitorJSON Monitor details
     * @param {?object} heartbeatJSON Heartbeat details
     * @returns {{event: string, description: string, priority: string}} Prowl content
     */
    buildContent(notification, msg, monitorJSON, heartbeatJSON) {
        if (heartbeatJSON && monitorJSON) {
            const description = `${heartbeatJSON.msg || msg}\nTime (${heartbeatJSON.timezone}): ${heartbeatJSON.localDateTime}`;

            if (heartbeatJSON.status === DOWN) {
                return {
                    event: `🔴 ${monitorJSON.name} is down`,
                    description,
                    priority: this.priority(notification.prowlDownPriority, "high"),
                };
            }
            if (heartbeatJSON.status === UP) {
                return {
                    event: `✅ ${monitorJSON.name} is up`,
                    description,
                    priority: this.priority(notification.prowlUpPriority, "normal"),
                };
            }
        }

        return {
            event: monitorJSON ? monitorJSON.name : "Uptime Kuma",
            description: msg,
            priority: "normal",
        };
    }

    /**
     * Returns a valid Prowl priority.
     * @param {?string} value Priority chosen in the settings
     * @param {string} fallback Priority used when none or an unknown one is set
     * @returns {string} Priority
     */
    priority(value, fallback) {
        return PRIORITIES.includes(value) ? value : fallback;
    }
}

module.exports = Prowl;
