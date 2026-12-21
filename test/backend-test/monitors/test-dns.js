const { describe, test, before, after, mock, afterEach } = require("node:test");
const assert = require("node:assert");
const { Resolver } = require("node:dns/promises");
const dns2 = require("dns2");
const TestDB = require("../../mock-testdb");
const { UP } = require("../../../src/util");
const { DnsMonitorType } = require("../../../server/monitor-types/dns");

const testDb = new TestDB("./data/test-dns");

describe("DNS monitor TXT records", () => {
    // A TXT record longer than 255 characters (e.g. a DKIM key) is sent as several strings
    const firstString = "v=DKIM1; k=rsa; p=" + "A".repeat(237);
    const secondString = "B".repeat(150);
    const dkimRecord = firstString + secondString;
    const expectedMessage = `Records: ${dkimRecord} | v=spf1 -all`;

    let server;
    let port;

    before(async () => {
        await testDb.create();

        const { Packet } = dns2;
        server = dns2.createServer({
            udp: true,
            handle: (request, send) => {
                const response = Packet.createResponseFromRequest(request);
                const [question] = request.questions;
                for (const data of [[firstString, secondString], "v=spf1 -all"]) {
                    response.answers.push({
                        name: question.name,
                        type: Packet.TYPE.TXT,
                        class: Packet.CLASS.IN,
                        ttl: 300,
                        data,
                    });
                }
                send(response);
            },
        });
        await server.listen({ udp: { port: 0, address: "127.0.0.1" } });
        port = server.addresses().udp.port;
    });

    after(async () => {
        await server.close();
        await testDb.destroy();
    });

    /**
     * Run check() against the local DNS server
     * @param {object[]} conditions Monitor conditions
     * @returns {Promise<object>} The heartbeat
     */
    async function checkTxt(conditions) {
        const heartbeat = {};
        await new DnsMonitorType().check(
            {
                id: 1,
                hostname: "selector._domainkey.example.com",
                dns_resolve_server: "127.0.0.1",
                dns_resolve_type: "TXT",
                port,
                conditions: JSON.stringify(conditions),
            },
            heartbeat,
            null
        );
        return heartbeat;
    }

    test("check() joins the strings of a long TXT record in the message", async () => {
        const heartbeat = await checkTxt([]);

        assert.strictEqual(heartbeat.status, UP);
        assert.strictEqual(heartbeat.msg, expectedMessage);
    });

    test("check() matches a condition against the whole of a long TXT record", async () => {
        const heartbeat = await checkTxt([
            { type: "expression", andOr: "and", variable: "record", operator: "equals", value: dkimRecord },
        ]);

        assert.strictEqual(heartbeat.status, UP);
    });
});

describe("DNS Monitor", () => {
    afterEach(() => {
        mock.restoreAll();
    });

    test("dnsResolve() throws when the DNS response is an empty array", async () => {
        // Node resolves with an empty array (instead of throwing ENODATA) when the
        // hostname exists but has no records of the requested type, e.g. a host with
        // only a CNAME queried for AAAA. See https://github.com/nodejs/node/issues/21795
        mock.method(Resolver.prototype, "setServers", () => {});
        mock.method(Resolver.prototype, "resolve", async () => []);

        const dnsMonitor = new DnsMonitorType();

        await assert.rejects(dnsMonitor.dnsResolve("example.com", ["1.1.1.1"], "53", "AAAA"), {
            message: "No AAAA records found for example.com",
        });
    });

    test("dnsResolve() returns records when the DNS response is not empty", async () => {
        const records = ["192.0.2.1"];
        mock.method(Resolver.prototype, "setServers", () => {});
        mock.method(Resolver.prototype, "resolve", async () => records);

        const dnsMonitor = new DnsMonitorType();

        const result = await dnsMonitor.dnsResolve("example.com", ["1.1.1.1"], "53", "A");
        assert.deepStrictEqual(result, records);
    });
});
