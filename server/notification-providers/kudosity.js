const NotificationProvider = require("./notification-provider");
const axios = require("axios");

class Kudosity extends NotificationProvider {
    name = "kudosity";

    /**
     * @inheritdoc
     */
    async send(notification, msg, monitorJSON = null, heartbeatJSON = null) {
        const okMsg = "Sent Successfully.";
        const url = "https://api.transmitmessage.com/v2/sms";

        const recipients = this.parseRecipients(notification.kudosityRecipient);
        if (recipients.length === 0) {
            throw new Error("No valid recipient phone number was provided.");
        }

        try {
            let config = {
                headers: {
                    // Kudosity V2 API key, sent as-is (no "Bearer" prefix).
                    "x-api-key": notification.kudosityApiKey,
                    "Content-Type": "application/json",
                    Accept: "application/json",
                    "User-Agent": "uptime-kuma-kudosity/1.0 (+https://uptime.kuma.pet)",
                },
                timeout: 10000,
            };
            config = this.getAxiosConfigWithProxy(config);

            // POST /v2/sms takes one recipient per request.
            for (const recipient of recipients) {
                const data = {
                    recipient: recipient,
                    sender: (notification.kudositySender || "").trim(),
                    message: msg,
                };
                await axios.post(url, data, config);
            }

            return okMsg;
        } catch (error) {
            this.throwGeneralAxiosError(error);
        }
    }

    /**
     * Turn the recipient field into a list of numbers in international format
     * (digits only, no + or 00), which is the format the Kudosity API expects.
     * @param {string} value Numbers separated by comma, semicolon or newline; spaces inside a number are ignored
     * @returns {string[]} Unique, normalized numbers
     */
    parseRecipients(value) {
        const numbers = (value || "")
            .split(/[,;\n]+/)
            .map((number) => number.replace(/\D/g, "").replace(/^00/, ""))
            .filter((number) => number.length >= 7 && number.length <= 15);
        return [...new Set(numbers)];
    }
}

module.exports = Kudosity;
