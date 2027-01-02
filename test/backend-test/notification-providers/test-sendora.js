const { describe, test, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert");
const axios = require("axios");

const Sendora = require("../../../server/notification-providers/sendora");
const { DOWN } = require("../../../src/util");

describe("Sendora notification provider", () => {
    let calls;

    beforeEach(() => {
        calls = [];
        mock.method(axios, "post", async (url, data, config) => {
            calls.push({ url, data, config });
            return { status: 200, data: {} };
        });
    });

    afterEach(() => mock.restoreAll());

    const notification = (extra) => ({
        sendoraServerKey: "server-key",
        sendoraFromEmail: "alerts@example.com",
        sendoraFromName: "Uptime Kuma",
        sendoraToEmail: "a@example.com, b@example.com",
        ...extra,
    });
    const monitor = { name: "Website", type: "http", url: "https://example.com" };
    const heartbeat = { status: DOWN, timezone: "UTC", localDateTime: "2026-12-02 08:00:00" };

    test("sends the alert to the Sendora API", async () => {
        const msg = "[Website] [🔴 Down] timeout";
        const result = await new Sendora().send(
            notification({ sendoraCcEmail: "c@example.com" }),
            msg,
            monitor,
            heartbeat
        );

        assert.strictEqual(result, "Sent Successfully.");
        assert.strictEqual(calls.length, 1);
        assert.strictEqual(calls[0].url, "https://api.sendora.se/v1/email");
        assert.strictEqual(calls[0].config.headers.Authorization, "Bearer server-key");
        assert.deepStrictEqual(calls[0].data, {
            from: { email: "alerts@example.com", name: "Uptime Kuma" },
            to: ["a@example.com", "b@example.com"],
            cc: ["c@example.com"],
            bcc: [],
            subject: msg,
            text: `${msg}\nTime (UTC): 2026-12-02 08:00:00`,
        });
    });

    test("renders custom subject and HTML body", async () => {
        await new Sendora().send(
            notification({
                customSubject: "{{ name }} is {{ status }}",
                customBody: "<b>{{ msg }}</b>",
                htmlBody: true,
            }),
            "[Website] [🔴 Down] timeout",
            monitor,
            heartbeat
        );

        assert.strictEqual(calls[0].data.subject, "Website is 🔴 Down");
        assert.strictEqual(calls[0].data.html, "<b>[Website] [🔴 Down] timeout</b>");
        assert.strictEqual(calls[0].data.text, undefined);
    });

    test("renders custom subject for the test notification and expiry alerts", async () => {
        const custom = notification({ customSubject: "Alert: {{ msg }}" });
        await new Sendora().send(custom, "Sendora Testing");
        await new Sendora().send(custom, "Domain name example.com will expire in 20 days");

        assert.deepStrictEqual(
            calls.map((call) => call.data.subject),
            ["Alert: Sendora Testing", "Alert: Domain name example.com will expire in 20 days"]
        );
    });

    test("sends only the address when From Name is empty", async () => {
        await new Sendora().send(notification({ sendoraFromName: "" }), "Sendora Testing");

        assert.strictEqual(calls[0].data.from, "alerts@example.com");
    });

    test("ignores empty entries in the address lists", async () => {
        await new Sendora().send(notification({ sendoraToEmail: "a@example.com,, b@example.com," }), "Sendora Testing");

        assert.deepStrictEqual(calls[0].data.to, ["a@example.com", "b@example.com"]);
    });

    test("cuts the subject at 998 characters", async () => {
        const msg = "x".repeat(1000);
        await new Sendora().send(notification(), msg);

        assert.strictEqual(calls[0].data.subject, "x".repeat(998));
        assert.strictEqual(calls[0].data.text, msg);
    });

    test("leaves no half emoji where it cuts the subject", async () => {
        await new Sendora().send(notification(), "x".repeat(997) + "🔴 Down");
        await new Sendora().send(notification(), "x".repeat(996) + "🔴 Down");

        assert.deepStrictEqual(
            calls.map((call) => call.data.subject),
            ["x".repeat(997), "x".repeat(996) + "🔴"]
        );
    });

    test("reports Sendora API errors", async () => {
        mock.restoreAll();
        mock.method(axios, "post", async () => {
            const error = new Error("Request failed with status code 422");
            error.response = { status: 422, data: { error: "from_domain_not_verified" } };
            throw error;
        });

        await assert.rejects(new Sendora().send(notification(), "Sendora Testing"), /from_domain_not_verified/);
    });
});
