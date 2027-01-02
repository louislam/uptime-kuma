const { createHmac } = require("node:crypto");
const axios = require("axios");
const NotificationProvider = require("./notification-provider");
const { UP, DOWN } = require("../../src/util");

class EchoNotify extends NotificationProvider {
    name = "echonotify";

    /**
     * @inheritdoc
     */
    async send(notification, msg, monitorJSON = null, heartbeatJSON = null) {
        const pushId = notification.echoNotifyPushId?.trim();
        const secret = notification.echoNotifySigningKey?.trim();

        if (!pushId || !/^[a-zA-Z0-9_-]+$/.test(pushId)) {
            throw new Error("Enter only the Push ID shown in Channel Management.");
        }
        if (secret && !/^[0-9a-f]{64}$/i.test(secret)) {
            throw new Error("The signing key must contain 64 hexadecimal characters (0–9, A–F or a–f).");
        }

        const name = monitorJSON?.name?.trim() || "Uptime Kuma";
        let title = name;
        if (heartbeatJSON?.status === DOWN) {
            title = `🔴 Down · ${name}`;
        } else if (heartbeatJSON?.status === UP) {
            title = `✅ Up · ${name}`;
        }

        // Expiry events can arrive as a message alone, just like the test button.
        const content = heartbeatJSON?.msg?.trim() || msg?.trim() || title;
        const body = JSON.stringify({
            title: Array.from(title).slice(0, 120).join(""),
            content: Array.from(content).slice(0, 4000).join(""),
            topic: monitorJSON?.id ? `kuma-${monitorJSON.id}` : undefined,
        });
        const headers = { "Content-Type": "application/json" };
        if (secret) {
            const timestamp = String(Math.floor(Date.now() / 1000));
            const signature = createHmac("sha256", Buffer.from(secret, "hex"))
                .update(`${timestamp}.${body}`)
                .digest("hex");
            headers["X-Timestamp"] = timestamp;
            headers["X-Signature-256"] = `sha256=${signature}`;
        }

        const config = this.getAxiosConfigWithProxy({ headers, timeout: 10000, maxRedirects: 0 });
        let response;
        try {
            response = await axios.post(`https://echo.dorimu.cn/push/${pushId}`, body, config);
        } catch (error) {
            // The URL contains the Push ID. Keep request details out of errors and logs.
            const status = error.response?.status;
            if (status === 401 || status === 403) {
                throw new Error(
                    `EchoNotify rejected the request (HTTP ${status}). Check the Push ID, signing key and server clock.`
                );
            }
            if (status === 429) {
                throw new Error("EchoNotify rate limit reached (HTTP 429). Try again later.");
            }
            throw new Error(status ? `EchoNotify request failed (HTTP ${status}).` : "Could not reach EchoNotify.");
        }

        const data = response.data;
        if (data?.code !== 200 || !data.result?.message_id) {
            const code = Number.isInteger(data?.code) ? ` (code ${data.code})` : "";
            throw new Error(
                `Could not confirm that EchoNotify received the message${code}. Check the message list before retrying.`
            );
        }
        return "EchoNotify accepted the notification.";
    }
}

module.exports = EchoNotify;
