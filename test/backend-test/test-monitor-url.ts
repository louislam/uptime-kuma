import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { browserUrlsFromPayload, browserUrlsFromStorage, browserUrlsToStorage, browserUrlsToPayload, monitorUrlToStorage, primaryMonitorUrl } from "../../src/monitor-url";

describe("Browser URL CSV boundary", () => {
    const urls = [
        'https://u,s:p,a@example.com/path,part?q=a,b&quote="hello"',
        "https://example.com/ação?q=%20%2f%2F&x=a,b",
    ];
    test("preserves commas, quotes, credentials, encoding, Unicode, order and duplicates", () => {
        const targets = [...urls, urls[0]];
        assert.deepEqual(browserUrlsFromStorage(browserUrlsToStorage(targets)), targets);
        assert.deepEqual(browserUrlsToPayload(browserUrlsToStorage(targets)), targets);
        for (const url of urls) {
            assert.deepEqual(browserUrlsFromStorage(url), [url]);
            assert.equal(browserUrlsToStorage([url]), url);
            assert.equal(browserUrlsToPayload(url), url);
        }
        assert.deepEqual(browserUrlsFromPayload(` ${urls[0]} `), [urls[0]]);
        assert.deepEqual(browserUrlsFromStorage(`"${urls[1]}"`), [urls[1]]);
    });
    test("rejects malformed CSV and invalid payloads", () => {
        for (const value of ['"', '"https://a.example/",', '"https://a.example/"oops', '""', '"https://a.example/",https://b.example/', '"https://a.example/']) {
            assert.throws(() => browserUrlsFromStorage(value));
        }
        for (const value of [[], null, {}, [42], [""], ["file:///tmp/x"], Array(26).fill(urls[0]), '"https://a.example/","https://b.example/"']) {
            assert.throws(() => browserUrlsToStorage(value));
        }
    });
    test("25 long URLs fit TEXT and oversized UTF-8 payloads fail", () => {
        const targets = Array.from({ length: 25 }, (_, index) => `https://tenant-${index}.example/${"a".repeat(1500)}`);
        assert.deepEqual(browserUrlsFromStorage(browserUrlsToStorage(targets)), targets);
        assert.throws(() => browserUrlsToStorage([`https://a.example/${"é".repeat(33000)}`]), /65535/);
    });
    test("other monitor types keep strings and null and reject arrays", () => {
        for (const type of ["http", "keyword", "json-query", "websocket-upgrade", "globalping"]) {
            assert.equal(monitorUrlToStorage(type, urls[0]), urls[0]);
            assert.equal(monitorUrlToStorage(type, null), null);
            assert.throws(() => monitorUrlToStorage(type, urls));
        }
        assert.equal(primaryMonitorUrl(urls), urls[0]);
        assert.equal(urls.length, 2);
    });
});
