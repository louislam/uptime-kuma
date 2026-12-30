import { describe, test } from "node:test";
import assert from "node:assert";
import { EventEmitter } from "node:events";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { Proxy } = require("../../server/proxy");

// Self-signed certificate for 127.0.0.1, tests only
const TEST_CERT = `-----BEGIN CERTIFICATE-----
MIIDGjCCAgKgAwIBAgIUBDEuoYxCxNILP6rHwaw2Opgn1nYwDQYJKoZIhvcNAQEL
BQAwFDESMBAGA1UEAwwJMTI3LjAuMC4xMB4XDTI2MTAyNDE4MTA0N1oXDTM2MTAy
MTE4MTA0N1owFDESMBAGA1UEAwwJMTI3LjAuMC4xMIIBIjANBgkqhkiG9w0BAQEF
AAOCAQ8AMIIBCgKCAQEAsg0yB6hTl9+/G6quAdQOLT7710xuPoFnnTxiSaEKApuY
Rs+yLg9KcMoiY3eFjdWn4KTfjMy6/Kibm9dbLXYI/5mXIwEDcW85SptFny6SKPVA
mRcX436TxDYkDYWNAxtQROam2C1JLOJOHofPZvo5rkQsYLu+9Px2kWVdU85CmFxL
MbLUyOxaMOjqZtBeTTFY7I0NBW8tOsdhJWhdsEH0Yw9zYwpsvpcO5YQHMFFEHdC+
2E2vKxkuwH7lz+p9K1CG5JTZ8sMdo9y7CicTYSHYTwhnwqJsfltPV/CeqBMpL4IP
qMxNO9VeR79KN/J5/oZvsdFSjT7GaReEAesPjaR0vwIDAQABo2QwYjAdBgNVHQ4E
FgQUghkRk5FifZZdAa1DhBo41vuXmCIwHwYDVR0jBBgwFoAUghkRk5FifZZdAa1D
hBo41vuXmCIwDwYDVR0TAQH/BAUwAwEB/zAPBgNVHREECDAGhwR/AAABMA0GCSqG
SIb3DQEBCwUAA4IBAQBXUy0QPY88+Q2GyI59EfWq0mYRTUVa+Dv0lz+W4V3tBR4b
Cvh0VEZEpuo5uyiRreVOyjTXinRJVDA+xk6XYzTbwqUj9MRkwbVa/qqydBr/Zrwa
rZSDTmzIWSO2RQMOeI8zkK6SND5Lg8K4aWNjmoAJs/t/ZYaINxk2AUotmXM5bKPP
7QnNORbZgqoyse5Ct+7c2L6ngQOiDKiNG8AisAVI91C5v6M/5AVIIAlENtH4V9sy
HEAOA+GcFrb1hlIjbK61ff1nj2ni7HZtSlrK9HRhNTLOtkpkXcQUL3OqSyhVsCnV
vD02OP0l7N8x0j5O4c2YiqbpUsQ6p4LcYYmBCO/T
-----END CERTIFICATE-----`;
const TEST_KEY = `-----BEGIN PRIVATE KEY-----
MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQCyDTIHqFOX378b
qq4B1A4tPvvXTG4+gWedPGJJoQoCm5hGz7IuD0pwyiJjd4WN1afgpN+MzLr8qJub
11stdgj/mZcjAQNxbzlKm0WfLpIo9UCZFxfjfpPENiQNhY0DG1BE5qbYLUks4k4e
h89m+jmuRCxgu770/HaRZV1TzkKYXEsxstTI7Fow6Opm0F5NMVjsjQ0Fby06x2El
aF2wQfRjD3NjCmy+lw7lhAcwUUQd0L7YTa8rGS7AfuXP6n0rUIbklNnywx2j3LsK
JxNhIdhPCGfComx+W09X8J6oEykvgg+ozE071V5Hv0o38nn+hm+x0VKNPsZpF4QB
6w+NpHS/AgMBAAECggEAMnvXUaCCgy9nqlqMl+weUOno0jTTlVlvnX9/hszoX7Dq
TjmZlcG0I6LMeVNsRLjtrp5Q3EU4R2cvJ9K6AXvUNVTBK6Wf6kvU/Lhl1yqHOqG/
PSj1FwXOs/V952+UeesGqWKUr/q3IsjPyYxMXDBapnSh+JODI0dp/vO0sIxtCXG4
tP4R9QkhEhQ+1KmhgQuYVN0NVje/wxE3dCLBgRpNSMBI583/K69IT05pEtkdaLk3
KklZqowdSUmehjdZXG0kDFSkjWLa2bchy/BdiVHGQyxWI3R048WIQ2t2pDQinM1x
MLHoxHb2hNmUCGcKhkJS7GXx1VBL24sdd+P7fgVLEQKBgQDXmTR5E40v3uXC74RN
7umqgUDp5yt/ufiMU5sJ60MXruYh7PpdRJBA5rMtvXw4nT8QWfPElOBb2fH4HFIX
X4lmf5jHGBJ1B+Xo26Of2yDd0cZuX/lva+zOmJkfH0zGRV0ruSubOsDWXgLZk1bC
dK/GfuMSRIbDw9Xzb0bgUUeq3QKBgQDTasWEFjUd/L5XJhAa6XcjGiIWdCJBbUla
0kSAU1cAJpHVYuaNJxyZf20EhmSDQI23JvjKbuf02tPot3RdCX2piScnvUxxcG4G
Pj6MDOpc3rTTqt6oer5aRQH/qbDUCVyMc58h1sL8hbAVd/TsLOODHCjTppB7f2JW
6rzTbWWeSwKBgEY+05rzZNgJDuFhusDNq/Jy5JyRRln6VOIbx3MG5ThNMwwwsy46
TannwM+RYmzrxwVj2YneW+9xZmZJi/Gzngf4YOXVkQXyidVB4uENu3qqg7WorZPB
HUn+7Dz4rMIZDY9WaL/N99CgltsfJ3B6Jl9NLlzgWOxl3UrQoc4qjWg9AoGBAMz1
cvzFxsMGlsTIGs7sTVqTaD6aYedJ+tZ4iH5bzTlRKwpS8i4fn8NT3K2JWIJCH+FS
f9lIwckIKG4xBDd6DwA//dyx0R0coR2eVGbT0pUsNuQJgAiXzliXFAP2T36QgM+M
+9YDbU8AkB+QBrq8HeiqcQ4XKXUAnqaitWLHaL+XAoGAe2xBuTtY9j06N3xOI+BB
Ou1aoTvfAnTcR4EtnZwfrcC2yJScPPc7I6LhS8s2bqv5PqETvyDMZKR4ptpK6+y4
ZxS1xQ23DAuKVk7/lHpiwQAIeWp9WT0ZXCIQEoNUSOqyERB7DiGeIu/dEXaQGMv8
bKYQDvxfHpW3ZVybuKBDgGU=
-----END PRIVATE KEY-----`;

/**
 * Build an HTTP proxy config
 * @param {object} overrides Fields to override
 * @returns {object} Proxy config
 */
function httpProxy(overrides = {}) {
    return { protocol: "http", host: "127.0.0.1", port: 8080, auth: false, ...overrides };
}

/**
 * Track open sockets on a server and return a clean close helper
 * @param {net.Server} server Server to track
 * @returns {() => Promise<void>} Promise-based server closer
 */
function createCloser(server) {
    const sockets = new Set();
    server.on("connection", (socket) => {
        sockets.add(socket);
        socket.on("close", () => sockets.delete(socket));
    });
    return () =>
        new Promise((resolve) => {
            for (const socket of sockets) {
                socket.destroy();
            }
            server.close(() => resolve());
        });
}

/**
 * Start a minimal SOCKS5 server (no authentication, CONNECT to an IPv4 address or a domain name)
 * @param {string} listenHost Host address to bind to
 * @returns {Promise<{server: net.Server, port: number, close: () => Promise<void>}>} Listening server info
 */
async function startSocks5Server(listenHost = "::1") {
    const tracked = new Set();
    const server = net.createServer((client) => {
        tracked.add(client);
        client.on("close", () => tracked.delete(client));
        client.on("error", () => {});
        client.once("data", () => {
            client.write(Buffer.from([5, 0]));
            client.once("data", (request) => {
                const ipv4 = request[3] === 1;
                const host = ipv4 ? request.subarray(4, 8).join(".") : request.subarray(5, 5 + request[4]).toString();
                const port = request.readUInt16BE(ipv4 ? 8 : 5 + request[4]);
                const target = net.connect(port, host, () => {
                    client.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
                    client.pipe(target).pipe(client);
                });
                tracked.add(target);
                target.on("close", () => tracked.delete(target));
                target.on("error", () => client.destroy());
                client.on("error", () => target.destroy());
            });
        });
    });
    await new Promise((resolve) => server.listen(0, listenHost, resolve));
    const { port } = server.address();
    return {
        server,
        port,
        close: () =>
            new Promise((resolve) => {
                for (const socket of tracked) {
                    socket.destroy();
                }
                server.close(() => resolve());
            }),
    };
}

/**
 * Attach an HTTP CONNECT tunnel handler to an HTTP or HTTPS server
 * @param {http.Server | https.Server} server Proxy server instance
 * @returns {{getConnectCount: () => number, close: () => Promise<void>}} Connect counter and server closer
 */
function attachConnectHandler(server) {
    let connectCount = 0;
    const upstreamSockets = new Set();
    const closeServer = createCloser(server);
    server.on("connect", (req, clientSocket, head) => {
        connectCount++;
        const separatorIndex = req.url.lastIndexOf(":");
        const host = req.url.slice(0, separatorIndex).replace(/^\[|\]$/g, "");
        const port = Number(req.url.slice(separatorIndex + 1));
        const upstream = net.connect(port, host, () => {
            clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
            if (head.length > 0) {
                upstream.write(head);
            }
            upstream.pipe(clientSocket);
            clientSocket.pipe(upstream);
        });
        upstreamSockets.add(upstream);
        upstream.on("close", () => upstreamSockets.delete(upstream));
        upstream.on("error", () => clientSocket.destroy());
        clientSocket.on("error", () => upstream.destroy());
    });
    return {
        getConnectCount: () => connectCount,
        close: async () => {
            for (const socket of upstreamSockets) {
                socket.destroy();
            }
            await closeServer();
        },
    };
}

/**
 * Start a local HTTP CONNECT proxy server on 127.0.0.1
 * @returns {Promise<{port: number, getConnectCount: () => number, close: () => Promise<void>}>} Proxy info
 */
async function startHttpConnectProxy() {
    const server = http.createServer();
    const handler = attachConnectHandler(server);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    return {
        port: server.address().port,
        ...handler,
    };
}

/**
 * Start a local self-signed HTTPS CONNECT proxy server on 127.0.0.1
 * @returns {Promise<{port: number, getConnectCount: () => number, close: () => Promise<void>}>} Proxy info
 */
async function startHttpsConnectProxy() {
    const server = https.createServer({ key: TEST_KEY, cert: TEST_CERT });
    const handler = attachConnectHandler(server);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    return {
        port: server.address().port,
        ...handler,
    };
}

/**
 * Start a local self-signed HTTPS target server on 127.0.0.1
 * @returns {Promise<{url: string, port: number, close: () => Promise<void>}>} Target URL, port, and closer
 */
async function startHttpsTarget() {
    const server = https.createServer({ key: TEST_KEY, cert: TEST_CERT }, (_req, res) => {
        res.writeHead(200, { "Content-Type": "text/plain", Connection: "close" });
        res.end("ok");
    });
    const close = createCloser(server);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    return {
        url: `https://127.0.0.1:${port}/`,
        port,
        close,
    };
}

/**
 * GET an HTTP URL through an agent
 * @param {string} url URL to request
 * @param {http.Agent} agent Agent to send the request through
 * @returns {Promise<string>} Response body
 */
function get(url, agent) {
    return new Promise((resolve, reject) => {
        http.get(url, { agent }, (res) => {
            let body = "";
            res.on("data", (chunk) => (body += chunk));
            res.on("end", () => resolve(body));
        }).on("error", reject);
    });
}

/**
 * GET an HTTPS URL through an agent
 * @param {string} url HTTPS URL to request
 * @param {http.Agent} agent Agent to send the request through
 * @returns {Promise<string>} Response body
 */
function getHttps(url, agent) {
    return new Promise((resolve, reject) => {
        https
            .get(url, { agent }, (res) => {
                let body = "";
                res.on("data", (chunk) => (body += chunk));
                res.on("end", () => resolve(body));
            })
            .on("error", reject);
    });
}

describe("Proxy.createAgents()", () => {
    test("creates separate http and https agents for an http proxy", () => {
        const { httpAgent, httpsAgent } = Proxy.createAgents(httpProxy(), {
            httpAgentOptions: {},
            httpsAgentOptions: {},
        });

        assert.ok(httpAgent);
        assert.ok(httpsAgent);
        assert.notStrictEqual(httpAgent, httpsAgent);
    });

    test("passes the proxy credentials to the agent url", () => {
        const { httpAgent } = Proxy.createAgents(httpProxy({ auth: true, username: "user", password: "pass" }), {
            httpAgentOptions: {},
            httpsAgentOptions: {},
        });

        assert.strictEqual(httpAgent.proxy.username, "user");
        assert.strictEqual(httpAgent.proxy.password, "pass");
    });

    test("uses a single agent for socks proxies", () => {
        const { httpAgent, httpsAgent } = Proxy.createAgents(httpProxy({ protocol: "socks5", port: 1080 }), {
            httpAgentOptions: {},
            httpsAgentOptions: { rejectUnauthorized: false },
        });

        assert.ok(httpAgent);
        assert.strictEqual(httpAgent, httpsAgent);
    });

    test("accepts a proxy on an IPv6 address", () => {
        const { httpAgent } = Proxy.createAgents(httpProxy({ host: "::1" }), {
            httpAgentOptions: {},
            httpsAgentOptions: {},
        });

        assert.strictEqual(httpAgent.proxy.hostname, "[::1]");
    });

    test("connects a socks agent to the IPv6 address without brackets", () => {
        for (const host of ["::1", "[::1]"]) {
            const { httpAgent } = Proxy.createAgents(httpProxy({ protocol: "socks5", host, port: 1080 }), {
                httpAgentOptions: {},
                httpsAgentOptions: {},
            });

            assert.strictEqual(httpAgent.proxy.host, "::1", `proxy host ${host}`);
        }
    });

    test("reaches a target through a socks5 proxy on an IPv6 address", async () => {
        const target = http.createServer((req, res) => res.end("ok"));
        const closeTarget = createCloser(target);
        await new Promise((resolve) => target.listen(0, "127.0.0.1", resolve));
        const socks = await startSocks5Server();

        try {
            for (const host of ["::1", "[::1]"]) {
                const { httpAgent } = Proxy.createAgents(httpProxy({ protocol: "socks5", host, port: socks.port }), {
                    httpAgentOptions: {},
                    httpsAgentOptions: {},
                });

                assert.strictEqual(await get(`http://127.0.0.1:${target.address().port}/`, httpAgent), "ok");
            }
        } finally {
            await closeTarget();
            await socks.close();
        }
    });

    test("applies target TLS options over an HTTP CONNECT proxy", async (t) => {
        const target = await startHttpsTarget();
        const proxy = await startHttpConnectProxy();

        try {
            const proxyConfig = httpProxy({ protocol: "http", host: "127.0.0.1", port: proxy.port });

            await t.test("allows self-signed target certificate when rejectUnauthorized is false", async () => {
                const { httpsAgent } = Proxy.createAgents(proxyConfig, {
                    httpAgentOptions: {},
                    httpsAgentOptions: { rejectUnauthorized: false },
                });
                assert.strictEqual(await getHttps(target.url, httpsAgent), "ok");
            });

            await t.test("rejects self-signed target certificate when rejectUnauthorized is true", async () => {
                const { httpsAgent } = Proxy.createAgents(proxyConfig, {
                    httpAgentOptions: {},
                    httpsAgentOptions: { rejectUnauthorized: true },
                });
                await assert.rejects(
                    () => getHttps(target.url, httpsAgent),
                    (err: NodeJS.ErrnoException) => err.code === "DEPTH_ZERO_SELF_SIGNED_CERT"
                );
            });

            await t.test("honors post-creation httpsAgent.options.ca mutation", async () => {
                const { httpsAgent } = Proxy.createAgents(proxyConfig, {
                    httpAgentOptions: {},
                    httpsAgentOptions: { rejectUnauthorized: true },
                });
                httpsAgent.options.ca = Buffer.from(TEST_CERT);
                assert.strictEqual(await getHttps(target.url, httpsAgent), "ok");
            });

            await t.test("preserves explicit connect(req, opts) override priority", async () => {
                const { httpsAgent } = Proxy.createAgents(proxyConfig, {
                    httpAgentOptions: {},
                    httpsAgentOptions: { rejectUnauthorized: false },
                });
                const dummyReq = Object.assign(new EventEmitter(), { destroy() {} });
                await assert.rejects(
                    () =>
                        new Promise((resolve, reject) => {
                            Promise.resolve(
                                httpsAgent.connect(dummyReq, {
                                    host: "127.0.0.1",
                                    port: target.port,
                                    secureEndpoint: true,
                                    rejectUnauthorized: true,
                                })
                            )
                                .then((tlsSocket) => {
                                    tlsSocket.once("secureConnect", () => {
                                        tlsSocket.destroy();
                                        resolve(undefined);
                                    });
                                    tlsSocket.once("error", (err: Error) => {
                                        tlsSocket.destroy();
                                        reject(err);
                                    });
                                })
                                .catch(reject);
                        }),
                    (err: NodeJS.ErrnoException) => err.code === "DEPTH_ZERO_SELF_SIGNED_CERT"
                );
            });
        } finally {
            await proxy.close();
            await target.close();
        }
    });

    test("applies target TLS options over a SOCKS5 proxy", async (t) => {
        const target = await startHttpsTarget();
        const socks = await startSocks5Server("127.0.0.1");

        try {
            const proxyConfig = httpProxy({ protocol: "socks5", host: "127.0.0.1", port: socks.port });

            await t.test("allows self-signed target certificate when rejectUnauthorized is false", async () => {
                const { httpsAgent } = Proxy.createAgents(proxyConfig, {
                    httpAgentOptions: {},
                    httpsAgentOptions: { rejectUnauthorized: false },
                });
                assert.strictEqual(await getHttps(target.url, httpsAgent), "ok");
            });

            await t.test("rejects self-signed target certificate when rejectUnauthorized is true", async () => {
                const { httpsAgent } = Proxy.createAgents(proxyConfig, {
                    httpAgentOptions: {},
                    httpsAgentOptions: { rejectUnauthorized: true },
                });
                await assert.rejects(
                    () => getHttps(target.url, httpsAgent),
                    (err: NodeJS.ErrnoException) => err.code === "DEPTH_ZERO_SELF_SIGNED_CERT"
                );
            });

            await t.test("honors post-creation httpsAgent.options.ca mutation", async () => {
                const { httpsAgent } = Proxy.createAgents(proxyConfig, {
                    httpAgentOptions: {},
                    httpsAgentOptions: { rejectUnauthorized: true },
                });
                httpsAgent.options.ca = Buffer.from(TEST_CERT);
                assert.strictEqual(await getHttps(target.url, httpsAgent), "ok");
            });

            await t.test(
                "forwards httpsAgent.options in connect(req, opts) and preserves explicit overrides",
                async () => {
                    const { httpsAgent } = Proxy.createAgents(proxyConfig, {
                        httpAgentOptions: {},
                        httpsAgentOptions: { rejectUnauthorized: false },
                    });
                    const dummyReq = Object.assign(new EventEmitter(), { destroy() {} });
                    await new Promise((resolve, reject) => {
                        Promise.resolve(
                            httpsAgent.connect(dummyReq, {
                                host: "127.0.0.1",
                                port: target.port,
                                secureEndpoint: true,
                            })
                        )
                            .then((tlsSocket) => {
                                tlsSocket.once("secureConnect", () => {
                                    tlsSocket.destroy();
                                    resolve(undefined);
                                });
                                tlsSocket.once("error", reject);
                            })
                            .catch(reject);
                    });

                    const dummyReqStrict = Object.assign(new EventEmitter(), { destroy() {} });
                    await assert.rejects(
                        () =>
                            new Promise((resolve, reject) => {
                                Promise.resolve(
                                    httpsAgent.connect(dummyReqStrict, {
                                        host: "127.0.0.1",
                                        port: target.port,
                                        secureEndpoint: true,
                                        rejectUnauthorized: true,
                                    })
                                )
                                    .then((tlsSocket) => {
                                        tlsSocket.once("secureConnect", () => {
                                            tlsSocket.destroy();
                                            resolve(undefined);
                                        });
                                        tlsSocket.once("error", (err: Error) => {
                                            tlsSocket.destroy();
                                            reject(err);
                                        });
                                    })
                                    .catch(reject);
                            }),
                        (err: NodeJS.ErrnoException) => err.code === "DEPTH_ZERO_SELF_SIGNED_CERT"
                    );
                }
            );
        } finally {
            await socks.close();
            await target.close();
        }
    });

    test("does not weaken TLS verification to an HTTPS proxy server itself", async () => {
        const target = await startHttpsTarget();
        const httpsProxy = await startHttpsConnectProxy();

        try {
            const { httpsAgent } = Proxy.createAgents(
                httpProxy({ protocol: "https", host: "127.0.0.1", port: httpsProxy.port }),
                {
                    httpAgentOptions: {},
                    httpsAgentOptions: { rejectUnauthorized: false },
                }
            );

            await assert.rejects(
                () => getHttps(target.url, httpsAgent),
                (err: NodeJS.ErrnoException) => err.code === "DEPTH_ZERO_SELF_SIGNED_CERT"
            );
            assert.strictEqual(httpsProxy.getConnectCount(), 0);
        } finally {
            await httpsProxy.close();
            await target.close();
        }
    });

    test("rejects an unsupported proxy protocol", () => {
        assert.throws(
            () => Proxy.createAgents(httpProxy({ protocol: "ftp" }), { httpAgentOptions: {}, httpsAgentOptions: {} }),
            /Unsupported proxy protocol provided/
        );
    });
});
