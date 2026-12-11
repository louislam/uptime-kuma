import { describe, test } from "node:test";
import assert from "node:assert";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { R } = require("redbean-node");
const { Settings } = require("../../server/settings");
const { checkCertExpiryNotifications } = require("../../server/util");

describe("checkCertExpiryNotifications()", () => {
    test("notifies when the certificate expires in less than a day (daysRemaining 0)", async (t) => {
        const notificationList = [{ id: 1 }];
        t.mock.method(R, "getAll", async () => notificationList);
        t.mock.method(Settings, "get", async () => [7]);

        const sent = [];
        const monitor = {
            id: 1,
            rootCertificates: new Set(),
            sendCertNotificationByTargetDays: async (...args) => sent.push(args),
        };
        const certInfo = {
            daysRemaining: 0,
            subject: { CN: "example.com" },
            certType: "server",
            fingerprint256: "AA:BB",
        };

        await checkCertExpiryNotifications(monitor, { certInfo });

        assert.deepStrictEqual(sent, [["example.com", "server", 0, 7, notificationList]]);
    });
});
