const NotificationProvider = require("./notification-provider");
const axios = require("axios");

class FarazSMS extends NotificationProvider {
    name = "farazsms";

    /**
     * @inheritdoc
     */
    async send(notification, msg, monitorJSON = null, heartbeatJSON = null) {
        const okMsg = "Sent Successfully.";
        const url = "https://api.iranpayamak.com/ws/v1/sms/simple";

        try {
            const apiKey = (notification.farazsmsApiKey || "").trim();
            if (!apiKey) {
                throw new Error("Faraz SMS API Key is required.");
            }

            const lineNumber = (notification.farazsmsLineNumber || "").trim();
            if (!lineNumber) {
                throw new Error("Faraz SMS Line Number is required.");
            }

            const recipients = this.parseRecipients(notification.farazsmsRecipients);
            if (recipients.length === 0) {
                throw new Error("No valid recipient numbers provided.");
            }

            const config = {
                headers: {
                    "Api-Key": apiKey,
                    "Content-Type": "application/json",
                    "Accept": "application/json",
                },
            };

            const data = {
                text: msg,
                recipients,
                line_number: lineNumber,
                number_format: "english",
            };

            const response = await axios.post(url, data, config);

            if (response.data && response.data.status && response.data.status !== "success") {
                const detail = response.data.message || response.data.error || response.data.status;
                throw new Error(`Faraz SMS rejected the message: ${detail}`);
            }

            return okMsg;
        } catch (error) {
            this.throwGeneralAxiosError(error);
        }
    }

    /**
     * Parse recipient mobile numbers separated by comma, semicolon, or newline.
     * Converts Persian and Arabic-Indic digits to ASCII digits and deduplicates entries.
     * @param {string} value Raw recipient numbers string
     * @returns {string[]} Unique normalized recipient numbers
     */
    parseRecipients(value) {
        const numbers = (value || "")
            .split(/[,;\n]+/)
            .map((number) =>
                number
                    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
                    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
                    .replace(/[\s-]+/g, "")
                    .trim()
            )
            .filter((number) => /^\+?\d{7,15}$/.test(number));

        return [ ...new Set(numbers) ];
    }
}

module.exports = FarazSMS;
