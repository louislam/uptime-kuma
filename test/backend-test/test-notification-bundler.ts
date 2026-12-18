import { afterEach, describe, test } from "node:test";
import assert from "node:assert";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
    NotificationBundler,
    MAX_DEBOUNCE_SECONDS,
    MAX_SUMMARY_LENGTH,
    MAX_DETAIL_LINES,
} = require("../../server/notification-bundler");
const { Notification } = require("../../server/notification");
const Monitor = require("../../server/model/monitor");
const { UptimeKumaServer } = require("../../server/uptime-kuma-server");
const Pushover = require("../../server/notification-providers/pushover");
const Ntfy = require("../../server/notification-providers/ntfy");
const Discord = require("../../server/notification-providers/discord");
const Slack = require("../../server/notification-providers/slack");
const Mattermost = require("../../server/notification-providers/mattermost");
const Telegram = require("../../server/notification-providers/telegram");
const HomeAssistant = require("../../server/notification-providers/home-assistant");
const Webhook = require("../../server/notification-providers/webhook");
const Gotify = require("../../server/notification-providers/gotify");
const Bark = require("../../server/notification-providers/bark");
const { UP, DOWN, PENDING, getMonitorRelativeURL } = require("../../src/util");
const { Settings } = require("../../server/settings");
const { R } = require("redbean-node");
const axios = require("axios");

const originals = {
    sender: NotificationBundler.sender,
    axiosPost: axios.post,
    axiosGet: axios.get,
    settingsGet: Settings.get,
    getNotificationList: Monitor.getNotificationList,
    preparePreloadData: Monitor.preparePreloadData,
    getInstance: UptimeKumaServer.getInstance,
    notificationSend: Notification.send,
    rGetRow: R.getRow,
    rExec: R.exec,
};

afterEach(() => {
    for (const key of Array.from(NotificationBundler.pendingQueues.keys())) {
        NotificationBundler.discard(key);
    }
    NotificationBundler.sender = originals.sender;
    axios.post = originals.axiosPost;
    axios.get = originals.axiosGet;
    Settings.get = originals.settingsGet;
    Monitor.getNotificationList = originals.getNotificationList;
    Monitor.preparePreloadData = originals.preparePreloadData;
    UptimeKumaServer.getInstance = originals.getInstance;
    Notification.send = originals.notificationSend;
    R.getRow = originals.rGetRow;
    R.exec = originals.rExec;
});

const makeMonitor = (id, name) => ({
    id,
    name,
    path: [name],
    pathName: name,
    type: "http",
    url: `https://svc-${id}.example.test`,
    tags: [],
});

const makeHeartbeat = (monitorID, status, msg, time = "2026-12-16 20:00:00") => ({
    monitorID,
    status,
    msg,
    time,
    timezone: "America/New_York",
    timezoneOffset: "-05:00",
    localDateTime: time,
    ping: status === UP ? 12 : null,
});

const makeNotification = (id, debounceSeconds) => ({
    id,
    name: `Notify-${id}`,
    config: JSON.stringify({
        type: "pushover",
        name: `Notify-${id}`,
        debounceSeconds,
    }),
});

describe("NotificationBundler validation", () => {
    test("parseDebounceSeconds validates strict inputs and falls back defensively when non-strict", () => {
        for (const [input, expected] of [
            [undefined, 0],
            [null, 0],
            ["", 0],
            [0, 0],
            ["15", 15],
            [MAX_DEBOUNCE_SECONDS, MAX_DEBOUNCE_SECONDS],
        ]) {
            assert.strictEqual(NotificationBundler.parseDebounceSeconds(input, true), expected);
            assert.strictEqual(NotificationBundler.parseDebounceSeconds(input, false), expected);
        }

        for (const bad of [-1, MAX_DEBOUNCE_SECONDS + 1, 1.5, "abc", Infinity]) {
            assert.throws(() => NotificationBundler.parseDebounceSeconds(bad, true), /whole number/);
        }

        assert.strictEqual(NotificationBundler.parseDebounceSeconds(-10), 0);
        assert.strictEqual(NotificationBundler.parseDebounceSeconds("bad"), 0);
        assert.strictEqual(NotificationBundler.parseDebounceSeconds(99999), MAX_DEBOUNCE_SECONDS);
    });
});

describe("NotificationBundler queue behavior", () => {
    test("passes through immediately when disabled, heartbeatJSON is null, or status is not UP/DOWN", async () => {
        const sent = [];
        NotificationBundler.sender = async (...args) => sent.push(args);

        await NotificationBundler.enqueue(
            makeNotification(1, 0),
            "Immediate",
            makeMonitor(1, "Plex"),
            makeHeartbeat(1, DOWN, "502")
        );
        await NotificationBundler.enqueue(makeNotification(2, 15), "Cert expiring", makeMonitor(1, "Plex"), null);
        await NotificationBundler.enqueue(
            makeNotification(2, 15),
            "Pending beat",
            makeMonitor(1, "Plex"),
            makeHeartbeat(1, PENDING, "Pending")
        );

        assert.strictEqual(sent.length, 3);
        assert.strictEqual(NotificationBundler.pendingQueues.size, 0);
    });

    test("preserves exact original payload for a single monitor and merges multiple monitors with line/length caps", async () => {
        const sent = [];
        NotificationBundler.sender = async (config, msg, monitorJSON, heartbeatJSON) => {
            sent.push({ config, msg, monitorJSON, heartbeatJSON });
        };

        const notif = makeNotification(3, 15);
        const origMonitor = makeMonitor(10, "Sonarr");
        const origHeartbeat = makeHeartbeat(10, DOWN, "ECONNREFUSED");
        await NotificationBundler.enqueue(notif, "[Sonarr] [🔴 Down] ECONNREFUSED", origMonitor, origHeartbeat);
        await NotificationBundler.flush(3);

        assert.strictEqual(sent.length, 1);
        assert.strictEqual(sent[0].monitorJSON, origMonitor);
        assert.strictEqual(sent[0].heartbeatJSON, origHeartbeat);

        // Now enqueue 13 monitors to verify bundling, 10-line cap, and MAX_SUMMARY_LENGTH cap
        sent.length = 0;
        for (let i = 1; i <= 13; i++) {
            await NotificationBundler.enqueue(
                notif,
                `[Svc-${i}] [🔴 Down]`,
                makeMonitor(i, `Service-${i}-${"x".repeat(40)}`),
                makeHeartbeat(i, DOWN, `timeout-${i}-${"y".repeat(50)}`)
            );
        }
        await NotificationBundler.flush(3);

        assert.strictEqual(sent.length, 1);
        assert.match(sent[0].msg, /^\[13 monitors\] \[🔴 Down\]/);
        assert.ok(sent[0].msg.includes(`...and ${13 - MAX_DETAIL_LINES} more`));
        assert.ok(sent[0].msg.length <= MAX_SUMMARY_LENGTH);
        assert.strictEqual(sent[0].monitorJSON.id, null);
        assert.strictEqual(sent[0].monitorJSON.name, "13 monitors");
        assert.strictEqual(sent[0].monitorJSON.pathName, "13 monitors");
        assert.deepStrictEqual(sent[0].monitorJSON.path, ["13 monitors"]);
        assert.strictEqual(getMonitorRelativeURL(sent[0].monitorJSON.id), "/dashboard");
    });

    test("flushes status buckets so the most recent transition always arrives last (DOWN->UP and DOWN->UP->DOWN)", async () => {
        const sent = [];
        NotificationBundler.sender = async (_config, _msg, _m, hb) => sent.push(hb.status);

        const notif = makeNotification(4, 15);

        // Case 1: DOWN -> UP -> should flush DOWN then UP
        await NotificationBundler.enqueue(notif, "down", makeMonitor(1, "A"), makeHeartbeat(1, DOWN, "err"));
        await NotificationBundler.enqueue(notif, "up", makeMonitor(1, "A"), makeHeartbeat(1, UP, "200"));
        await NotificationBundler.flush(4);
        assert.deepStrictEqual(sent, [DOWN, UP]);

        // Case 2: DOWN -> UP -> DOWN -> should flush UP then DOWN (latest state delivered last)
        sent.length = 0;
        await NotificationBundler.enqueue(notif, "down 1", makeMonitor(1, "A"), makeHeartbeat(1, DOWN, "err 1"));
        await NotificationBundler.enqueue(notif, "up", makeMonitor(1, "A"), makeHeartbeat(1, UP, "200"));
        await NotificationBundler.enqueue(notif, "down 2", makeMonitor(1, "A"), makeHeartbeat(1, DOWN, "err 2"));
        await NotificationBundler.flush(4);
        assert.deepStrictEqual(sent, [UP, DOWN]);
    });

    test("normalizes numeric and string queue keys across enqueue, flush, discard, and flushAll", async () => {
        const sent = [];
        NotificationBundler.sender = async (config, msg) => sent.push({ name: config.name, msg });

        await NotificationBundler.enqueue(
            makeNotification(7, 30),
            "msg-7",
            makeMonitor(1, "A"),
            makeHeartbeat(1, DOWN, "err")
        );
        await NotificationBundler.flush("7", { type: "pushover", name: "Updated-7", debounceSeconds: 0 });
        assert.deepStrictEqual(sent, [{ name: "Updated-7", msg: "msg-7" }]);
        assert.strictEqual(NotificationBundler.pendingQueues.size, 0);

        await NotificationBundler.enqueue(
            makeNotification(8, 30),
            "msg-8",
            makeMonitor(2, "B"),
            makeHeartbeat(2, DOWN, "err")
        );
        NotificationBundler.discard("8");
        assert.strictEqual(NotificationBundler.pendingQueues.size, 0);

        await NotificationBundler.enqueue(
            makeNotification(9, 30),
            "msg-9",
            makeMonitor(3, "C"),
            makeHeartbeat(3, DOWN, "err")
        );
        await NotificationBundler.flushAll();
        assert.deepStrictEqual(sent, [
            { name: "Updated-7", msg: "msg-7" },
            { name: "Notify-9", msg: "msg-9" },
        ]);
    });

    test("fixed trailing timer merges arrivals without extending and isolates arrivals during flush", async (t) => {
        t.mock.timers.enable({ apis: ["setTimeout"] });
        const sent = [];
        NotificationBundler.sender = async (_config, msg) => sent.push(msg);

        const notif = makeNotification(10, 10);
        await NotificationBundler.enqueue(notif, "m1", makeMonitor(1, "A"), makeHeartbeat(1, DOWN, "err1"));
        t.mock.timers.tick(6000);
        await NotificationBundler.enqueue(notif, "m2", makeMonitor(2, "B"), makeHeartbeat(2, DOWN, "err2"));

        // Fixed window: fires at t=10s (4s later), not reset to t=16s
        t.mock.timers.tick(4000);
        await new Promise((resolve) => setImmediate(resolve));
        assert.strictEqual(sent.length, 1);
        assert.match(sent[0], /^\[2 monitors\] \[🔴 Down\]/);
        t.mock.timers.reset();

        // Arrivals during an in-flight flush start a fresh batch without loss
        sent.length = 0;
        let releaseFlush;
        let blocked = false;
        NotificationBundler.sender = async (_config, msg) => {
            if (!blocked) {
                blocked = true;
                await new Promise((resolve) => {
                    releaseFlush = resolve;
                });
            }
            sent.push(msg);
        };

        await NotificationBundler.enqueue(notif, "m1", makeMonitor(1, "A"), makeHeartbeat(1, DOWN, "err1"));
        await NotificationBundler.enqueue(notif, "m2", makeMonitor(2, "B"), makeHeartbeat(2, DOWN, "err2"));

        const flushPromise = NotificationBundler.flush(10);
        await NotificationBundler.enqueue(notif, "m3", makeMonitor(3, "C"), makeHeartbeat(3, DOWN, "err3"));
        releaseFlush();
        await flushPromise;

        assert.strictEqual(sent.length, 1);
        assert.strictEqual(NotificationBundler.pendingQueues.size, 1);
        await NotificationBundler.flush(10);
        assert.strictEqual(sent.length, 2);
        assert.strictEqual(sent[1], "m3");
    });
});

describe("NotificationBundler provider compatibility", () => {
    test("formats bundled DOWN and UP payloads cleanly across major providers including Mattermost and Slack", async () => {
        const requests = [];
        axios.post = async (url, data, config) => {
            requests.push({ url, data, config });
            return { status: 200, data: "ok" };
        };
        axios.get = async (url, config) => {
            requests.push({ url, config });
            return { status: 200, data: "ok" };
        };
        Settings.get = async (key) => (key === "primaryBaseURL" ? "https://kuma.example.test" : null);

        const downBundle = NotificationBundler.buildBundledPayload([
            { msg: "a", monitorJSON: makeMonitor(1, "Sonarr"), heartbeatJSON: makeHeartbeat(1, DOWN, "502") },
            { msg: "b", monitorJSON: makeMonitor(2, "Radarr"), heartbeatJSON: makeHeartbeat(2, DOWN, "Timeout") },
        ]);
        const upBundle = NotificationBundler.buildBundledPayload([
            { msg: "a", monitorJSON: makeMonitor(1, "Sonarr"), heartbeatJSON: makeHeartbeat(1, UP, "200 OK") },
            { msg: "b", monitorJSON: makeMonitor(2, "Radarr"), heartbeatJSON: makeHeartbeat(2, UP, "200 OK") },
        ]);

        await new Pushover().send(
            { pushoveruserkey: "u", pushoverapptoken: "t", pushoverpriority: "1", pushoversounds_up: "magic" },
            downBundle.msg,
            downBundle.monitorJSON,
            downBundle.heartbeatJSON
        );
        await new Pushover().send(
            { pushoveruserkey: "u", pushoverapptoken: "t", pushoverpriority: "1", pushoversounds_up: "magic" },
            upBundle.msg,
            upBundle.monitorJSON,
            upBundle.heartbeatJSON
        );
        await new Ntfy().send(
            { ntfyserverurl: "https://ntfy.example.test", ntfytopic: "ops", ntfyAuthenticationMethod: "none" },
            downBundle.msg,
            downBundle.monitorJSON,
            downBundle.heartbeatJSON
        );
        await new Discord().send(
            { discordWebhookUrl: "https://discord.example.test/hook" },
            downBundle.msg,
            downBundle.monitorJSON,
            downBundle.heartbeatJSON
        );
        await new Slack().send(
            { slackwebhookURL: "https://hooks.slack.example.test/hook", slackrichmessage: true },
            downBundle.msg,
            downBundle.monitorJSON,
            downBundle.heartbeatJSON
        );
        await new Mattermost().send(
            { mattermostWebhookUrl: "https://mm.example.test/hook" },
            upBundle.msg,
            upBundle.monitorJSON,
            upBundle.heartbeatJSON
        );
        await new Telegram().send(
            { telegramBotToken: "tok", telegramChatID: "123" },
            downBundle.msg,
            downBundle.monitorJSON,
            downBundle.heartbeatJSON
        );
        await new HomeAssistant().send(
            { homeAssistantUrl: "https://ha.example.test", longLivedAccessToken: "tok", notificationService: "notify" },
            downBundle.msg,
            downBundle.monitorJSON,
            downBundle.heartbeatJSON
        );
        await new Webhook().send(
            { webhookURL: "https://hook.example.test", webhookContentType: "json" },
            downBundle.msg,
            downBundle.monitorJSON,
            downBundle.heartbeatJSON
        );
        await new Gotify().send(
            { gotifyserverurl: "https://gotify.example.test", gotifyapplicationToken: "tok" },
            downBundle.msg,
            downBundle.monitorJSON,
            downBundle.heartbeatJSON
        );
        await new Bark().send(
            { barkEndpoint: "https://bark.example.test/key", apiVersion: "v2" },
            downBundle.msg,
            downBundle.monitorJSON,
            downBundle.heartbeatJSON
        );

        const pushoverDown = requests[0].data;
        const pushoverUp = requests[1].data;
        assert.strictEqual(pushoverDown.priority, "1");
        assert.strictEqual(pushoverUp.sound, "magic");
        assert.strictEqual(requests[2].data.tags[0], "red_circle");

        const slackReq = requests.find((r) => r.url.includes("hooks.slack.example.test"));
        const slackActionUrl = slackReq.data.attachments[0].blocks.find((b) => b.type === "actions").elements[0].url;
        assert.strictEqual(slackActionUrl, "https://kuma.example.test/dashboard");

        const mattermostReq = requests.find((r) => r.url.includes("mm.example.test"));
        const mattermostAttachment = mattermostReq.data.attachments[0];
        assert.strictEqual(mattermostAttachment.title, "2 monitors service went up!");
        assert.strictEqual(mattermostAttachment.fields[0].value, "N/A");
    });
});

describe("Monitor notification integration", () => {
    test("Monitor.sendNotification buffers without blocking and cert notifications bypass debounce", async () => {
        const directSent = [];
        const bufferedSent = [];
        NotificationBundler.sender = async (_config, msg) => bufferedSent.push(msg);
        Notification.send = async (_config, msg) => directSent.push(msg);

        Monitor.preparePreloadData = async () => ({});
        Monitor.getNotificationList = async () => [makeNotification(42, 30)];
        UptimeKumaServer.getInstance = () => ({
            getTimezone: async () => "UTC",
            getTimezoneOffset: async () => "+00:00",
        });
        R.getRow = async () => null;
        R.exec = async () => null;

        const fakeMonitor = {
            id: 50,
            name: "Web App",
            toJSON: () => makeMonitor(50, "Web App"),
        };

        await Monitor.sendNotification(false, fakeMonitor, {
            monitor_id: 50,
            status: DOWN,
            msg: "503",
            time: "2026-12-16 20:00:00",
            toJSONAsync: async () => makeHeartbeat(50, DOWN, "503"),
        });

        assert.strictEqual(bufferedSent.length, 0);
        assert.strictEqual(NotificationBundler.pendingQueues.size, 1);

        await Monitor.prototype.sendCertNotificationByTargetDays.call(fakeMonitor, "example.test", "TLS", 5, 7, [
            makeNotification(42, 30),
        ]);
        assert.strictEqual(directSent.length, 1);
        assert.match(directSent[0], /certificate/i);

        await NotificationBundler.flush(42);
        assert.strictEqual(bufferedSent.length, 1);
    });
});
