const { describe, test } = require("node:test");
const assert = require("node:assert");
const http = require("node:http");

const Webhook = require("../../../server/notification-providers/webhook");

/**
 * Start a throwaway HTTP server that records the raw request body.
 * @returns {Promise<{url: string, received: Promise<{rawBody: string, headers: object}>, close: () => Promise<void>}>} server handle
 */
async function captureServer() {
    let resolveReceived;
    const received = new Promise((resolve) => {
        resolveReceived = resolve;
    });
    const server = http.createServer((req, res) => {
        const chunks = [];
        req.on("data", (chunk) => chunks.push(chunk));
        req.on("end", () => {
            res.statusCode = 200;
            res.end("OK");
            resolveReceived({
                rawBody: Buffer.concat(chunks).toString("utf8"),
                headers: req.headers,
            });
        });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    return {
        url: `http://127.0.0.1:${server.address().port}/hook`,
        received,
        close: () => new Promise((resolve) => server.close(resolve)),
    };
}

describe("Webhook notification provider", () => {
    test("custom body is sent exactly as rendered, not double-encoded (#3778)", async () => {
        const { url, received, close } = await captureServer();
        try {
            const msg = "[Monitor] [Down] PING host\n\n--- ping statistics ---\n10 packets transmitted, 0 received";
            const result = await new Webhook().send(
                {
                    webhookURL: url,
                    httpMethod: "post",
                    webhookContentType: "custom",
                    webhookCustomBody: '{\n    "text": "{{ msg }}"\n}',
                    webhookAdditionalHeaders: JSON.stringify({ "Content-Type": "application/json" }),
                },
                msg,
                { name: "Monitor", type: "ping", hostname: "host" },
                { status: 0 }
            );
            assert.strictEqual(result, "Sent Successfully.");
            const { rawBody } = await received;
            // Exactly the rendered template: the multiline msg stays literal.
            // Before the fix, axios' default transformRequest JSON.stringify-ed
            // this string a second time, so receivers got a quoted string
            // ("{ \"text\": \"...\\n...\" }") instead of the rendered body.
            assert.strictEqual(rawBody, `{\n    "text": "${msg}"\n}`);
            assert.notStrictEqual(rawBody, JSON.stringify(rawBody));
        } finally {
            await close();
        }
    });

    test("custom body with a JSON-escaped msg stays valid JSON", async () => {
        const { url, received, close } = await captureServer();
        try {
            const msg = 'line one\nline "two"';
            await new Webhook().send(
                {
                    webhookURL: url,
                    httpMethod: "post",
                    webhookContentType: "custom",
                    webhookCustomBody: '{"text": {{ msg | json }}}',
                    webhookAdditionalHeaders: JSON.stringify({ "Content-Type": "application/json" }),
                },
                msg,
                null,
                null
            );
            const { rawBody } = await received;
            assert.deepStrictEqual(JSON.parse(rawBody), { text: msg });
        } finally {
            await close();
        }
    });

    test("non-JSON custom body is sent verbatim", async () => {
        const { url, received, close } = await captureServer();
        try {
            await new Webhook().send(
                {
                    webhookURL: url,
                    httpMethod: "post",
                    webhookContentType: "custom",
                    webhookCustomBody: "alert: {{ msg }}",
                    webhookAdditionalHeaders: JSON.stringify({ "Content-Type": "text/plain" }),
                },
                "it is down",
                null,
                null
            );
            const { rawBody, headers } = await received;
            assert.strictEqual(rawBody, "alert: it is down");
            assert.strictEqual(headers["content-type"], "text/plain");
        } finally {
            await close();
        }
    });

    test("preset JSON body is still encoded as JSON", async () => {
        const { url, received, close } = await captureServer();
        try {
            await new Webhook().send(
                {
                    webhookURL: url,
                    httpMethod: "post",
                    webhookContentType: "json",
                },
                "it is down",
                { name: "Monitor" },
                { status: 0 }
            );
            const { rawBody } = await received;
            assert.deepStrictEqual(JSON.parse(rawBody), {
                heartbeat: { status: 0 },
                monitor: { name: "Monitor" },
                msg: "it is down",
            });
        } finally {
            await close();
        }
    });
});
