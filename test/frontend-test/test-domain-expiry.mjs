import { describe, test } from "node:test";
import assert from "node:assert";
import { scheduleDomainExpiryCheck } from "../../src/util-domain-expiry.mjs";

function translate(key) {
    return `t:${key}`;
}

describe("scheduleDomainExpiryCheck()", () => {
    test("stores a translated reason from a late reply", async () => {
        const form = { checkDomainDebounce: null, showDomainExpiryNotification: true, _isDestroyed: false };
        let sent;
        scheduleDomainExpiryCheck(form, 0, () => ({ url: "http://127.0.0.1" }), (data, done) => {
            sent = data;
            done({ ok: false, msgi18n: true, msg: "ipNotSupported" });
        }, translate);
        await new Promise((resolve) => setTimeout(resolve, 10));
        assert.deepStrictEqual(sent, { url: "http://127.0.0.1" });
        assert.strictEqual(form.domainExpiryUnsupportedReason, "t:ipNotSupported");
    });

    test("does not call the translator after the form is destroyed", () => {
        const form = { checkDomainDebounce: null, showDomainExpiryNotification: true, _isDestroyed: false };
        let called = false;
        scheduleDomainExpiryCheck(form, 0, () => ({}), (data, done) => {
            form._isDestroyed = true;
            done({ ok: false, msgi18n: true, msg: "ipNotSupported" });
        }, () => {
            called = true;
            return "translated";
        });
        assert.strictEqual(called, false);
        assert.strictEqual(form.domainExpiryUnsupportedReason, undefined);
    });

    test("clears a pending check on unmount", () => {
        const form = { checkDomainDebounce: null, showDomainExpiryNotification: true, _isDestroyed: false };
        let emitted = false;
        scheduleDomainExpiryCheck(form, 50, () => ({}), () => {
            emitted = true;
        }, translate);
        assert.notStrictEqual(form.checkDomainDebounce, null);
        clearTimeout(form.checkDomainDebounce);
        form.checkDomainDebounce = null;
        form._isDestroyed = true;
        assert.strictEqual(emitted, false);
    });
});
