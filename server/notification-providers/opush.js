const NotificationProvider = require("./notification-provider");
const axios = require("axios");
const { DOWN, UP, getMonitorRelativeURL } = require("../../src/util");
const { setting } = require("../util");

const DEFAULT_SERVER = "https://opu.sh";
const LEVELS = ["active", "timeSensitive", "passive"];

class Opush extends NotificationProvider {
    name = "opush";

    /**
     * @inheritdoc
     */
    async send(notification, msg, monitorJSON = null, heartbeatJSON = null) {
        const okMsg = "Sent Successfully.";
        const { endpoint, deviceKey } = this.resolveTarget(notification);

        const data = {
            group: notification.opushGroup || "Uptime Kuma",
            ...this.buildContent(notification, msg, monitorJSON, heartbeatJSON),
        };
        if (deviceKey) {
            data.device_key = deviceKey;
        }
        if (notification.opushSound) {
            data.sound = notification.opushSound;
        }

        // Opens the monitor in Uptime Kuma when the notification is tapped
        const baseURL = await this.primaryBaseURL();
        if (baseURL && monitorJSON) {
            data.url = baseURL + getMonitorRelativeURL(monitorJSON.id);
        }

        try {
            const config = this.getAxiosConfigWithProxy({
                headers: { "Content-Type": "application/json" },
            });
            await axios.post(endpoint, data, config);
            return okMsg;
        } catch (error) {
            this.throwGeneralAxiosError(error);
        }
    }

    /**
     * Reads the Primary Base URL setting, used to link back to the monitor.
     * @returns {Promise<?string>} The base URL, or null when it is not set
     */
    async primaryBaseURL() {
        return await setting("primaryBaseURL");
    }

    /**
     * Builds the title, body and interruption level for an event.
     * Both monitorJSON and heartbeatJSON are null for the test button;
     * only heartbeatJSON is null for certificate and domain expiry.
     * @param {BeanModel} notification Notification settings
     * @param {string} msg Message from Uptime Kuma
     * @param {?object} monitorJSON Monitor details
     * @param {?object} heartbeatJSON Heartbeat details
     * @returns {{title: string, body: string, level: string}} Push content
     */
    buildContent(notification, msg, monitorJSON, heartbeatJSON) {
        if (heartbeatJSON && monitorJSON) {
            const address = this.extractAddress(monitorJSON);
            const lines = [heartbeatJSON.msg || msg];
            if (address) {
                lines.push(address);
            }
            lines.push(`Time (${heartbeatJSON.timezone}): ${heartbeatJSON.localDateTime}`);
            const body = lines.join("\n");

            if (heartbeatJSON.status === DOWN) {
                return {
                    title: `🔴 ${monitorJSON.name} is down`,
                    body,
                    level: this.level(notification.opushDownLevel, "timeSensitive"),
                };
            }
            if (heartbeatJSON.status === UP) {
                return {
                    title: `✅ ${monitorJSON.name} is up`,
                    body,
                    level: this.level(notification.opushUpLevel, "active"),
                };
            }
        }

        return {
            title: monitorJSON ? monitorJSON.name : "Uptime Kuma",
            body: msg,
            level: "active",
        };
    }

    /**
     * Returns a valid Opush interruption level.
     * @param {?string} value Level chosen in the settings
     * @param {string} fallback Level used when none or an unknown one is set
     * @returns {string} Interruption level
     */
    level(value, fallback) {
        return LEVELS.includes(value) ? value : fallback;
    }

    /**
     * Works out where to send the push. The key field accepts a push key,
     * a full push URL (https://opu.sh/KEY) or a team channel URL
     * (https://opu.sh/c/KEY). A full URL can point to a company's own
     * Opush server, including a path prefix.
     * @param {BeanModel} notification Notification settings
     * @returns {{endpoint: string, deviceKey: ?string}} Request URL and device key
     * @throws {Error} The key or server URL is not valid
     */
    resolveTarget(notification) {
        const input = (notification.opushKey || "").trim();
        if (!input) {
            throw new Error("Opush push key is missing");
        }

        let server = (notification.opushServerURL || "").trim() || DEFAULT_SERVER;
        let key = input;
        let channel = false;

        if (/^https?:\/\//i.test(input)) {
            let url;
            try {
                url = new URL(input);
            } catch (e) {
                throw new Error("Opush push URL is not valid");
            }
            const parts = url.pathname.split("/").filter(Boolean);
            const channelIndex = parts.length >= 2 && parts[parts.length - 2] === "c" ? parts.length - 2 : -1;
            if (channelIndex >= 0) {
                channel = true;
                key = parts[parts.length - 1];
                server = url.origin + (channelIndex > 0 ? "/" + parts.slice(0, channelIndex).join("/") : "");
            } else {
                key = parts.pop() || "";
                server = url.origin + (parts.length ? "/" + parts.join("/") : "");
            }
        } else if (input.startsWith("c/")) {
            channel = true;
            key = input.slice(2);
        }

        if (!/^[A-Za-z0-9]{22}$/.test(key)) {
            throw new Error("Opush push key should be 22 letters and digits");
        }

        server = server.replace(/\/+$/, "");
        if (channel) {
            return { endpoint: `${server}/c/${key}`, deviceKey: null };
        }
        return { endpoint: `${server}/push`, deviceKey: key };
    }
}

module.exports = Opush;
