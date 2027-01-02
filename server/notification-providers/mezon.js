const NotificationProvider = require("./notification-provider");
const axios = require("axios");
const { DOWN, UP } = require("../../src/util");

class Mezon extends NotificationProvider {
    name = "mezon";

    /**
     * @inheritdoc
     */
    async send(notification, msg, monitorJSON = null, heartbeatJSON = null) {
        const okMsg = "Sent Successfully.";

        // Without a heartbeat, this is the test button or an expiring certificate or domain
        let title = "Uptime Kuma";
        let body = msg;
        if (monitorJSON && heartbeatJSON?.status === DOWN) {
            title = `🔴 ${monitorJSON.name} is down`;
            body = heartbeatJSON.msg || msg;
        } else if (monitorJSON && heartbeatJSON?.status === UP) {
            title = `🟢 ${monitorJSON.name} is up`;
            body = heartbeatJSON.msg || msg;
        }

        // Mezon does not post a message over 4000 bytes, so the body is cut
        let text = `${title}\n${body.slice(0, 500)}`;
        const marks = [{ type: "b", s: 0, e: title.length }];

        const address = this.extractAddress(monitorJSON);
        if (address) {
            text += `\n${address}`;
            if (/^https?:\/\//.test(address)) {
                marks.push({ type: "lk", s: text.length - address.length, e: text.length });
            }
        }

        try {
            await axios.post(
                notification.mezonWebhookURL.trim(),
                { type: "hook", message: { t: text, mk: marks } },
                this.getAxiosConfigWithProxy({})
            );
            return okMsg;
        } catch (error) {
            this.throwGeneralAxiosError(error);
        }
    }
}

module.exports = Mezon;
