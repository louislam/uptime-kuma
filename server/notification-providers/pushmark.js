const NotificationProvider = require("./notification-provider");
const axios = require("axios");
const { DOWN, UP } = require("../../src/util");

class Pushmark extends NotificationProvider {
    name = "Pushmark";

    /**
     * @inheritdoc
     */
    async send(notification, msg, monitorJSON = null, heartbeatJSON = null) {
        const okMsg = "Sent Successfully.";

        // The app copies the whole address of a channel, and its last part is the hash. Accept both.
        const hash = notification.pushmarkChannel.trim().replace(/\/+$/, "").split("/").pop();

        // Without a heartbeat, this is the test button or an expiring certificate or domain
        const data = { title: "Uptime Kuma", message: msg, type: "info" };

        if (monitorJSON && heartbeatJSON?.status === DOWN) {
            data.title = `${monitorJSON.name} is down`;
            data.message = heartbeatJSON.msg || msg;
            data.type = "error";
        } else if (monitorJSON && heartbeatJSON?.status === UP) {
            data.title = `${monitorJSON.name} is up`;
            data.message = heartbeatJSON.msg || msg;
            data.type = "success";
        }

        try {
            await axios.post(
                `https://api.pushmark.app/${encodeURIComponent(hash)}`,
                data,
                this.getAxiosConfigWithProxy({})
            );
            return okMsg;
        } catch (error) {
            this.throwGeneralAxiosError(error);
        }
    }
}

module.exports = Pushmark;
