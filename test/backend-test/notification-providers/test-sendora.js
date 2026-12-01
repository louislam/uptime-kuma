const { describe, test, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert");
const axios = require("axios");

const Sendora = require("../../../server/notification-providers/sendora");
const { DOWN, UP } = require("../../../src/util");

describe("Sendora notification provider", () => {
    const notification = {
        sendoraServerKey: "sk_" + "a".repeat(40),
        sendoraFromEmail: " alerts@example.com ",
        sendoraFromName: "Uptime Kuma",
        sendoraToEmail: "ops@example.com, oncall@example.com",
        sendoraCcEmail: "lead@example.com",
        sendoraBccEmail: "",
    };
    const monitor = { name: "Website", url: "https://example.com/" };
    const heartbeat = {
        status: DOWN,
        msg: "Connection timed out",
        timezone: "Europe/Stockholm",
        localDateTime: "2026-12-01 12:00:00",
    };
    let post;

    beforeEach(() => {
        post = mock.method(axios, "post", async () => ({
            status: 200,
            data: { messageId: "5f432ffd-c005-499b-aa3a-5b8a088ea20e", status: "accepted", test: false },
        }));
    });

    afterEach(() => mock.restoreAll());

    test("send() posts a DOWN alert to the API with the server key", async () => {
        const provider = new Sendora();
        const proxyConfig = mock.method(provider, "getAxiosConfigWithProxy", (config) => ({ ...config, proxy: false }));
        const msg = "[Website] [🔴 Down] Connection timed out";
        const result = await provider.send(notification, msg, monitor, heartbeat);

        assert.strictEqual(provider.name, "Sendora");
        assert.strictEqual(result, "Sent Successfully.");
        assert.strictEqual(post.mock.callCount(), 1);
        const [url, body, config] = post.mock.calls[0].arguments;
        assert.strictEqual(url, "https://api.sendora.se/v1/email");
        assert.deepStrictEqual(config.headers, {
            Authorization: "Bearer " + notification.sendoraServerKey,
            "Content-Type": "application/json",
        });
        assert.strictEqual(proxyConfig.mock.callCount(), 1);
        assert.strictEqual(config.proxy, false);
        assert.deepStrictEqual(body, {
            from: { email: "alerts@example.com", name: "Uptime Kuma" },
            to: ["ops@example.com", "oncall@example.com"],
            cc: ["lead@example.com"],
            bcc: [],
            subject: msg,
            text: `${msg}\nTime (Europe/Stockholm): 2026-12-01 12:00:00`,
        });
    });

    for (const msg of [
        "Sendora Testing",
        "[Website][https://expired.badssl.com/] server certificate *.badssl.com will expire in 6 days",
        "Domain name example.com will expire in 20 days",
    ]) {
        test(`send() uses the message as subject and body for "${msg}"`, async () => {
            await new Sendora().send(notification, msg);
            const body = post.mock.calls[0].arguments[1];
            assert.strictEqual(body.subject, msg);
            assert.strictEqual(body.text, msg);
            assert.strictEqual(Object.hasOwn(body, "html"), false);
        });
    }

    test("send() renders a custom subject and HTML body for UP and DOWN alerts", async () => {
        const custom = {
            ...notification,
            customSubject: "{{ name }} is {{ status }}",
            customBody: "<p>{{ msg }}</p>",
            htmlBody: true,
        };
        await new Sendora().send(custom, "[Website] [✅ Up] 200 - OK", monitor, { ...heartbeat, status: UP });
        const body = post.mock.calls[0].arguments[1];
        assert.strictEqual(body.subject, "Website is ✅ Up");
        assert.strictEqual(body.html, "<p>[Website] [✅ Up] 200 - OK</p>");
        assert.strictEqual(Object.hasOwn(body, "text"), false);
    });

    test("send() leaves expiry alerts untemplated", async () => {
        const custom = { ...notification, customSubject: "{{ name }}", customBody: "{{ status }}", htmlBody: true };
        const msg = "Domain name example.com will expire in 20 days";
        await new Sendora().send(custom, msg);
        const body = post.mock.calls[0].arguments[1];
        assert.strictEqual(body.subject, msg);
        assert.strictEqual(body.text, msg);
    });

    test("send() sends a bare address when the From Name is blank", async () => {
        for (const sendoraFromName of [undefined, "", "   "]) {
            await new Sendora().send({ ...notification, sendoraFromName }, "Sendora Testing");
        }
        for (const call of post.mock.calls) {
            assert.strictEqual(call.arguments[1].from, "alerts@example.com");
        }
    });

    test("send() drops empty entries from the address lists", async () => {
        await new Sendora().send(
            {
                ...notification,
                sendoraToEmail: " ops@example.com,, oncall@example.com, ",
                sendoraCcEmail: undefined,
                sendoraBccEmail: "audit@example.com",
            },
            "Sendora Testing"
        );
        const body = post.mock.calls[0].arguments[1];
        assert.deepStrictEqual(body.to, ["ops@example.com", "oncall@example.com"]);
        assert.deepStrictEqual(body.cc, []);
        assert.deepStrictEqual(body.bcc, ["audit@example.com"]);
    });

    test("send() shortens a subject to 998 code units and keeps the full message in the body", async () => {
        const long = "x".repeat(1200);
        const emojiAtCut = "y".repeat(997) + "🔴" + "z";
        await new Sendora().send(notification, long);
        await new Sendora().send(notification, emojiAtCut);

        const [first, second] = post.mock.calls.map((call) => call.arguments[1]);
        assert.strictEqual(first.subject, "x".repeat(998));
        assert.strictEqual(first.text, long);
        assert.strictEqual(second.subject, "y".repeat(997));
        assert.strictEqual(second.text, emojiAtCut);
    });

    test("send() says so when a test server accepted the email", async () => {
        post.mock.mockImplementation(async () => ({
            status: 200,
            data: { messageId: "5f432ffd-c005-499b-aa3a-5b8a088ea20e", status: "accepted", test: true },
        }));
        const result = await new Sendora().send(notification, "Sendora Testing");
        assert.strictEqual(result, "Accepted by a Sendora test server, which delivers no email.");
    });

    test("send() surfaces Sendora's error code and message", async () => {
        post.mock.mockImplementation(async () => {
            throw new axios.AxiosError("Request failed with status code 422", "ERR_BAD_REQUEST", undefined, undefined, {
                status: 422,
                data: {
                    error: "from_domain_not_verified",
                    message: "The domain of the from address is not a verified sending domain.",
                },
            });
        });
        await assert.rejects(
            new Sendora().send(notification, "Sendora Testing"),
            /HTTP 422.*from_domain_not_verified.*not a verified sending domain/
        );
    });
});
