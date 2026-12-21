const { describe, test, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert");
const axios = require("axios");

const FarazSMS = require("../../../server/notification-providers/farazsms");

describe("Faraz SMS notification provider", () => {
    let requests;
    let reply;

    beforeEach(() => {
        requests = [];
        reply = { status: "success", data: { id: 12345 } };
        mock.method(axios, "post", async (url, data, config) => {
            requests.push({ url, data, config });
            return { status: 200, data: reply };
        });
    });

    afterEach(() => mock.restoreAll());

    const notification = {
        farazsmsApiKey: "test-api-key-123",
        farazsmsLineNumber: "3000505",
        farazsmsRecipients: "09120000000, 09350000000",
    };

    test("send() posts JSON to the Faraz SMS simple endpoint with Api-Key header", async () => {
        const result = await new FarazSMS().send(notification, "[Service] Down alert");

        assert.strictEqual(result, "Sent Successfully.");
        assert.strictEqual(requests.length, 1);
        assert.strictEqual(requests[0].url, "https://api.iranpayamak.com/ws/v1/sms/simple");
        assert.deepStrictEqual(requests[0].config.headers, {
            "Api-Key": "test-api-key-123",
            "Content-Type": "application/json",
            "Accept": "application/json",
        });
        assert.deepStrictEqual(requests[0].data, {
            text: "[Service] Down alert",
            recipients: [ "09120000000", "09350000000" ],
            line_number: "3000505",
            number_format: "english",
        });
    });

    test("send() throws when the API returns a non-success status", async () => {
        reply = { status: "error", message: "Insufficient credit" };
        await assert.rejects(
            new FarazSMS().send(notification, "Test"),
            /Insufficient credit/
        );
    });

    test("send() throws when axios rejects with an HTTP error", async () => {
        mock.restoreAll();
        mock.method(axios, "post", async () => {
            const err = new Error("Request failed with status code 401");
            err.response = { status: 401, data: { message: "Unauthorized" } };
            throw err;
        });

        await assert.rejects(
            new FarazSMS().send(notification, "Test"),
            /401|Unauthorized/
        );
    });

    test("send() throws when required fields are missing or invalid", async () => {
        await assert.rejects(
            new FarazSMS().send({ ...notification, farazsmsApiKey: "  " }, "Test"),
            /API Key is required/
        );
        await assert.rejects(
            new FarazSMS().send({ ...notification, farazsmsLineNumber: "" }, "Test"),
            /Line Number is required/
        );
        await assert.rejects(
            new FarazSMS().send({ ...notification, farazsmsRecipients: "invalid" }, "Test"),
            /No valid recipient/
        );
    });

    test("parseRecipients() normalizes Persian/Arabic-Indic digits and deduplicates", () => {
        const numbers = new FarazSMS().parseRecipients("۰۹۱۲۰۰۰۰۰۰۰; ٠٩١٢٠٠٠٠٠٠٠\n+98 935-000-0000, abc");
        assert.deepStrictEqual(numbers, [ "09120000000", "+989350000000" ]);
    });
});
