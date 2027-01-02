const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const axios = require("axios");
const EchoNotify = require("../../../server/notification-providers/echonotify");
const { UP, DOWN } = require("../../../src/util");

const cfg = { echoNotifyPushId: "sample-only", echoNotifySigningKey: "41".repeat(32) };
const mon = { id: 8, name: '站点 "status" 💬' };
const examples = [
    ["test", "Echo Testing", null, null],
    ["down", "Unreachable", mon, { status: DOWN, msg: 'Service "unavailable"\n🔥' }],
    ["up", "OK", mon, { status: UP, msg: "200 - OK" }],
    ["certificate expiry", "[Site][https://example.org] SSL certificate example.org will expire in 7 days", null, null],
    ["domain expiry", "Domain name example.org will expire in 7 days", null, null],
];
for (const [label, msg, monitor, beat] of examples) {
    test(label + " via EchoNotify", async (t) => {
        const captured = [];
        t.mock.method(axios, "post", async (url, data, config) => {
            captured.push({ url, data, config });
            return { status: 200, data: { code: 200, result: { message_id: "mock", status: "queued" } } };
        });
        await new EchoNotify().send(cfg, msg, monitor, beat);
        assert.equal(captured.length, 1);
        const first = captured[0];
        assert.equal(first.url, "https://echo.dorimu.cn/push/sample-only");
        const json = JSON.parse(first.data);
        assert.equal(json.title, beat ? (beat.status === DOWN ? "🔴 Down · " : "✅ Up · ") + mon.name : "Uptime Kuma");
        assert.equal(json.topic, monitor ? "kuma-8" : undefined);
        assert.equal(json.content, beat ? beat.msg : msg);
        const headers = first.config.headers;
        assert.equal(headers["Content-Type"], "application/json");
        assert.ok(Math.abs(Date.now() / 1000 - Number(headers["X-Timestamp"])) < 5);
        const hex = createHmac("sha256", "A".repeat(32))
            .update(headers["X-Timestamp"] + ".")
            .update(first.data)
            .digest("hex");
        assert.equal(headers["X-Signature-256"], "sha256=" + hex);
    });
}
test("unsigned request handles Unicode limits and does not include signature headers", async (t) => {
    t.mock.method(axios, "post", async (url, data, opts) => {
        assert.equal(opts.headers["X-Signature-256"], undefined);
        assert.equal(opts.headers["X-Timestamp"], undefined);
        const json = JSON.parse(data);
        assert.equal(json.content, "🦀".repeat(4000));
        assert.equal(json.title, "🍎".repeat(120));
        return { data: { code: 200, result: { message_id: "ok" } } };
    });
    await new EchoNotify().send({ echoNotifyPushId: "test" }, "🦀".repeat(5000), { name: "🍎".repeat(140) });
});
test("reject missing ID, full URL and malformed signing key before sending", async (t) => {
    const http = t.mock.method(axios, "post", async () => {
        throw Error("unexpected network request");
    });
    for (const echoNotifyPushId of ["", "   ", "https://example.org/push/demo"]) {
        await assert.rejects(new EchoNotify().send({ echoNotifyPushId }, "test"), /Push ID/);
    }
    await assert.rejects(
        new EchoNotify().send({ ...cfg, echoNotifySigningKey: "z".repeat(64) }, "test"),
        /64 hexadecimal/
    );
    assert.equal(http.mock.calls.length, 0);
});
test("reject malformed success and API-level failures", async (t) => {
    const responses = [{ code: 403 }, { code: 200 }, "<html>Error</html>"];
    t.mock.method(axios, "post", async () => ({ status: 200, data: responses.shift() }));
    for (const expected of [/code 403/, /Could not confirm/, /Could not confirm/]) {
        await assert.rejects(new EchoNotify().send(cfg, "test"), expected);
    }
});
for (const status of [401, 403, 429, 500, null]) {
    test("no retry or sensitive text in " + (status || "network") + " error", async (t) => {
        const http = t.mock.method(axios, "post", async () => {
            throw Object.assign(Error("sample-only"), {
                response: status ? { status, data: "sample-only" } : undefined,
            });
        });
        await assert.rejects(new EchoNotify().send(cfg, "test"), (err) => {
            assert.doesNotMatch(err.message, /sample-only|41414141/);
            assert.match(err.message, status ? new RegExp(String(status)) : /Could not reach/);
            return true;
        });
        assert.equal(http.mock.calls.length, 1);
    });
}
