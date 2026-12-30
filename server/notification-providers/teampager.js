const NotificationProvider = require("./notification-provider");
const axios = require("axios");
const { UP } = require("../../src/util");

class TeamPager extends NotificationProvider {
    name = "TeamPager";

    /**
     * @inheritdoc
     */
    async send(notification, msg, monitorJSON = null, heartbeatJSON = null) {
        const okMsg = "Sent Successfully.";

        try {
            const data = this.buildPayload(notification, msg, monitorJSON, heartbeatJSON);
            let config = {
                headers: {
                    "X-Webhook-Key": notification.teampagerWebhookSecret,
                    "Content-Type": "application/json",
                },
            };
            config = this.getAxiosConfigWithProxy(config);

            await axios.post(notification.teampagerWebhookURL, data, config);
            return okMsg;
        } catch (error) {
            this.throwGeneralAxiosError(error);
        }
    }

    /**
     * Build the JSON body sent to the TeamPager webhook.
     * TeamPager opens one page per dedupKey and resolves it when the same
     * dedupKey arrives with status "resolved".
     * @param {BeanModel} notification Notification settings (only the name is used, to spot the test message)
     * @param {string} msg Message from Uptime Kuma
     * @param {?object} monitorJSON Monitor details, null for the test message and expiry notices
     * @param {?object} heartbeatJSON Heartbeat details, null for the test message and expiry notices
     * @returns {object} Body with summary, message, dedupKey and status
     */
    buildPayload(notification, msg, monitorJSON, heartbeatJSON) {
        // No monitor: the test button (server.js sends "<name> Testing"),
        // or a certificate or domain expiry notice.
        if (!monitorJSON) {
            if (msg === `${notification.name} Testing`) {
                return {
                    summary: "Uptime Kuma test",
                    message: msg,
                    dedupKey: "uptime-kuma-test",
                    status: "firing",
                };
            }
            // Expiry notices are never followed by an UP, so they get no dedupKey:
            // TeamPager opens a page that is closed by hand.
            return {
                summary: `Uptime Kuma: ${msg}`,
                message: msg,
                status: "firing",
            };
        }

        return {
            summary: `Uptime Kuma: ${monitorJSON.name}`,
            message: msg,
            dedupKey: `uptime-kuma-${monitorJSON.id}`,
            status: heartbeatJSON?.status === UP ? "resolved" : "firing",
        };
    }
}

module.exports = TeamPager;
