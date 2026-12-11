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

        const { recipients, invalid } = this.parseRecipients(notification.kudosityRecipient);
        if (invalid.length > 0) {
            // Fail loudly rather than skip a number: a skipped recipient would never get the alert.
            throw new Error(
                `Invalid recipient phone number(s): ${invalid.join(", ")}. Use international format, for example 61400000000.`
            );
        }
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
     * (digits only, no + or international prefix), which is the format the Kudosity API expects.
     * @param {string} value Numbers separated by comma, semicolon or newline; spaces inside a number are ignored
     * @returns {{recipients: string[], invalid: string[]}} Unique normalized numbers, and the entries that are not valid numbers
     */
    parseRecipients(value) {
        const recipients = [];
        const invalid = [];
        for (const entry of (value || "").split(/[,;\n]+/)) {
            const raw = entry.trim();
            if (raw === "") {
                continue;
            }
            // Remove spaces and punctuation, then an international dialling prefix:
            // "0011" (Australia) or "00" (most other countries). A leading "+" is removed with the punctuation.
            const number = raw.replace(/\D/g, "").replace(/^0011/, "").replace(/^00/, "");
            if (/^\d{7,15}$/.test(number)) {
                if (!recipients.includes(number)) {
                    recipients.push(number);
                }
            } else {
                invalid.push(raw);
            }
        }
        return { recipients, invalid };
    }
}

module.exports = Kudosity;
