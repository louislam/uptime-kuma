const { describe, test } = require("node:test");
const assert = require("node:assert");
const Monitor = require("../../server/model/monitor");
const Heartbeat = require("../../server/model/heartbeat");
const { RESPONSE_BODY_LENGTH_DEFAULT } = require("../../src/util");
const { WebSocketMonitorType } = require("../../server/monitor-types/websocket-upgrade");
const { GlobalpingMonitorType } = require("../../server/monitor-types/globalping");

describe("Monitor response saving", () => {
    test("getSaveResponse and getSaveErrorResponse parse booleans", () => {
        const monitor = Object.create(Monitor.prototype);
        monitor.save_response = 1;
        monitor.save_error_response = 0;

        assert.strictEqual(monitor.getSaveResponse(), true);
        assert.strictEqual(monitor.getSaveErrorResponse(), false);
    });

    test("saveResponseData stores and truncates response", async () => {
        const monitor = Object.create(Monitor.prototype);
        monitor.response_max_length = 5;

        const bean = {};
        await monitor.saveResponseData(bean, "abcdef");

        assert.strictEqual(await Heartbeat.decodeResponseValue(bean.response), "abcde... (truncated)");
    });

    test("saveResponseData stringifies objects", async () => {
        const monitor = Object.create(Monitor.prototype);
        monitor.response_max_length = RESPONSE_BODY_LENGTH_DEFAULT;

        const bean = {};
        await monitor.saveResponseData(bean, { ok: true });

        assert.strictEqual(await Heartbeat.decodeResponseValue(bean.response), JSON.stringify({ ok: true }));
    });
});

describe("Monitor OAuth2 Authorization header", () => {
    test("missing token_type defaults to Bearer", () => {
        const monitor = Object.create(Monitor.prototype);
        monitor.oauthAccessToken = { access_token: "example-token", expires_in: 7200 };

        assert.strictEqual(monitor.getOAuth2AuthorizationHeader(), "Bearer example-token");
    });

    test("explicit undefined token_type defaults to Bearer", () => {
        const monitor = Object.create(Monitor.prototype);
        monitor.oauthAccessToken = { token_type: undefined, access_token: "example-token", expires_in: 7200 };

        assert.strictEqual(monitor.getOAuth2AuthorizationHeader(), "Bearer example-token");
    });

    test("empty token_type defaults to Bearer", () => {
        const monitor = Object.create(Monitor.prototype);
        monitor.oauthAccessToken = { token_type: "", access_token: "example-token", expires_in: 7200 };

        assert.strictEqual(monitor.getOAuth2AuthorizationHeader(), "Bearer example-token");
    });

    test("provided Bearer token_type passes through unchanged", () => {
        const monitor = Object.create(Monitor.prototype);
        monitor.oauthAccessToken = { token_type: "Bearer", access_token: "example-token", expires_in: 7200 };

        assert.strictEqual(monitor.getOAuth2AuthorizationHeader(), "Bearer example-token");
    });

    test("non-Bearer token_type passes through unchanged", () => {
        const monitor = Object.create(Monitor.prototype);
        monitor.oauthAccessToken = { token_type: "Basic", access_token: "example-token", expires_in: 7200 };

        assert.strictEqual(monitor.getOAuth2AuthorizationHeader(), "Basic example-token");
    });
});

describe("WebSocket OAuth2 Authorization header", () => {
    test("missing token_type defaults to Bearer", async () => {
        const monitorType = new WebSocketMonitorType();
        const monitor = Object.create(Monitor.prototype);
        monitor.authMethod = "oauth2-cc";
        monitor.oauthAccessToken = { access_token: "example-token", expires_at: Math.floor(Date.now() / 1000) + 3600 };

        const options = await monitorType.buildWsOptions(monitor);

        assert.strictEqual(options.headers.Authorization, "Bearer example-token");
    });

    test("provided Bearer token_type passes through unchanged", async () => {
        const monitorType = new WebSocketMonitorType();
        const monitor = Object.create(Monitor.prototype);
        monitor.authMethod = "oauth2-cc";
        monitor.oauthAccessToken = {
            token_type: "Bearer",
            access_token: "example-token",
            expires_at: Math.floor(Date.now() / 1000) + 3600,
        };

        const options = await monitorType.buildWsOptions(monitor);

        assert.strictEqual(options.headers.Authorization, "Bearer example-token");
    });
});

describe("Globalping OAuth2 Authorization header", () => {
    test("missing token_type defaults to Bearer", async () => {
        const monitorType = new GlobalpingMonitorType("test-agent/1.0");
        const monitor = Object.create(Monitor.prototype);
        monitor.auth_method = "oauth2-cc";
        monitor.oauthAccessToken = { access_token: "example-token", expires_at: Math.floor(Date.now() / 1000) + 3600 };

        const header = await monitorType.getOauth2AuthHeader(monitor);

        assert.deepStrictEqual(header, { Authorization: "Bearer example-token" });
    });

    test("provided Bearer token_type passes through unchanged", async () => {
        const monitorType = new GlobalpingMonitorType("test-agent/1.0");
        const monitor = Object.create(Monitor.prototype);
        monitor.auth_method = "oauth2-cc";
        monitor.oauthAccessToken = {
            token_type: "Bearer",
            access_token: "example-token",
            expires_at: Math.floor(Date.now() / 1000) + 3600,
        };

        const header = await monitorType.getOauth2AuthHeader(monitor);

        assert.deepStrictEqual(header, { Authorization: "Bearer example-token" });
    });
});
