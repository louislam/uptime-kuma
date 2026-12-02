import { describe, test } from "node:test";
import assert from "node:assert";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const hash = require("../../server/modules/axios-ntlm/src/hash.js");

// Known NTLM hash vectors: MD4 of the password encoded as UTF-16LE
describe("NTLM hash", () => {
    describe("createNTLMHash()", () => {
        test("returns the documented hash for the password 'Password'", () => {
            assert.strictEqual(hash.createNTLMHash("Password").toString("hex"), "a4f49c406510bdcab6824ee7c30fd852");
        });

        test("returns the documented hash for an empty password", () => {
            assert.strictEqual(hash.createNTLMHash("").toString("hex"), "31d6cfe0d16ae931b73c59d7e0c089c0");
        });

        test("encodes the password as UTF-16LE before hashing", () => {
            assert.strictEqual(hash.createNTLMHash("päss").toString("hex"), "411b68984d6b19bbb302455798320a06");
        });

        test("returns a Buffer", () => {
            assert.ok(Buffer.isBuffer(hash.createNTLMHash("Password")));
        });
    });
});

// NTLMv1 vectors from "The NTLM Authentication Protocol and Security Support Provider" (Davenport)
describe("NTLMv1 (DES)", () => {
    const password = "SecREt01";
    const challenge = Buffer.from("0123456789abcdef", "hex");

    test("createLMHash() returns the documented LM hash", () => {
        assert.strictEqual(hash.createLMHash(password).toString("hex"), "ff3750bcc2b22412c2265b23734e0dac");
    });

    test("createLMResponse() returns the documented LM response", () => {
        assert.strictEqual(
            hash.createLMResponse(challenge, hash.createLMHash(password)).toString("hex"),
            "c337cd5cbd44fc9782a667af6d427c6de67c20c2d3e77c56"
        );
    });

    test("createNTLMResponse() returns the documented NTLM response", () => {
        assert.strictEqual(
            hash.createNTLMResponse(challenge, hash.createNTLMHash(password)).toString("hex"),
            "25a98c1c31e81847466b29b2df4680f39958fb8c213a9cc6"
        );
    });
});
