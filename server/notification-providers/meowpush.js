const axios = require("axios");
const NotificationProvider = require("./notification-provider");

class MeowPush extends NotificationProvider {
    name = "meowpush";

    /**
     * @inheritdoc
     */
    async send(notification, msg, monitorJSON = null) {
        const key = notification.meowpushKey?.trim();
        if (!/^mpap[0-9a-hjkmnp-tv-z]{26}$/.test(key || "")) {
            throw new Error("A valid MeowPush application push key is required");
        }
        const group = notification.meowpushGroup?.trim();
        if (group && Array.from(group).length > 64) {
            throw new Error("MeowPush group must be at most 64 characters");
        }

        // Test messages and expiry events may have no heartbeat.
        const payload = {
            key,
            title: Array.from(monitorJSON?.name || "Uptime Kuma")
                .slice(0, 256)
                .join(""),
            body: Array.from(msg).slice(0, 4000).join(""),
            ...(group && { group }),
        };
        const config = this.getAxiosConfigWithProxy({ maxRedirects: 0, timeout: 10000 });
        let data;
        try {
            ({ data } = await axios.post("https://send.meowpush.com/", payload, config));
        } catch (error) {
            // Responses can contain device keys. Never include the raw response in a toast or log.
            this.throwGeneralAxiosError({
                message: "MeowPush request failed",
                code: error.code,
                response: { status: error.response?.status },
            });
        }
        if (!Number.isInteger(data?.accepted) || !Number.isInteger(data?.failed)) {
            throw new Error("Invalid MeowPush response");
        }
        if (data.accepted < 1 || data.failed !== 0) {
            throw new Error(`MeowPush: ${data.accepted} accepted, ${data.failed} failed`);
        }
        return "Sent Successfully.";
    }
}

module.exports = MeowPush;
