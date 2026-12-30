const { describe, test, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert");
const axios = require("axios");

const SMSC = require("../../../server/notification-providers/smsc");

describe("SMSC notification provider", () => {
    let requestedUrls;

    beforeEach(() => {
        requestedUrls = [];
        mock.method(axios, "get", async (url) => {
            requestedUrls.push(url);
            return { status: 200, data: { id: "1" } };
        });
    });

    afterEach(() => mock.restoreAll());

    test("send() keeps &, #, %, space and + in the login, password, phone and sender", async () => {
        await new SMSC().send(
            {
                smscTranslit: "1",
                smscLogin: "a&b",
                smscPassword: "p#1 %2",
                smscToNumber: "+420777123456",
                smscSenderName: "R&D",
            },
            "[R&D] Down #5 100%"
        );

        const params = new URL(requestedUrls[0]).searchParams;
        assert.strictEqual(params.get("login"), "a&b");
        assert.strictEqual(params.get("psw"), "p#1 %2");
        assert.strictEqual(params.get("phones"), "+420777123456");
        assert.strictEqual(params.get("sender"), "R&D");
        assert.strictEqual(params.get("mes"), "[R&D] Down #5 100%");
    });
});
