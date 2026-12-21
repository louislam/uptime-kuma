import { describe, test } from "node:test";
import assert from "node:assert";
import http from "node:http";
import net from "node:net";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { Proxy } = require("../../server/proxy");

/**
 * Build an HTTP proxy config
 * @param {object} overrides Fields to override
 * @returns {object} Proxy config
 */
function httpProxy(overrides = {}) {
    return { protocol: "http", host: "127.0.0.1", port: 8080, auth: false, ...overrides };
}

/**
 * Start a minimal SOCKS5 server on ::1 (no authentication, CONNECT to an IPv4 address or a domain name)
 * @returns {Promise<net.Server>} The listening server
 */
async function startSocks5Server() {
    const server = net.createServer((client) => {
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
                target.on("error", () => client.destroy());
            });
        });
    });
    await new Promise((resolve) => server.listen(0, "::1", resolve));
    return server;
}

/**
 * GET a URL through an agent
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
        await new Promise((resolve) => target.listen(0, "127.0.0.1", resolve));
        const socks = await startSocks5Server();

        try {
            for (const host of ["::1", "[::1]"]) {
                const { httpAgent } = Proxy.createAgents(
                    httpProxy({ protocol: "socks5", host, port: socks.address().port }),
                    { httpAgentOptions: {}, httpsAgentOptions: {} }
                );

                assert.strictEqual(await get(`http://127.0.0.1:${target.address().port}/`, httpAgent), "ok");
            }
        } finally {
            target.close();
            socks.close();
        }
    });

    test("rejects an unsupported proxy protocol", () => {
        assert.throws(
            () => Proxy.createAgents(httpProxy({ protocol: "ftp" }), { httpAgentOptions: {}, httpsAgentOptions: {} }),
            /Unsupported proxy protocol provided/
        );
    });
});
