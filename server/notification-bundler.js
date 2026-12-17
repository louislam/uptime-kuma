const { DOWN, UP, log } = require("../src/util");

const MAX_DEBOUNCE_SECONDS = 3600;
const MAX_SUMMARY_LENGTH = 850;
const MAX_DETAIL_LINES = 10;

const cleanText = (text, max) => {
    const normalized = String(text ?? "")
        .replace(/\s+/g, " ")
        .trim();
    return normalized.length <= max ? normalized : normalized.slice(0, max - 3) + "...";
};

/**
 * Buffers per-notification UP/DOWN alerts for a fixed window and merges
 * simultaneous transitions into one summary notification per status.
 */
class NotificationBundler {
    /**
     * Active queues keyed by stringified notification ID (or fallback name)
     * @type {Map<string, {
     *     config: object,
     *     items: Array<{ msg: string, monitorJSON: ?object, heartbeatJSON: object }>,
     *     timer: ReturnType<typeof setTimeout>
     * }>}
     */
    static pendingQueues = new Map();

    /**
     * Optional override for the underlying send function (used in tests)
     * @type {?(notification: object, msg: string, monitorJSON: ?object, heartbeatJSON: ?object) => Promise<string>}
     */
    static sender = null;

    /**
     * Parse and validate debounceSeconds from user input or persisted config
     * @param {unknown} value Raw debounceSeconds value
     * @param {boolean} strict Throw on invalid values when true, otherwise fall back safely
     * @returns {number} Normalized integer in [0, MAX_DEBOUNCE_SECONDS]
     * @throws {Error} When strict is true and value is not an integer in [0, MAX_DEBOUNCE_SECONDS]
     */
    static parseDebounceSeconds(value, strict = false) {
        if (value === undefined || value === null || value === "") {
            return 0;
        }
        const parsed = Number(value);
        if (strict) {
            if (!Number.isInteger(parsed) || parsed < 0 || parsed > MAX_DEBOUNCE_SECONDS) {
                throw new Error(`Debounce window must be a whole number between 0 and ${MAX_DEBOUNCE_SECONDS} seconds`);
            }
            return parsed;
        }
        return Number.isFinite(parsed) && parsed > 0 ? Math.min(Math.floor(parsed), MAX_DEBOUNCE_SECONDS) : 0;
    }

    /**
     * Enqueue a monitor UP/DOWN notification for bundling, or send immediately when disabled.
     * @param {object} notification Notification bean or config object
     * @param {string} msg General alert message
     * @param {?object} monitorJSON Monitor details
     * @param {?object} heartbeatJSON Heartbeat details
     * @returns {Promise<void>}
     */
    static async enqueue(notification, msg, monitorJSON = null, heartbeatJSON = null) {
        const config = typeof notification?.config === "string" ? JSON.parse(notification.config) : notification;
        const debounceSeconds = NotificationBundler.parseDebounceSeconds(config?.debounceSeconds);
        const key = String(notification?.id ?? config?.id ?? notification?.name ?? config?.name ?? "default");
        const status = heartbeatJSON?.status;

        if (debounceSeconds <= 0 || (status !== DOWN && status !== UP)) {
            if (debounceSeconds <= 0 && NotificationBundler.pendingQueues.has(key)) {
                await NotificationBundler.flush(key);
            }
            await NotificationBundler.dispatch(config, msg, monitorJSON, heartbeatJSON);
            return;
        }

        let queue = NotificationBundler.pendingQueues.get(key);
        if (!queue) {
            const timer = setTimeout(() => {
                NotificationBundler.flush(key).catch((e) => {
                    log.error("notification", `Failed to flush bundled notifications for ${key}: ${e.message}`);
                });
            }, debounceSeconds * 1000);
            timer.unref?.();
            queue = {
                config,
                items: [],
                timer,
            };
            NotificationBundler.pendingQueues.set(key, queue);
        } else {
            queue.config = config;
        }

        queue.items.push({
            msg,
            monitorJSON,
            heartbeatJSON,
        });
    }

    /**
     * Flush all pending alerts for a notification key.
     * Removes the queue before awaiting network I/O so new arrivals start a fresh window.
     * @param {string | number} queueKey Notification queue key
     * @param {?object} configOverride Optional updated notification config to use for this flush
     * @returns {Promise<void>}
     */
    static async flush(queueKey, configOverride = null) {
        const key = String(queueKey);
        const queue = NotificationBundler.pendingQueues.get(key);
        if (!queue) {
            return;
        }

        NotificationBundler.pendingQueues.delete(key);
        clearTimeout(queue.timer);

        if (queue.items.length === 0) {
            return;
        }

        const config = configOverride || queue.config;
        // Flush the status with the most recent transition last so the final alert reflects the latest state
        const latestStatus = queue.items[queue.items.length - 1].heartbeatJSON.status;
        const statusOrder = latestStatus === DOWN ? [UP, DOWN] : [DOWN, UP];

        for (const status of statusOrder) {
            const items = queue.items.filter((item) => item.heartbeatJSON.status === status);
            if (items.length === 0) {
                continue;
            }
            const payload = items.length === 1 ? items[0] : NotificationBundler.buildBundledPayload(items);
            await NotificationBundler.dispatch(config, payload.msg, payload.monitorJSON, payload.heartbeatJSON, true);
        }
    }

    /**
     * Discard a pending queue without sending (e.g. when a notification is deleted)
     * @param {string | number} queueKey Notification queue key
     * @returns {void}
     */
    static discard(queueKey) {
        const key = String(queueKey);
        const queue = NotificationBundler.pendingQueues.get(key);
        if (queue) {
            clearTimeout(queue.timer);
            NotificationBundler.pendingQueues.delete(key);
        }
    }

    /**
     * Flush every pending queue (called during graceful server shutdown)
     * @returns {Promise<void>}
     */
    static async flushAll() {
        await Promise.allSettled(
            Array.from(NotificationBundler.pendingQueues.keys(), (key) => NotificationBundler.flush(key))
        );
    }

    /**
     * Build a provider-compatible summary payload for multiple monitors sharing a status
     * @param {Array<{ msg: string, monitorJSON: ?object, heartbeatJSON: object }>} items Bundled alerts
     * @returns {{ msg: string, monitorJSON: object, heartbeatJSON: object }} Summary payload
     */
    static buildBundledPayload(items) {
        const latest = items[items.length - 1].heartbeatJSON;
        const status = latest.status;
        const targetLabel = `${items.length} monitors`;
        const getItemName = (item) =>
            cleanText(item.monitorJSON?.name || `#${item.heartbeatJSON?.monitorID ?? "?"}`, 30);
        const preview = items.slice(0, 3).map(getItemName).join(", ");
        const namesPreview = items.length > 3 ? `${preview} (+${items.length - 3} more)` : preview;
        const header = `[${targetLabel}] [${status === UP ? "✅ Up" : "🔴 Down"}] ${namesPreview}`;

        const lines = items.slice(0, MAX_DETAIL_LINES).map((item) => {
            const name = getItemName(item);
            const err = cleanText(item.heartbeatJSON?.msg, 35);
            return err ? `- ${name}: ${err}` : `- ${name}`;
        });
        if (items.length > MAX_DETAIL_LINES) {
            lines.push(`...and ${items.length - MAX_DETAIL_LINES} more`);
        }

        const detailsText = lines.join("\n");
        let msg = `${header}\n${detailsText}`;
        if (msg.length > MAX_SUMMARY_LENGTH) {
            msg = msg.slice(0, MAX_SUMMARY_LENGTH - 3) + "...";
        }

        return {
            msg,
            monitorJSON: {
                id: null,
                name: targetLabel,
                type: "group",
                path: [targetLabel],
                pathName: targetLabel,
                tags: [],
            },
            heartbeatJSON: {
                monitorID: null,
                status,
                time: latest.time,
                msg: detailsText,
                timezone: latest.timezone,
                timezoneOffset: latest.timezoneOffset,
                localDateTime: latest.localDateTime,
                ping: null,
            },
        };
    }

    /**
     * Invoke the notification sender directly (optionally swallowing and logging errors for timer flushes)
     * @param {object} config Notification config
     * @param {string} msg Alert message
     * @param {?object} monitorJSON Monitor details
     * @param {?object} heartbeatJSON Heartbeat details
     * @param {boolean} safe Catch and log errors instead of rejecting
     * @returns {Promise<void>}
     */
    static async dispatch(config, msg, monitorJSON, heartbeatJSON, safe = false) {
        const send = NotificationBundler.sender || ((...args) => require("./notification").Notification.send(...args));
        if (!safe) {
            await send(config, msg, monitorJSON, heartbeatJSON);
            return;
        }
        try {
            await send(config, msg, monitorJSON, heartbeatJSON);
        } catch (e) {
            log.error("monitor", "Cannot send notification to " + config?.name);
            log.error("monitor", e);
        }
    }
}

module.exports = {
    NotificationBundler,
    MAX_DEBOUNCE_SECONDS,
    MAX_SUMMARY_LENGTH,
    MAX_DETAIL_LINES,
};
