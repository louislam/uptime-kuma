const NotificationProvider = require("./notification-provider");
const axios = require("axios");

class SelfPing extends NotificationProvider {
    name = "selfping";

    /**
     * @inheritdoc
     */
    async send(notification, msg, monitorJSON = null, heartbeatJSON = null) {
        const okMsg = "Sent Successfully.";
        const url = "https://www.selfping.com/api/sms";

        try {
            const config = this.getAxiosConfigWithProxy({
                headers: {
                    Authorization: `Bearer ${notification.selfpingApiKey}`,
                    "User-Agent": "uptime-kuma-selfping/1.0",
                },
            });

            await axios.post(url, { message: msg }, config);

            return okMsg;
        } catch (error) {
            this.throwGeneralAxiosError(error);
        }
    }
}

module.exports = SelfPing;
