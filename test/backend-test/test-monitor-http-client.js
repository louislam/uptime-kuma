process.env.UPTIME_KUMA_HIDE_LOG = ["info_db", "info_server", "info_monitor", "warn_monitor", "debug"].join(",");

const { describe, test, before, after } = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const http = require("node:http");
const https = require("node:https");
const zlib = require("node:zlib");
const { R } = require("redbean-node");
const Monitor = require("../../server/model/monitor");
const { Notification } = require("../../server/notification");
const { Prometheus } = require("../../server/prometheus");
const { UP, DOWN, sleep } = require("../../src/util");
const TestDB = require("../mock-testdb");
const { TEST_CERT, TEST_KEY } = require("../tls-test-cert");

const testDb = new TestDB("./data/test-monitor-http-client");

const KEYWORD = "uptime-kuma-test-keyword";
const USER_ID = "monitor-http-client-test-user";

const ENCODERS = {
    identity: (buf) => buf,
    gzip: zlib.gzipSync,
    deflate: zlib.deflateSync,
    br: zlib.brotliCompressSync,
    zstd: zlib.zstdCompressSync,
};

// NTLM test credentials. The NT hash is MD4(UTF-16LE("password")), a well-known value,
// so the mock server does not depend on our own NTLM implementation to verify the client.
const NTLM_USER = "monitor";
const NTLM_DOMAIN = "EXAMPLE";
const NTLM_NT_HASH_OF_PASSWORD = Buffer.from("8846f7eaee8fb117ad06bdd830b7586c", "hex");
const NTLM_MONITOR = {
    auth_method: "ntlm",
    basic_auth_user: NTLM_USER,
    basic_auth_pass: "password",
    authDomain: NTLM_DOMAIN,
    authWorkstation: "WORKSTATION",
};

/**
 * Poll until fn() returns a truthy value.
 * @param {Function} fn polled function
 * @param {number} timeout ms before giving up
 * @param {string} label used in the timeout message
 * @returns {Promise<any>} the truthy value
 */
async function waitFor(fn, timeout, label) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
        const value = await fn();
        if (value) {
            return value;
        }
        await sleep(50);
    }
    throw new Error(`Timed out waiting for: ${label}`);
}

/**
 * Pick the most preferred encoding the client accepts, as a server would. q-values are ignored.
 * @param {string} acceptEncoding Accept-Encoding request header
 * @returns {string} key of ENCODERS
 */
function negotiateEncoding(acceptEncoding = "") {
    const accepted = acceptEncoding.split(",").map((coding) => coding.split(";")[0].trim());
    return ["zstd", "br", "gzip", "deflate"].find((encoding) => accepted.includes(encoding)) ?? "identity";
}

/**
 * Send a JSON body that reports its encoding: the one named in the "encoding" query parameter,
 * or else the one negotiated from the Accept-Encoding header.
 * @param {http.IncomingMessage} req request
 * @param {http.ServerResponse} res response
 * @param {object} body JSON body to send
 * @returns {void}
 */
function sendEncoded(req, res, body) {
    const encoding =
        new URL(req.url, "http://localhost").searchParams.get("encoding") ??
        negotiateEncoding(req.headers["accept-encoding"]);
    const headers = { "Content-Type": "application/json" };
    if (encoding !== "identity") {
        headers["Content-Encoding"] = encoding;
    }
    res.writeHead(200, headers);
    res.end(ENCODERS[encoding](Buffer.from(JSON.stringify({ ...body, encoding }))));
}

/**
 * Read an NTLM security buffer (length + offset) from a message.
 * @param {Buffer} buf NTLM message
 * @param {number} pos position of the security buffer
 * @returns {Buffer} the referenced bytes
 */
function readSecurityBuffer(buf, pos) {
    const length = buf.readUInt16LE(pos);
    const offset = buf.readUInt32LE(pos + 4);
    return buf.subarray(offset, offset + length);
}

/**
 * Build an NTLM type 2 (challenge) message with Unicode strings and target info.
 * @param {Buffer} challenge 8 byte server challenge
 * @returns {string} base64 encoded message
 */
function createType2Message(challenge) {
    const targetName = Buffer.from(NTLM_DOMAIN, "utf16le");
    const targetInfo = Buffer.concat([
        Buffer.from([0x02, 0x00]), // MsvAvNbDomainName
        Buffer.from([targetName.length, 0x00]),
        targetName,
        Buffer.from([0x00, 0x00, 0x00, 0x00]), // MsvAvEOL
    ]);
    const header = Buffer.alloc(48);
    header.write("NTLMSSP\0", 0, "ascii");
    header.writeUInt32LE(2, 8);
    header.writeUInt16LE(targetName.length, 12);
    header.writeUInt16LE(targetName.length, 14);
    header.writeUInt32LE(48, 16);
    header.writeUInt32LE(
        (1 << 0) | // NEGOTIATE_UNICODE
            (1 << 2) | // REQUEST_TARGET
            (1 << 9) | // NEGOTIATE_NTLM
            (1 << 15) | // NEGOTIATE_ALWAYS_SIGN
            (1 << 19) | // NEGOTIATE_EXTENDED_SESSIONSECURITY (NTLMv2)
            (1 << 23), // NEGOTIATE_TARGET_INFO
        20
    );
    challenge.copy(header, 24);
    header.writeUInt16LE(targetInfo.length, 40);
    header.writeUInt16LE(targetInfo.length, 42);
    header.writeUInt32LE(48 + targetName.length, 44);
    return Buffer.concat([header, targetName, targetInfo]).toString("base64");
}

/**
 * Check an NTLM type 3 (authenticate) message against the server challenge.
 * @param {Buffer} msg type 3 message
 * @param {Buffer} challenge server challenge sent in the type 2 message
 * @returns {boolean} whether user, domain and NTLMv2 proof are valid
 */
function isValidType3Message(msg, challenge) {
    const ntResponse = readSecurityBuffer(msg, 20);
    const domain = readSecurityBuffer(msg, 28).toString("utf16le");
    const user = readSecurityBuffer(msg, 36).toString("utf16le");
    if (user !== NTLM_USER || domain !== NTLM_DOMAIN || ntResponse.length <= 16) {
        return false;
    }
    const v2Hash = crypto
        .createHmac("md5", NTLM_NT_HASH_OF_PASSWORD)
        .update(Buffer.from(user.toUpperCase() + domain, "utf16le"))
        .digest();
    const proof = crypto
        .createHmac("md5", v2Hash)
        .update(Buffer.concat([challenge, ntResponse.subarray(16)]))
        .digest();
    return crypto.timingSafeEqual(proof, ntResponse.subarray(0, 16));
}

let server;
let tlsServer;
let baseURL;
let tlsBaseURL;
let io;
const acceptEncodingByPath = new Map();
const ntlmChallenges = new WeakMap();
let ntlmType3Count = 0;

/**
 * Handle a request that requires NTLM authentication.
 * The challenge is bound to the TCP connection, as NTLM requires.
 * @param {http.IncomingMessage} req request
 * @param {http.ServerResponse} res response
 * @returns {void}
 */
function handleNtlm(req, res) {
    const match = /^NTLM (\S+)$/.exec(req.headers.authorization || "");
    const msg = Buffer.from(match?.[1] ?? "", "base64");
    const type = msg.toString("ascii", 0, 8) === "NTLMSSP\0" ? msg.readUInt32LE(8) : 0;
    const challenge = ntlmChallenges.get(req.socket);
    ntlmChallenges.delete(req.socket);
    if (type === 3) {
        ntlmType3Count++;
    }

    if (type === 1) {
        const newChallenge = crypto.randomBytes(8);
        ntlmChallenges.set(req.socket, newChallenge);
        res.writeHead(401, { "WWW-Authenticate": "NTLM " + createType2Message(newChallenge) });
        res.end("challenge");
    } else if (type === 3 && challenge && isValidType3Message(msg, challenge)) {
        sendEncoded(req, res, { status: "authenticated", keyword: KEYWORD });
    } else {
        // No or garbage authorization, wrong credentials, or type 3 on another connection
        // than its type 1. Like IIS, start over with a new NTLM challenge.
        res.writeHead(401, { "WWW-Authenticate": "NTLM" });
        res.end("ntlm authentication failed");
    }
}

/**
 * Create, start and wait for the first heartbeat of an HTTP monitor.
 * @param {object} fields monitor fields
 * @returns {Promise<object>} the first heartbeat
 */
async function runMonitor(fields) {
    const bean = R.dispense("monitor");
    Object.assign(bean, {
        method: "get",
        active: true,
        user_id: USER_ID,
        interval: 60,
        retryInterval: 60,
        maxretries: 0,
        timeout: 10,
        accepted_statuscodes_json: '["200-299"]',
        resendInterval: 0,
        ...fields,
    });
    await R.store(bean);

    const monitor = await R.findOne("monitor", " id = ? ", [bean.id]);
    try {
        await monitor.start(io);
        return await waitFor(
            () => R.findOne("heartbeat", " monitor_id = ? ", [bean.id]),
            10000,
            `heartbeat of ${fields.name}`
        );
    } finally {
        await monitor.stop();
    }
}

describe("HTTP monitor client", () => {
    before(async () => {
        await testDb.create();
        Notification.init();

        Prometheus.prototype.update = () => {};
        Prometheus.prototype.remove = () => {};
        Monitor.sendNotification = async () => {};

        await R.knex("better_auth_user").insert({
            id: USER_ID,
            name: "monitor-http-client-test",
            email: "monitor-http-client-test@noreply.uptime-kuma.internal",
            emailVerified: 1,
            username: "monitor-http-client-test",
            displayUsername: "monitor-http-client-test",
            createdAt: new Date(),
            updatedAt: new Date(),
        });

        io = { to: () => ({ emit: () => {} }), sockets: { adapter: { rooms: new Map() } } };

        const handler = (req, res) => {
            const path = new URL(req.url, "http://localhost").pathname;
            acceptEncodingByPath.set(path, req.headers["accept-encoding"]);
            if (path.startsWith("/ntlm")) {
                handleNtlm(req, res);
            } else if (path === "/forbidden") {
                res.writeHead(403);
                res.end("forbidden");
            } else {
                sendEncoded(req, res, { status: "ok", keyword: KEYWORD });
            }
        };
        server = http.createServer(handler);
        tlsServer = https.createServer({ key: TEST_KEY, cert: TEST_CERT }, handler);
        await Promise.all(
            [server, tlsServer].map((srv) => new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve)))
        );
        baseURL = `http://127.0.0.1:${server.address().port}`;
        tlsBaseURL = `https://127.0.0.1:${tlsServer.address().port}`;
    });

    after(async () => {
        await Promise.all(
            [server, tlsServer].filter(Boolean).map((srv) => {
                srv.closeAllConnections();
                return new Promise((resolve) => srv.close(resolve));
            })
        );
        await testDb.destroy();
    });

    // json-query instead of keyword checks: small zstd/br bodies may be stored as raw literals,
    // so a keyword could be found even in a body that was never decoded
    for (const encoding of Object.keys(ENCODERS)) {
        test(`json-query monitor parses a ${encoding} encoded response`, async () => {
            const path = `/json-query-${encoding}`;
            const heartbeat = await runMonitor({
                name: `json-query-${encoding}`,
                type: "json-query",
                url: `${baseURL}${path}?encoding=${encoding}`,
                jsonPath: "keyword",
                jsonPathOperator: "==",
                expectedValue: KEYWORD,
            });

            assert.strictEqual(heartbeat.status, UP, heartbeat.msg);
            assert.strictEqual(acceptEncodingByPath.get(path), "gzip, compress, deflate, br, zstd");
        });
    }

    test("server negotiates zstd from the default Accept-Encoding", async () => {
        const heartbeat = await runMonitor({
            name: "negotiate-default",
            type: "json-query",
            url: `${baseURL}/negotiate-default`,
            jsonPath: "encoding",
            jsonPathOperator: "==",
            expectedValue: "zstd",
        });

        assert.strictEqual(heartbeat.status, UP, heartbeat.msg);
    });

    test("monitor keeps a custom Accept-Encoding header", async () => {
        const path = "/custom-accept-encoding";
        const heartbeat = await runMonitor({
            name: "custom-accept-encoding",
            type: "json-query",
            url: `${baseURL}${path}`,
            headers: JSON.stringify({ "Accept-Encoding": "gzip" }),
            jsonPath: "encoding",
            jsonPathOperator: "==",
            expectedValue: "gzip",
        });

        assert.strictEqual(heartbeat.status, UP, heartbeat.msg);
        assert.strictEqual(acceptEncodingByPath.get(path), "gzip");
    });

    // HTTPS monitors use a different agent (HttpsCookieAgent), which also has to keep the
    // connection alive between the NTLM messages
    for (const protocol of ["http", "https"]) {
        test(`NTLM monitor completes the handshake over ${protocol} and decodes the response`, async () => {
            const heartbeat = await runMonitor({
                name: `ntlm-${protocol}`,
                type: "json-query",
                url: `${protocol === "https" ? tlsBaseURL : baseURL}/ntlm?encoding=zstd`,
                jsonPath: "status",
                jsonPathOperator: "==",
                expectedValue: "authenticated",
                ignoreTls: 1, // self-signed test certificate
                ...NTLM_MONITOR,
            });

            assert.strictEqual(heartbeat.status, UP, heartbeat.msg);
        });
    }

    test("NTLM monitor is down after one handshake when credentials are wrong", async () => {
        ntlmType3Count = 0;
        const heartbeat = await runMonitor({
            name: "ntlm-wrong-password",
            type: "http",
            url: `${baseURL}/ntlm`,
            ...NTLM_MONITOR,
            basic_auth_pass: "wrong-password",
        });

        assert.strictEqual(heartbeat.status, DOWN);
        assert.match(heartbeat.msg, /status code 401/);
        assert.strictEqual(ntlmType3Count, 1);
    });

    test("NTLM monitor reports the status of a response without NTLM challenge", async () => {
        const heartbeat = await runMonitor({
            name: "ntlm-forbidden",
            type: "http",
            url: `${baseURL}/forbidden`,
            ...NTLM_MONITOR,
        });

        assert.strictEqual(heartbeat.status, DOWN);
        assert.match(heartbeat.msg, /status code 403/);
    });

    test("NTLM monitor reports connection errors", async () => {
        const closedServer = http.createServer();
        await new Promise((resolve) => closedServer.listen(0, "127.0.0.1", resolve));
        const { port } = closedServer.address();
        await new Promise((resolve) => closedServer.close(resolve));

        const heartbeat = await runMonitor({
            name: "ntlm-connection-refused",
            type: "http",
            url: `http://127.0.0.1:${port}/ntlm`,
            ...NTLM_MONITOR,
        });

        assert.strictEqual(heartbeat.status, DOWN);
        assert.match(heartbeat.msg, /ECONNREFUSED/);
    });
});
