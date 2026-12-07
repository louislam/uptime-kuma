const { describe, test, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert");
const axios = require("axios");

const Kudosity = require("../../../server/notification-providers/kudosity");

describe("Kudosity notification provider", () => {
    let requests;

    beforeEach(() => {
        requests = [];
        mock.method(axios, "post", async (url, data, config) => {
            requests.push({ url, data, config });
            return { status: 200, data: { id: "a1b2c3", status: "pending" } };
        });
    });

    afterEach(() => mock.restoreAll());

    const notification = {
        kudosityApiKey: "test-key",
        kudositySender: " 61400000001 ",
        kudosityRecipient: "+61 400 000 000",
    };

    test("send() posts to /v2/sms with the API key in x-api-key", async () => {
        const result = await new Kudosity().send(notification, "[Shop] [🔴 Down] timeout");

        assert.strictEqual(result, "Sent Successfully.");
        assert.strictEqual(requests.length, 1);
        assert.strictEqual(requests[0].url, "https://api.transmitmessage.com/v2/sms");
        assert.deepStrictEqual(requests[0].data, {
            recipient: "61400000000",
            sender: "61400000001",
            message: "[Shop] [🔴 Down] timeout",
        });
        assert.strictEqual(requests[0].config.headers["x-api-key"], "test-key");
        assert.strictEqual(requests[0].config.headers.Authorization, undefined);
        assert.match(requests[0].config.headers["User-Agent"], /^uptime-kuma-kudosity\//);
    });

    test("send() sends one request per recipient and removes duplicates", async () => {
        await new Kudosity().send(
            { ...notification, kudosityRecipient: "61400000000, 0061400000000; 61400000002" },
            "Test"
        );
        assert.deepStrictEqual(
            requests.map((r) => r.data.recipient),
            ["61400000000", "61400000002"]
        );
    });

    test("send() reports the HTTP status when the API key is rejected", async () => {
        mock.method(axios, "post", async () => {
            const error = new Error("Request failed with status code 401");
            error.response = { status: 401, statusText: "Unauthorized", data: "" };
            throw error;
        });
        await assert.rejects(new Kudosity().send(notification, "Test"), /HTTP 401 Unauthorized/);
    });

    test("send() rejects the whole request when one recipient is invalid", async () => {
        await assert.rejects(
            new Kudosity().send({ ...notification, kudosityRecipient: "61400000000, 6140" }, "Test"),
            /Invalid recipient phone number\(s\): 6140\./
        );
        assert.strictEqual(requests.length, 0);
    });

    test("send() removes the Australian 0011 international prefix", async () => {
        await new Kudosity().send({ ...notification, kudosityRecipient: "0011 61 400 000 000" }, "Test");
        assert.deepStrictEqual(
            requests.map((r) => r.data.recipient),
            ["61400000000"]
        );
    });

    test("send() throws when no valid number is given", async () => {
        await assert.rejects(
            new Kudosity().send({ ...notification, kudosityRecipient: " , ; " }, "Test"),
            /No valid recipient/
        );
        assert.strictEqual(requests.length, 0);
    });
});
