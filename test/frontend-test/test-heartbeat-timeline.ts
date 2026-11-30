import { describe, test } from "node:test";
import assert from "node:assert";
import { hasTimelineDuration, MIN_BEATS_FOR_TIMELINE } from "../../src/heartbeat-timeline";

describe("hasTimelineDuration()", () => {
    test("is false for a monitor too new to have a timeline", () => {
        assert.strictEqual(hasTimelineDuration(0), false);
        assert.strictEqual(hasTimelineDuration(4), false);
        assert.strictEqual(hasTimelineDuration(MIN_BEATS_FOR_TIMELINE - 1), false);
    });

    test("is true once enough heartbeats exist for the elapsed-time row", () => {
        assert.strictEqual(hasTimelineDuration(MIN_BEATS_FOR_TIMELINE), true);
        assert.strictEqual(hasTimelineDuration(6), true);
    });
});
