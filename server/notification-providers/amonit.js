const NotificationProvider = require("./notification-provider");
const axios = require("axios");

class Amonit extends NotificationProvider {
    name = "Amonit";

    /**
     * @inheritdoc
     */
    async send(notification, msg, monitorJSON = null, heartbeatJSON = null) {
        const okMsg = "Sent Successfully.";

        // Amonit opens one alert per monitor ID on DOWN and resolves it on UP.
        // Without a monitor and heartbeat (test button, certificate and domain expiry), it reads the message.
        const data = {
            heartbeat: heartbeatJSON,
            monitor: monitorJSON,
            msg,
        };

        try {
            await axios.post(notification.amonitIntegrationURL.trim(), data, this.getAxiosConfigWithProxy({}));
            return okMsg;
        } catch (error) {
            this.throwGeneralAxiosError(error);
        }
    }
}

module.exports = Amonit;
