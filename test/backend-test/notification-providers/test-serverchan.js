const { describe, test, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert");
const axios = require("axios");

const ServerChan = require("../../../server/notification-providers/serverchan");
const { UP, DOWN } = require("../../../src/util");

describe("ServerChan notification provider", () => {
    let requests;

    beforeEach(() => {
        requests = [];
        mock.method(axios, "post", async (url, data, config) => {
            requests.push({ url, data, config });
            return { status: 200, data: { code: 0, message: "ok", data: {} } };
        });
    });

    afterEach(() => mock.restoreAll());

    test("send() routes ServerChan Max SendKey with exact case preserved", async () => {
        const sendKey = "scx-12345-AbCdEfGhIjKlMnOpQrStUvWx";
        const result = await new ServerChan().send(
            { serverChanSendKey: sendKey },
            "Service is down",
            { name: "Web" },
            { status: DOWN }
        );

        assert.strictEqual(result, "Sent Successfully.");
        assert.strictEqual(requests.length, 1);
        assert.strictEqual(requests[0].url, `https://12345.max.ft07.com/${sendKey}.send`);
        assert.deepStrictEqual(requests[0].data, {
            title: "UptimeKuma Monitor Down Web",
            desp: "Service is down",
        });
    });

    test("send() trims whitespace around ServerChan Max SendKey", async () => {
        const sendKey = "scx-12345-AbCdEfGhIjKlMnOpQrStUvWx";
        await new ServerChan().send({ serverChanSendKey: `  ${sendKey}\n` }, "Test message");

        assert.strictEqual(requests.length, 1);
        assert.strictEqual(requests[0].url, `https://12345.max.ft07.com/${sendKey}.send`);
        assert.deepStrictEqual(requests[0].data, {
            title: "UptimeKuma Message",
            desp: "Test message",
        });
    });

    test("send() supports 20-digit UID for ServerChan Max SendKey", async () => {
        const sendKey = "scx-12345678901234567890-AbCdEf";
        await new ServerChan().send({ serverChanSendKey: sendKey }, "OK", { name: "API" }, { status: UP });

        assert.strictEqual(requests.length, 1);
        assert.strictEqual(requests[0].url, `https://12345678901234567890.max.ft07.com/${sendKey}.send`);
        assert.deepStrictEqual(requests[0].data, {
            title: "UptimeKuma Monitor Up API",
            desp: "OK",
        });
    });

    test("send() routes ServerChan 3 SendKey to push.ft07.com", async () => {
        const sendKey = "sctp12345tAbCdEf";
        const result = await new ServerChan().send({ serverChanSendKey: ` ${sendKey} ` }, "Hello SC3");

        assert.strictEqual(result, "Sent Successfully.");
        assert.strictEqual(requests.length, 1);
        assert.strictEqual(requests[0].url, `https://12345.push.ft07.com/send/${sendKey}.send`);
        assert.deepStrictEqual(requests[0].data, {
            title: "UptimeKuma Message",
            desp: "Hello SC3",
        });
    });

    test("send() routes ServerChan Turbo SendKey to sctapi.ftqq.com", async () => {
        const sendKey = "SCT12345TAbCdEf";
        const result = await new ServerChan().send({ serverChanSendKey: sendKey }, "Hello Turbo");

        assert.strictEqual(result, "Sent Successfully.");
        assert.strictEqual(requests.length, 1);
        assert.strictEqual(requests[0].url, `https://sctapi.ftqq.com/${sendKey}.send`);
        assert.deepStrictEqual(requests[0].data, {
            title: "UptimeKuma Message",
            desp: "Hello Turbo",
        });
    });

    test("send() rejects invalid ServerChan Max SendKeys without fallback or key leak", async () => {
        const invalidKeys = ["scx-0-abc", "scx-abc-def", "scx-1-", "scx-1", "scx-123456789012345678901-abc"];

        for (const invalidKey of invalidKeys) {
            await assert.rejects(new ServerChan().send({ serverChanSendKey: invalidKey }, "Test"), (err) => {
                assert.match(err.message, /Invalid ServerChan Max SendKey/i);
                assert.ok(!err.message.includes(invalidKey), "Error message must not leak SendKey");
                assert.ok(!err.message.includes("sctapi.ftqq.com"), "Error message must not mention fallback URL");
                return true;
            });
        }

        assert.strictEqual(requests.length, 0);
    });

    test("send() rejects invalid ServerChan 3 SendKeys without fallback or key leak", async () => {
        const invalidKeys = ["sctp", "sctpabc", "sctp12345"];

        for (const invalidKey of invalidKeys) {
            await assert.rejects(new ServerChan().send({ serverChanSendKey: invalidKey }, "Test"), (err) => {
                assert.match(err.message, /Invalid ServerChan 3 SendKey/i);
                assert.ok(!err.message.includes(invalidKey), "Error message must not leak SendKey");
                return true;
            });
        }

        assert.strictEqual(requests.length, 0);
    });

    test("send() rejects empty or missing SendKey", async () => {
        for (const emptyKey of ["", "   ", null, undefined]) {
            await assert.rejects(
                new ServerChan().send({ serverChanSendKey: emptyKey }, "Test"),
                /SendKey is required/i
            );
        }

        assert.strictEqual(requests.length, 0);
    });

    test("send() redacts SendKey if an upstream Axios error echoes it", async () => {
        const sendKey = "scx-12345-AbCdEfGhIjKlMnOpQrStUvWx";
        mock.restoreAll();
        mock.method(axios, "post", async () => {
            throw new Error(`Request to https://12345.max.ft07.com/${sendKey}.send failed`);
        });

        await assert.rejects(new ServerChan().send({ serverChanSendKey: sendKey }, "Test"), (err) => {
            assert.ok(!err.message.includes(sendKey), "Error message must not leak SendKey");
            assert.match(err.message, /\[REDACTED\]/);
            return true;
        });
    });
});
