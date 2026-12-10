const NotificationProvider = require("./notification-provider");
const axios = require("axios");
const { getMonitorRelativeURL, UP, DOWN } = require("../../src/util");
const { Settings } = require("../settings");

class AlertNow extends NotificationProvider {
    name = "AlertNow";

    /**
     * @inheritdoc
     */
    async send(notification, msg, monitorJSON = null, heartbeatJSON = null) {
        const okMsg = "Sent Successfully.";

        try {
            let textMsg = "";
            let status = "open";
            let eventType = "ERROR";
            // heartbeatJSON does not contain the monitor name, it is only available on monitorJSON
            const monitorName = monitorJSON?.name ?? "Unknown";
            // Same id for open and close, so AlertNow can correlate the recovery with the alert (no date part)
            const monitorKey = monitorJSON?.id ?? heartbeatJSON?.monitorID ?? monitorName.replace(/\s/g, "");
            const eventId = `monitor_${monitorKey}`;

            if (heartbeatJSON && heartbeatJSON.status === UP) {
                textMsg = `[${monitorName}] ✅ Application is back online`;
                status = "close";
                eventType = "INFO";
            } else if (heartbeatJSON && heartbeatJSON.status === DOWN) {
                textMsg = `[${monitorName}] 🔴 Application went down`;
            }

            textMsg += ` - ${msg}`;

            const baseURL = await Settings.get("primaryBaseURL");
            if (baseURL && monitorJSON) {
                textMsg += ` >> ${baseURL + getMonitorRelativeURL(monitorJSON.id)}`;
            }

            const data = {
                summary: textMsg,
                status: status,
                event_type: eventType,
                event_id: eventId,
            };

            let config = this.getAxiosConfigWithProxy({});

            await axios.post(notification.alertNowWebhookURL, data, config);
            return okMsg;
        } catch (error) {
            this.throwGeneralAxiosError(error);
        }
    }
}

module.exports = AlertNow;
