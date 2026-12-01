const { describe, test, afterEach, mock } = require("node:test");
const assert = require("node:assert");
const { R } = require("redbean-node");
const { UP } = require("../../../src/util");
const { DnsMonitorType } = require("../../../server/monitor-types/dns");

describe("DNS monitor TXT records", () => {
    afterEach(() => mock.restoreAll());

    // A TXT record longer than 255 characters (e.g. a DKIM key) is returned as several strings
    const firstChunk = "v=DKIM1; k=rsa; p=" + "A".repeat(237);
    const secondChunk = "B".repeat(150);
    const dkimRecord = firstChunk + secondChunk;

    /**
     * Run check() against a mocked TXT answer
     * @param {object[]} conditions Monitor conditions
     * @returns {Promise<object>} The heartbeat
     */
    async function checkTxt(conditions) {
        const dnsMonitor = new DnsMonitorType();
        mock.method(dnsMonitor, "resolveDnsResolverServers", async () => ["1.1.1.1"]);
        mock.method(dnsMonitor, "dnsResolve", async () => [[firstChunk, secondChunk], ["v=spf1 -all"]]);
        mock.method(R, "exec", async () => {});

        const heartbeat = {};
        await dnsMonitor.check(
            {
                id: 1,
                hostname: "selector._domainkey.example.com",
                dns_resolve_server: "1.1.1.1",
                dns_resolve_type: "TXT",
                port: 53,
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
        assert.strictEqual(heartbeat.msg, `Records: ${dkimRecord} | v=spf1 -all`);
    });

    test("check() matches a condition against the whole of a long TXT record", async () => {
        const heartbeat = await checkTxt([
            { type: "expression", andOr: "and", variable: "record", operator: "equals", value: dkimRecord },
        ]);

        assert.strictEqual(heartbeat.status, UP);
    });
});
