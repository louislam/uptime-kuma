const NotificationProvider = require("./notification-provider");
const axios = require("axios");
const Crypto = require("crypto");
const { DOWN, UP } = require("../../src/util");

class Feishu extends NotificationProvider {
    name = "Feishu";

    /**
     * @inheritdoc
     */
    async send(notification, msg, monitorJSON = null, heartbeatJSON = null) {
        const okMsg = "Sent Successfully.";

        try {
            let config = this.getAxiosConfigWithProxy({});
            if (heartbeatJSON == null) {
                let testdata = {
                    msg_type: "text",
                    content: {
                        text: msg,
                    },
                };
                await this.sendPayload(notification, testdata, config);
                return okMsg;
            }

            if (heartbeatJSON["status"] === DOWN) {
                let downdata = {
                    msg_type: "interactive",
                    card: {
                        config: {
                            update_multi: false,
                            wide_screen_mode: true,
                        },
                        header: {
                            title: {
                                tag: "plain_text",
                                content: "UptimeKuma Alert: [Down] " + monitorJSON["name"],
                            },
                            template: "red",
                        },
                        elements: [
                            {
                                tag: "div",
                                text: {
                                    tag: "lark_md",
                                    content: getContent(heartbeatJSON),
                                },
                            },
                        ],
                    },
                };
                await this.sendPayload(notification, downdata, config);
                return okMsg;
            }

            if (heartbeatJSON["status"] === UP) {
                let updata = {
                    msg_type: "interactive",
                    card: {
                        config: {
                            update_multi: false,
                            wide_screen_mode: true,
                        },
                        header: {
                            title: {
                                tag: "plain_text",
                                content: "UptimeKuma Alert: [UP] " + monitorJSON["name"],
                            },
                            template: "green",
                        },
                        elements: [
                            {
                                tag: "div",
                                text: {
                                    tag: "lark_md",
                                    content: getContent(heartbeatJSON),
                                },
                            },
                        ],
                    },
                };
                await this.sendPayload(notification, updata, config);
                return okMsg;
            }
        } catch (error) {
            this.throwGeneralAxiosError(error);
        }
    }

    /**
     * Send a payload to the Feishu webhook, signing it when a signing secret is configured.
     * @param {BeanModel} notification Notification to send
     * @param {object} payload Request payload
     * @param {object} config Axios config
     * @returns {Promise<void>} Resolves when the webhook accepts the payload
     * @throws {Error} If Feishu returns an error
     */
    async sendPayload(notification, payload, config) {
        if (notification.feishuSecret) {
            const timestamp = Math.floor(Date.now() / 1000).toString();
            payload.timestamp = timestamp;
            payload.sign = Crypto.createHmac("sha256", `${timestamp}\n${notification.feishuSecret}`)
                .update("")
                .digest("base64");
        }

        const result = await axios.post(notification.feishuWebHookUrl, payload, config);
        if (result.data?.code !== undefined && Number(result.data.code) !== 0) {
            throw new Error(`Feishu webhook error (code=${result.data.code}): ${result.data.msg ?? "Unknown error"}`);
        }
    }
}

/**
 * Get content
 * @param {?object} heartbeatJSON Heartbeat details (For Up/Down only)
 * @returns {string} Return Successful Message
 */
function getContent(heartbeatJSON) {
    return [
        "**Message**: " + heartbeatJSON["msg"],
        "**Ping**: " + (heartbeatJSON["ping"] == null ? "N/A" : heartbeatJSON["ping"] + " ms"),
        `**Time (${heartbeatJSON["timezone"]})**: ${heartbeatJSON["localDateTime"]}`,
    ].join("\n");
}

module.exports = Feishu;
