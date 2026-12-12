const NotificationProvider = require("./notification-provider");
const axios = require("axios");
const dayjs = require("dayjs");
const { DOWN, UP } = require("../../src/util");

// Discord Message Flags
// @see https://discord.com/developers/docs/resources/message#message-object-message-flags
// This message will not trigger push and desktop notifications
const SUPPRESS_NOTIFICATIONS_FLAG = 1 << 12;
const DEFAULT_AVATAR_URL = "https://github.com/louislam/uptime-kuma/raw/master/public/icon.png";

class Discord extends NotificationProvider {
    name = "discord";
    fieldPrefix = "discord";
    supportsThreads = true;
    supportsSuppressNotifications = true;
    includeEmbedTimestamp = true;

    /**
     * @inheritdoc
     */
    async send(notification, msg, monitorJSON = null, heartbeatJSON = null) {
        const okMsg = "Sent Successfully.";
        const prefix = this.fieldPrefix;

        try {
            let config = this.getAxiosConfigWithProxy({});
            const displayName = notification[`${prefix}Username`] || "Uptime Kuma";
            const webhookUrl = new URL(notification[`${prefix}WebhookUrl`]);
            if (this.supportsThreads && notification.discordChannelType === "postToThread") {
                webhookUrl.searchParams.append("thread_id", notification.threadId);
            }

            // Check if the webhook has an avatar
            let webhookHasAvatar = true;
            try {
                const webhookInfo = await axios.get(webhookUrl.toString(), config);
                webhookHasAvatar = !!webhookInfo.data.avatar;
            } catch (e) {
                // If we can't verify, we assume he has an avatar to avoid forcing the default avatar
                webhookHasAvatar = true;
            }

            const sendPayload = async (payload) => {
                if (!webhookHasAvatar) {
                    payload.avatar_url = DEFAULT_AVATAR_URL;
                }
                if (this.supportsThreads && notification.discordChannelType === "createNewForumPost") {
                    payload.thread_name = notification.postName;
                }
                if (this.supportsSuppressNotifications && notification.discordSuppressNotifications) {
                    payload.flags = SUPPRESS_NOTIFICATIONS_FLAG;
                }
                await axios.post(webhookUrl.toString(), payload, config);
                return okMsg;
            };

            const messageFormat =
                notification[`${prefix}MessageFormat`] ||
                (notification[`${prefix}UseMessageTemplate`] ? "custom" : "normal");
            const messageTemplate = notification[`${prefix}MessageTemplate`]?.trim() || "";
            const prefixMessage = notification[`${prefix}PrefixMessage`];

            // If heartbeatJSON is null, assume we're testing.
            if (heartbeatJSON == null) {
                let content = msg;
                if (messageFormat === "minimalist") {
                    content = "Test: " + msg;
                } else if (messageFormat === "custom" && messageTemplate !== "") {
                    content = await this.renderTemplate(messageTemplate, msg, monitorJSON, heartbeatJSON);
                }
                return await sendPayload({
                    username: displayName,
                    content: content,
                });
            }

            // If heartbeatJSON is not null, we go into the normal alerting loop.
            let addess = this.extractAddress(monitorJSON);

            // Minimalist: status + name only (is down / is up; no "back up" — may be first trigger)
            if (messageFormat === "minimalist") {
                const content =
                    heartbeatJSON["status"] === DOWN
                        ? "🔴 " + monitorJSON["name"] + " is down."
                        : "🟢 " + monitorJSON["name"] + " is up.";
                return await sendPayload({
                    username: displayName,
                    content: content,
                });
            }

            // Custom template: send only content (no embeds)
            if (messageFormat === "custom" && messageTemplate !== "") {
                const content = await this.renderTemplate(messageTemplate, msg, monitorJSON, heartbeatJSON);
                return await sendPayload({
                    username: displayName,
                    content: content,
                });
            }

            const serviceAddressFields =
                !notification.disableUrl && addess
                    ? [
                          {
                              name: monitorJSON["type"] === "push" ? "Service Type" : "Service URL",
                              value: addess,
                          },
                      ]
                    : [];

            if (heartbeatJSON["status"] === DOWN) {
                const wentOfflineTimestamp = dayjs.utc(heartbeatJSON["time"]).unix();

                const embed = {
                    title: "❌ Your service " + monitorJSON["name"] + " went down. ❌",
                    color: 16711680,
                    fields: [
                        {
                            name: "Service Name",
                            value: monitorJSON["name"],
                        },
                        ...serviceAddressFields,
                        {
                            name: "Went Offline",
                            // F for full date/time
                            value: `<t:${wentOfflineTimestamp}:F>`,
                        },
                        {
                            name: `Time (${heartbeatJSON["timezone"]})`,
                            value: heartbeatJSON["localDateTime"],
                        },
                        {
                            name: "Error",
                            value: heartbeatJSON["msg"] == null ? "N/A" : heartbeatJSON["msg"],
                        },
                    ],
                };
                if (this.includeEmbedTimestamp) {
                    embed.timestamp = heartbeatJSON["time"];
                }

                const payload = {
                    username: displayName,
                    embeds: [embed],
                };
                if (prefixMessage) {
                    payload.content = prefixMessage;
                }

                return await sendPayload(payload);
            } else if (heartbeatJSON["status"] === UP) {
                const backOnlineTimestamp = dayjs.utc(heartbeatJSON["time"]).unix();
                let downtimeDuration = null;
                let wentOfflineTimestamp = null;
                if (heartbeatJSON["lastDownTime"]) {
                    wentOfflineTimestamp = dayjs.utc(heartbeatJSON["lastDownTime"]).unix();
                    downtimeDuration = this.formatDuration(backOnlineTimestamp - wentOfflineTimestamp);
                }

                const embed = {
                    title: "✅ Your service " + monitorJSON["name"] + " is up! ✅",
                    color: 65280,
                    fields: [
                        {
                            name: "Service Name",
                            value: monitorJSON["name"],
                        },
                        ...serviceAddressFields,
                        ...(wentOfflineTimestamp
                            ? [
                                  {
                                      name: "Went Offline",
                                      // F for full date/time
                                      value: `<t:${wentOfflineTimestamp}:F>`,
                                  },
                              ]
                            : []),
                        ...(downtimeDuration
                            ? [
                                  {
                                      name: "Downtime Duration",
                                      value: downtimeDuration,
                                  },
                              ]
                            : []),
                        // Show server timezone for parity with the DOWN notification embed
                        {
                            name: `Time (${heartbeatJSON["timezone"]})`,
                            value: heartbeatJSON["localDateTime"],
                        },
                        ...(heartbeatJSON["ping"] != null
                            ? [
                                  {
                                      name: "Ping",
                                      value: heartbeatJSON["ping"] + " ms",
                                  },
                              ]
                            : []),
                    ],
                };
                if (this.includeEmbedTimestamp) {
                    embed.timestamp = heartbeatJSON["time"];
                }

                const payload = {
                    username: displayName,
                    embeds: [embed],
                };
                if (prefixMessage) {
                    payload.content = prefixMessage;
                }

                return await sendPayload(payload);
            }
        } catch (error) {
            this.throwGeneralAxiosError(error);
        }
    }

    /**
     * Format duration as human-readable string (e.g., "1h 23m", "45m 30s")
     * TODO: Update below to `Intl.DurationFormat("en", { style: "short" }).format(duration)` once we are on a newer node version
     * @param {number} timeInSeconds The time in seconds to format a duration for
     * @returns {string} The formatted duration
     */
    formatDuration(timeInSeconds) {
        const hours = Math.floor(timeInSeconds / 3600);
        const minutes = Math.floor((timeInSeconds % 3600) / 60);
        const seconds = timeInSeconds % 60;

        const durationParts = [];
        if (hours > 0) {
            durationParts.push(`${hours}h`);
        }
        if (minutes > 0) {
            durationParts.push(`${minutes}m`);
        }
        if (seconds > 0 && hours === 0) {
            // Only show seconds if less than an hour
            durationParts.push(`${seconds}s`);
        }

        return durationParts.length > 0 ? durationParts.join(" ") : "0s";
    }
}

module.exports = Discord;
