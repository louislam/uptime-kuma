const NotificationProvider = require("./notification-provider");
const axios = require("axios");
const { DOWN, UP } = require("../../src/util");

class ServerChan extends NotificationProvider {
    name = "ServerChan";

    /**
     * @inheritdoc
     */
    async send(notification, msg, monitorJSON = null, heartbeatJSON = null) {
        const okMsg = "Sent Successfully.";
        const sendKey = String(notification.serverChanSendKey ?? "").trim();
        const url = this.resolveUrl(sendKey);

        try {
            let config = this.getAxiosConfigWithProxy({});
            await axios.post(
                url,
                {
                    title: this.checkStatus(heartbeatJSON, monitorJSON),
                    desp: msg,
                },
                config
            );

            return okMsg;
        } catch (error) {
            try {
                this.throwGeneralAxiosError(error);
            } catch (formattedError) {
                if (formattedError instanceof Error && formattedError.message.includes(sendKey)) {
                    throw new Error(formattedError.message.split(sendKey).join("[REDACTED]"));
                }
                throw formattedError;
            }
        }
    }

    /**
     * Resolve the ServerChan API endpoint URL from a SendKey.
     * Supports ServerChan Max (`scx-<uid>-<token>`), ServerChan 3 (`sctp<uid>t...`),
     * and ServerChan Turbo (`SCT...`).
     * @param {string} rawSendKey ServerChan SendKey
     * @returns {string} Endpoint URL
     * @throws {Error} When the SendKey is empty or has an invalid `scx-` / `sctp` format
     */
    resolveUrl(rawSendKey) {
        const sendKey = String(rawSendKey ?? "").trim();
        if (!sendKey) {
            throw new Error("ServerChan SendKey is required.");
        }

        // ServerChan Max: scx-<uid>-<token> (strictly case-sensitive)
        if (sendKey.startsWith("scx-")) {
            const maxMatch = sendKey.match(/^scx-([1-9][0-9]{0,19})-(.+)$/);
            if (!maxMatch) {
                throw new Error("Invalid ServerChan Max SendKey format.");
            }
            return `https://${maxMatch[1]}.max.ft07.com/${sendKey}.send`;
        }

        // ServerChan 3: sctp<uid>t...
        if (/^sctp/i.test(sendKey)) {
            const sc3Match = sendKey.match(/^sctp(\d+)t/i);
            if (!sc3Match) {
                throw new Error("Invalid ServerChan 3 SendKey format.");
            }
            return `https://${sc3Match[1]}.push.ft07.com/send/${sendKey}.send`;
        }

        // ServerChan Turbo: SCT...
        return `https://sctapi.ftqq.com/${sendKey}.send`;
    }

    /**
     * Get the formatted title for message
     * @param {?object} heartbeatJSON Heartbeat details (For Up/Down only)
     * @param {?object} monitorJSON Monitor details (For Up/Down only)
     * @returns {string} Formatted title
     */
    checkStatus(heartbeatJSON, monitorJSON) {
        let title = "UptimeKuma Message";
        if (heartbeatJSON != null && heartbeatJSON["status"] === UP) {
            title = "UptimeKuma Monitor Up " + monitorJSON["name"];
        }
        if (heartbeatJSON != null && heartbeatJSON["status"] === DOWN) {
            title = "UptimeKuma Monitor Down " + monitorJSON["name"];
        }
        return title;
    }
}

module.exports = ServerChan;
