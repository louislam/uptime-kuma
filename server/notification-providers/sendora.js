const NotificationProvider = require("./notification-provider");
const axios = require("axios");

// Sendora refuses a longer subject, as RFC 5322 limits a line to 998 characters
const MAX_SUBJECT_LENGTH = 998;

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
        if ((monitorJSON && heartbeatJSON) || msg.endsWith("Testing")) {
            const customSubject = notification.customSubject?.trim() || "";
            const customBody = notification.customBody?.trim() || "";
            if (customSubject !== "") {
                subject = await this.renderTemplate(customSubject, msg, monitorJSON, heartbeatJSON);
            }
            if (customBody !== "") {
                useHTMLBody = notification.htmlBody || false;
                body = await this.renderTemplate(customBody, msg, monitorJSON, heartbeatJSON);
            }
        }

        const fromEmail = notification.sendoraFromEmail?.trim();
        const fromName = notification.sendoraFromName?.trim();
        const data = {
            from: fromName ? { email: fromEmail, name: fromName } : fromEmail,
            to: this.parseAddresses(notification.sendoraToEmail),
            cc: this.parseAddresses(notification.sendoraCcEmail),
            bcc: this.parseAddresses(notification.sendoraBccEmail),
            subject: this.limitSubject(subject),
            [useHTMLBody ? "html" : "text"]: body,
        };

        try {
            const config = this.getAxiosConfigWithProxy({
                headers: {
                    Authorization: `Bearer ${notification.sendoraServerKey}`,
                    "Content-Type": "application/json",
                },
            });
            const result = await axios.post("https://api.sendora.se/v1/email", data, config);
            if (result.data?.test === true) {
                return "Accepted by a Sendora test server, which delivers no email.";
            }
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

    /**
     * Shortens a subject to the length Sendora accepts
     * @param {string} subject Subject to send
     * @returns {string} The subject, at most 998 UTF-16 code units long
     */
    limitSubject(subject) {
        if (subject.length <= MAX_SUBJECT_LENGTH) {
            return subject;
        }
        const cut = subject.slice(0, MAX_SUBJECT_LENGTH);
        // An emoji takes two code units, so never keep only the first
        return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
    }
}

module.exports = Sendora;
