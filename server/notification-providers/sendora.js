const NotificationProvider = require("./notification-provider");
const axios = require("axios");

class Sendora extends NotificationProvider {
    name = "Sendora";

    /**
     * @inheritdoc
     */
    async send(notification, msg, monitorJSON = null, heartbeatJSON = null) {
        const okMsg = "Sent Successfully.";

        // default values in case the user does not want to template
        let subject = msg;
        let body = msg;
        let useHTMLBody = false;
        if (heartbeatJSON) {
            body = `${msg}\nTime (${heartbeatJSON["timezone"]}): ${heartbeatJSON["localDateTime"]}`;
        }
        const customSubject = notification.customSubject?.trim() || "";
        const customBody = notification.customBody?.trim() || "";
        if (customSubject !== "") {
            subject = await this.renderTemplate(customSubject, msg, monitorJSON, heartbeatJSON);
        }
        if (customBody !== "") {
            useHTMLBody = notification.htmlBody || false;
            body = await this.renderTemplate(customBody, msg, monitorJSON, heartbeatJSON);
        }

        const fromEmail = notification.sendoraFromEmail?.trim();
        const fromName = notification.sendoraFromName?.trim();
        const data = {
            from: fromName ? { email: fromEmail, name: fromName } : fromEmail,
            to: this.parseAddresses(notification.sendoraToEmail),
            cc: this.parseAddresses(notification.sendoraCcEmail),
            bcc: this.parseAddresses(notification.sendoraBccEmail),
            // Sendora rejects a subject longer than 998 characters. The cut may leave half an emoji, which goes too
            subject: subject.slice(0, 998).replace(/[\uD800-\uDBFF]$/, ""),
            [useHTMLBody ? "html" : "text"]: body,
        };

        try {
            const config = this.getAxiosConfigWithProxy({
                headers: {
                    Authorization: `Bearer ${notification.sendoraServerKey}`,
                    "Content-Type": "application/json",
                },
            });
            await axios.post("https://api.sendora.se/v1/email", data, config);
            return okMsg;
        } catch (error) {
            this.throwGeneralAxiosError(error);
        }
    }

    /**
     * Splits a comma-separated list of e-mail addresses
     * @param {?string} value Addresses separated by commas
     * @returns {string[]} The trimmed addresses, without empty entries
     */
    parseAddresses(value) {
        if (!value) {
            return [];
        }
        return value
            .split(",")
            .map((address) => address.trim())
            .filter((address) => address !== "");
    }
}

module.exports = Sendora;
