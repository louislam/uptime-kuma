const { describe, test, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert");
const axios = require("axios");

const Prowl = require("../../../server/notification-providers/prowl");
const { DOWN, UP } = require("../../../src/util");

const KEY = "0123456789abcdef0123456789abcdef01234567";
const KEY2 = "89abcdef0123456789abcdef0123456789abcdef";

describe("Prowl notification provider", () => {
    const monitor = { id: 7, name: "Website", type: "http", url: "https://example.com" };
    const heartbeat = {
        status: DOWN,
        msg: "Connection timed out",
        timezone: "UTC",
        localDateTime: "2026-12-13 12:00:00",
    };
    let post;
    let provider;

    /**
     * Makes axios.post answer like Prowl does when every key is accepted.
     * @returns {void}
     */
    function prowlAccepts() {
        post = mock.method(axios, "post", async (url, body) => ({
            status: 200,
            data: { notifications: body.apikeys.map((apikey) => ({ apikey, status: "sent" })) },
        }));
    }

    beforeEach(() => {
        prowlAccepts();
        provider = new Prowl();
        mock.method(provider, "getAxiosConfigWithProxy", (config) => ({ ...config, proxy: false }));
        // No Primary Base URL is set, so no monitor link is added
        mock.method(provider, "primaryBaseURL", async () => null);
    });

    afterEach(() => mock.restoreAll());

    test("sends a DOWN event with high priority", async () => {
        const result = await provider.send({ prowlApiKey: KEY }, "Alert", monitor, heartbeat);

        assert.strictEqual(provider.name, "prowl");
        assert.strictEqual(result, "Sent Successfully.");
        assert.strictEqual(post.mock.callCount(), 1);
        const [url, body, config] = post.mock.calls[0].arguments;
        assert.strictEqual(url, "https://api.prowl.app/2/add");
        assert.strictEqual(config.headers["Content-Type"], "application/json");
        assert.strictEqual(config.proxy, false);
        assert.deepStrictEqual(body, {
            apikeys: [KEY],
            application: "Uptime Kuma",
            event: "🔴 Website is down",
            description: "Connection timed out\nTime (UTC): 2026-12-13 12:00:00",
            priority: "high",
        });
    });

    test("sends an UP event with the chosen priority", async () => {
        await provider.send({ prowlApiKey: KEY, prowlUpPriority: "moderate" }, "Alert", monitor, {
            ...heartbeat,
            status: UP,
            msg: "200 - OK",
        });

        const body = post.mock.calls[0].arguments[1];
        assert.strictEqual(body.event, "✅ Website is up");
        assert.strictEqual(body.priority, "moderate");
    });

    test("falls back to the default priority for an unknown value", async () => {
        await provider.send({ prowlApiKey: KEY, prowlDownPriority: "2" }, "Alert", monitor, heartbeat);

        assert.strictEqual(post.mock.calls[0].arguments[1].priority, "high");
    });

    test("sends the test message with normal priority", async () => {
        await provider.send({ prowlApiKey: KEY, prowlDownPriority: "emergency" }, "Uptime Kuma Testing", null, null);

        const body = post.mock.calls[0].arguments[1];
        assert.strictEqual(body.event, "Uptime Kuma");
        assert.strictEqual(body.description, "Uptime Kuma Testing");
        assert.strictEqual(body.priority, "normal");
    });

    test("sends certificate expiry with the monitor name as event", async () => {
        await provider.send({ prowlApiKey: KEY }, "Certificate expires in 7 days", monitor, null);

        const body = post.mock.calls[0].arguments[1];
        assert.strictEqual(body.event, "Website");
        assert.strictEqual(body.description, "Certificate expires in 7 days");
        assert.strictEqual(body.priority, "normal");
    });

    test("adds a link to the monitor when a Primary Base URL is set", async () => {
        mock.method(provider, "primaryBaseURL", async () => "https://status.example.com");

        await provider.send({ prowlApiKey: KEY }, "Alert", monitor, heartbeat);

        assert.strictEqual(post.mock.calls[0].arguments[1].url, "https://status.example.com/dashboard/7");
    });

    test("accepts several keys separated by commas or spaces", async () => {
        await provider.send({ prowlApiKey: ` ${KEY}, ${KEY2}\n` }, "Alert", monitor, heartbeat);

        assert.deepStrictEqual(post.mock.calls[0].arguments[1].apikeys, [KEY, KEY2]);
    });

    test("fails without calling Prowl when no key is set", async () => {
        await assert.rejects(provider.send({ prowlApiKey: " " }, "Alert", monitor, heartbeat), {
            message: "Prowl API key is missing",
        });
        assert.strictEqual(post.mock.callCount(), 0);
    });

    test("fails when Prowl rejects one of the keys", async () => {
        post.mock.mockImplementation(async () => ({
            status: 200,
            data: {
                notifications: [
                    { apikey: KEY, status: "sent" },
                    { apikey: KEY2, status: "error", error: "invalid_api_key" },
                ],
            },
        }));

        await assert.rejects(provider.send({ prowlApiKey: `${KEY},${KEY2}` }, "Alert", monitor, heartbeat), {
            message: "Prowl did not deliver to 1 of 2 API keys (invalid_api_key)",
        });
    });

    test("includes Prowl's error in the message when the request fails", async () => {
        post.mock.mockImplementation(async () => {
            const error = new Error("Request failed with status code 401");
            error.response = {
                status: 401,
                data: { code: "invalid_api_key", title: "Invalid apikey." },
            };
            throw error;
        });

        await assert.rejects(provider.send({ prowlApiKey: KEY }, "Alert", monitor, heartbeat), (error) => {
            assert.match(error.message, /HTTP 401/);
            assert.match(error.message, /invalid_api_key/);
            return true;
        });
    });
});
