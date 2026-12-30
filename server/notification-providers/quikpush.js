const NotificationProvider = require("./notification-provider");
const axios = require("axios");
const { DOWN, UP } = require("../../src/util");

class QuikPush extends NotificationProvider {
    name = "QuikPush";

    /**
     * @inheritdoc
     */
    async send(notification, msg, monitorJSON = null, heartbeatJSON = null) {
        const accessToken = notification.quikpushApiKey;

        // Without a heartbeat, this is the test button or an expiring certificate or domain
        const data = { title: "Uptime Kuma", message: msg, timestamp: Date.now().toString() };
        const body = { data: data, wait: false };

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
                `https://api.quikpu.sh/v1/messages`,
                body,
                this.getAxiosConfigWithProxy({
                    headers: { Authorization: `Bearer ${accessToken}` },
                })
            );

            const okMsg = "Sent Successfully.";
            return okMsg;
        } catch (error) {
            this.throwGeneralAxiosError(error);
        }
    }
}

module.exports = QuikPush;
