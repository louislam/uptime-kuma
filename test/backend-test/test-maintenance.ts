import { describe, test, type TestContext } from "node:test";
import assert from "node:assert";
import { createRequire } from "node:module";
import dayjs from "dayjs";

const require = createRequire(import.meta.url);

const { R } = require("redbean-node");
const Maintenance = require("../../server/model/maintenance");
const Monitor = require("../../server/model/monitor");
const { UptimeKumaServer } = require("../../server/uptime-kuma-server");

/**
 * Build a Maintenance instance without touching the database
 * @param {object} fields Maintenance fields
 * @returns {object} Maintenance instance
 */
function maintenanceWith(fields) {
    return Object.assign(Object.create(Maintenance.prototype), fields);
}

describe("Monitor.isUnderMaintenance()", () => {
    /**
     * Snapshot of two monitors, 2 inside group 1, plus one maintenance on the group
     * @param {boolean} active Is the group's maintenance running
     * @returns {object} Snapshot for the list build
     */
    function snapshot(active) {
        return {
            links: new Map([
                [1, [10]],
                [2, []],
            ]),
            active: new Map([[10, active]]),
            parents: new Map([
                [1, null],
                [2, 1],
            ]),
            cache: new Map(),
        };
    }

    test("applies the group's maintenance to its children", async () => {
        const state = snapshot(true);

        assert.strictEqual(await Monitor.isUnderMaintenance(1, state), true);
        assert.strictEqual(await Monitor.isUnderMaintenance(2, state), true);
    });

    test("returns false for a monitor outside any running maintenance", async () => {
        const state = snapshot(false);

        assert.strictEqual(await Monitor.isUnderMaintenance(1, state), false);
        assert.strictEqual(await Monitor.isUnderMaintenance(2, state), false);
    });

    test("memoizes the answers of one list build", async () => {
        const state = snapshot(true);

        await Monitor.isUnderMaintenance(2, state);
        await Monitor.isUnderMaintenance(2, state);

        assert.strictEqual(state.cache.get(1), true);
        assert.strictEqual(state.cache.get(2), true);
    });
});

describe("Maintenance", () => {
    describe("getDayOfWeekList()", () => {
        test("parses the stored JSON and sorts the days", () => {
            assert.deepStrictEqual(maintenanceWith({ weekdays: "[3,1,2]" }).getDayOfWeekList(), [1, 2, 3]);
        });

        test("returns an empty list when no weekday is selected", () => {
            assert.deepStrictEqual(maintenanceWith({ weekdays: "[]" }).getDayOfWeekList(), []);
        });
    });

    describe("getDayOfMonthList()", () => {
        test("parses the stored JSON and sorts numerically", () => {
            assert.deepStrictEqual(maintenanceWith({ days_of_month: "[10,2]" }).getDayOfMonthList(), [2, 10]);
        });
    });

    describe("calcDuration()", () => {
        test("returns the duration between start and end on the same day", () => {
            assert.strictEqual(maintenanceWith({ start_time: "10:00", end_time: "12:30" }).calcDuration(), 2.5 * 3600);
        });

        test("adds 24 hours when the window crosses midnight", () => {
            assert.strictEqual(maintenanceWith({ start_time: "23:00", end_time: "01:00" }).calcDuration(), 2 * 3600);
        });
    });

    describe("inferDuration()", () => {
        test("returns a positive custom duration as is", () => {
            assert.strictEqual(maintenanceWith({ duration: 60 }).inferDuration(5000), 5000);
        });

        test("falls back to the configured duration", () => {
            assert.strictEqual(maintenanceWith({ duration: 60, end_date: null }).inferDuration(0), 60000);
        });
    });

    describe("inferDuration() with an end date", () => {
        test("uses the remaining time when it is shorter than the configured duration", () => {
            const endDate = dayjs().add(30, "second").toISOString();
            const duration = maintenanceWith({ duration: 60, end_date: endDate }).inferDuration(0);

            assert.ok(duration > 20000 && duration <= 31000, String(duration));
        });
    });

    describe("getStatus()", () => {
        test("returns inactive when the maintenance is disabled", async () => {
            assert.strictEqual(await maintenanceWith({ active: false }).getStatus(), "inactive");
        });

        test("returns under-maintenance for a manual strategy", async () => {
            assert.strictEqual(
                await maintenanceWith({ active: true, strategy: "manual" }).getStatus(),
                "under-maintenance"
            );
        });

        test("returns scheduled when the start date is in the future", async () => {
            const maintenance = maintenanceWith({
                active: true,
                strategy: "single",
                timezone: "Asia/Hong_Kong",
                start_date: dayjs().add(1, "day").toISOString(),
            });

            assert.strictEqual(await maintenance.getStatus(), "scheduled");
        });

        test("returns ended when the end date is in the past", async () => {
            const maintenance = maintenanceWith({
                active: true,
                strategy: "single",
                timezone: "Asia/Hong_Kong",
                end_date: dayjs().subtract(1, "day").toISOString(),
            });

            assert.strictEqual(await maintenance.getStatus(), "ended");
        });

        test("returns under-maintenance for a running single strategy", async () => {
            const maintenance = maintenanceWith({
                active: true,
                strategy: "single",
                timezone: "Asia/Hong_Kong",
            });

            assert.strictEqual(await maintenance.getStatus(), "under-maintenance");
        });

        test("returns unknown when the bean has no status", async () => {
            const maintenance = maintenanceWith({
                active: true,
                strategy: "recurring",
                timezone: "Asia/Hong_Kong",
                beanMeta: {},
            });

            assert.strictEqual(await maintenance.getStatus(), "unknown");
        });
    });

    describe("getTimezone()", () => {
        test("returns the configured timezone", async () => {
            assert.strictEqual(await maintenanceWith({ timezone: "Asia/Hong_Kong" }).getTimezone(), "Asia/Hong_Kong");
        });
    });

    describe("getTimezoneOffset()", () => {
        test("formats the offset of the configured timezone", async () => {
            assert.strictEqual(await maintenanceWith({ timezone: "Asia/Hong_Kong" }).getTimezoneOffset(), "+08:00");
        });
    });

    describe("getRunningTimeslot()", () => {
        test("returns the slot when now is inside the running window", () => {
            const job = { nextRun: () => dayjs().subtract(30, "second").toDate() };
            const maintenance = maintenanceWith({ duration: 60, beanMeta: { job } });

            const slot = maintenance.getRunningTimeslot();

            assert.ok(slot);
            assert.ok(dayjs(slot.startDate).isBefore(dayjs(slot.endDate)));
        });

        test("returns null when now is outside the running window", () => {
            const job = { nextRun: () => dayjs().subtract(120, "second").toDate() };
            const maintenance = maintenanceWith({ duration: 60, beanMeta: { job } });

            assert.strictEqual(maintenance.getRunningTimeslot(), null);
        });

        test("returns the slot when now is exactly at the scheduled start", (t: TestContext) => {
            t.mock.timers.enable({ apis: ["Date"] });
            const start = new Date("2026-12-18T03:55:00.000Z");
            t.mock.timers.setTime(start.getTime());

            const job = { nextRun: () => start };
            const maintenance = maintenanceWith({ duration: 10800, beanMeta: { job } });

            const slot = maintenance.getRunningTimeslot();
            assert.ok(slot);
            assert.strictEqual(slot.startDate, "2026-12-18T03:55:00.000Z");
            assert.strictEqual(slot.endDate, "2026-12-18T06:55:00.000Z");
        });

        test("returns null when now is exactly at the scheduled end", (t: TestContext) => {
            t.mock.timers.enable({ apis: ["Date"] });
            const start = new Date("2026-12-18T03:55:00.000Z");
            t.mock.timers.setTime(new Date("2026-12-18T06:55:00.000Z").getTime());

            const job = { nextRun: () => start };
            const maintenance = maintenanceWith({ duration: 10800, beanMeta: { job } });

            assert.strictEqual(maintenance.getRunningTimeslot(), null);
        });
    });

    describe("run()", () => {
        /**
         * Set up timer and server/DB mocks for run() tests
         * @param {object} t Test context
         * @param {string} isoNow Initial ISO timestamp
         * @returns {void}
         */
        function setupRunMocks(t: TestContext, isoNow: string) {
            t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
            t.mock.timers.setTime(new Date(isoNow).getTime());
            t.mock.method(R, "store", async () => {});
            t.mock.method(UptimeKumaServer, "getInstance", () => ({
                sendMaintenanceListToDashboard: () => {},
                getTimezone: async () => "UTC",
            }));
        }

        test("skips starting maintenance when cron fires after the scheduled window ended", async (t: TestContext) => {
            setupRunMocks(t, "2026-12-18T03:54:59.000Z");
            const maintenance = maintenanceWith({
                id: 1,
                strategy: "cron",
                cron: "55 3 * * *",
                duration: 10800,
                timezone: "UTC",
                beanMeta: {},
            });
            t.after(() => {
                clearTimeout(maintenance.beanMeta.durationTimeout);
                maintenance.stop();
            });

            await maintenance.run(true);
            assert.strictEqual(maintenance.beanMeta.status, "scheduled");

            const getRunningTimeslotSpy = t.mock.method(maintenance, "getRunningTimeslot");

            // Simulate host sleep past 03:55-06:55 window, waking at 07:57
            t.mock.timers.setTime(new Date("2026-12-18T07:57:00.000Z").getTime());
            t.mock.timers.tick(0);
            await Promise.resolve();

            assert.strictEqual(maintenance.beanMeta.status, "scheduled");
            assert.strictEqual(maintenance.beanMeta.durationTimeout, undefined);
            assert.strictEqual(getRunningTimeslotSpy.mock.callCount(), 1);
        });

        test("runs only for the remaining window when cron fires late inside the window", async (t: TestContext) => {
            setupRunMocks(t, "2026-12-18T03:54:59.000Z");
            const maintenance = maintenanceWith({
                id: 2,
                strategy: "cron",
                cron: "55 3 * * *",
                duration: 10800,
                timezone: "UTC",
                beanMeta: {},
            });
            t.after(() => {
                clearTimeout(maintenance.beanMeta.durationTimeout);
                maintenance.stop();
            });

            await maintenance.run(true);

            // Simulate host sleep until 05:00 (1h55m = 6900s remaining until 06:55)
            t.mock.timers.setTime(new Date("2026-12-18T05:00:00.000Z").getTime());
            t.mock.timers.tick(0);
            await Promise.resolve();

            assert.strictEqual(maintenance.beanMeta.status, "under-maintenance");

            // Just before 06:55, still under-maintenance
            t.mock.timers.tick(6899 * 1000);
            assert.strictEqual(maintenance.beanMeta.status, "under-maintenance");

            // At 06:55, window ends and status returns to scheduled
            t.mock.timers.tick(1000);
            assert.strictEqual(maintenance.beanMeta.status, "scheduled");
        });

        test("runs for the full duration on an on-time tick", async (t: TestContext) => {
            setupRunMocks(t, "2026-12-18T03:54:59.000Z");
            const maintenance = maintenanceWith({
                id: 3,
                strategy: "cron",
                cron: "55 3 * * *",
                duration: 10800,
                timezone: "UTC",
                beanMeta: {},
            });
            t.after(() => {
                clearTimeout(maintenance.beanMeta.durationTimeout);
                maintenance.stop();
            });

            await maintenance.run(true);

            // Exact on-time tick at 03:55:00.000
            t.mock.timers.setTime(new Date("2026-12-18T03:55:00.000Z").getTime());
            t.mock.timers.tick(0);
            await Promise.resolve();

            assert.strictEqual(maintenance.beanMeta.status, "under-maintenance");

            t.mock.timers.tick(10799 * 1000);
            assert.strictEqual(maintenance.beanMeta.status, "under-maintenance");

            t.mock.timers.tick(1000);
            assert.strictEqual(maintenance.beanMeta.status, "scheduled");
        });

        test("recovers remaining duration when run() starts mid-window", async (t: TestContext) => {
            setupRunMocks(t, "2026-12-18T05:00:00.000Z");
            const maintenance = maintenanceWith({
                id: 4,
                strategy: "cron",
                cron: "55 3 * * *",
                duration: 10800,
                timezone: "UTC",
                beanMeta: {},
            });
            t.after(() => {
                clearTimeout(maintenance.beanMeta.durationTimeout);
                maintenance.stop();
            });

            await maintenance.run(true);
            assert.strictEqual(maintenance.beanMeta.status, "under-maintenance");

            t.mock.timers.tick(6899 * 1000);
            assert.strictEqual(maintenance.beanMeta.status, "under-maintenance");

            t.mock.timers.tick(1000);
            assert.strictEqual(maintenance.beanMeta.status, "scheduled");
        });

        test("caps remaining duration by end_date when cron fires late inside the window", async (t: TestContext) => {
            setupRunMocks(t, "2026-12-18T03:54:59.000Z");
            const maintenance = maintenanceWith({
                id: 5,
                strategy: "cron",
                cron: "55 3 * * *",
                duration: 10800,
                end_date: "2026-12-18T06:00:00.000Z",
                timezone: "UTC",
                beanMeta: {},
            });
            t.after(() => {
                clearTimeout(maintenance.beanMeta.durationTimeout);
                maintenance.stop();
            });

            await maintenance.run(true);

            // Fires at 05:00; window ends at 06:55, but end_date is 06:00 (3600s)
            t.mock.timers.setTime(new Date("2026-12-18T05:00:00.000Z").getTime());
            t.mock.timers.tick(0);
            await Promise.resolve();

            assert.strictEqual(maintenance.beanMeta.status, "under-maintenance");

            t.mock.timers.tick(3599 * 1000);
            assert.strictEqual(maintenance.beanMeta.status, "under-maintenance");

            t.mock.timers.tick(1000);
            assert.strictEqual(maintenance.beanMeta.status, "scheduled");
        });

        test("skips starting recurring-interval maintenance when cron fires after the window ended", async (t: TestContext) => {
            setupRunMocks(t, "2026-12-18T03:54:59.000Z");
            const maintenance = maintenanceWith({
                id: 6,
                strategy: "recurring-interval",
                interval_day: 1,
                start_date: "2026-12-17T00:00:00.000Z",
                startDate: "2026-12-17T00:00:00.000Z",
                start_time: "03:55",
                startTime: "03:55",
                cron: "55 3 * * *",
                duration: 10800,
                timezone: "UTC",
                beanMeta: {},
            });
            t.after(() => {
                clearTimeout(maintenance.beanMeta.durationTimeout);
                maintenance.stop();
            });

            await maintenance.run(true);

            const getRunningTimeslotSpy = t.mock.method(maintenance, "getRunningTimeslot");

            t.mock.timers.setTime(new Date("2026-12-18T07:57:00.000Z").getTime());
            t.mock.timers.tick(0);
            await Promise.resolve();

            assert.strictEqual(maintenance.beanMeta.status, "scheduled");
            assert.strictEqual(getRunningTimeslotSpy.mock.callCount(), 1);
        });

        test("skips recurring-weekday maintenance fired late after window in non-UTC timezone", async (t: TestContext) => {
            // 2026-12-18 is Friday; 03:55-06:55 EST = 08:55-11:55 UTC
            setupRunMocks(t, "2026-12-18T08:54:59.000Z");
            const maintenance = maintenanceWith({
                id: 7,
                strategy: "recurring-weekday",
                weekdays: "[5]",
                start_time: "03:55",
                end_time: "06:55",
                cron: "55 3 * * 5",
                duration: 10800,
                timezone: "America/New_York",
                beanMeta: {},
            });
            t.after(() => {
                clearTimeout(maintenance.beanMeta.durationTimeout);
                maintenance.stop();
            });

            await maintenance.run(true);

            const getRunningTimeslotSpy = t.mock.method(maintenance, "getRunningTimeslot");

            // 07:57 EST = 12:57 UTC (after 11:55 UTC)
            t.mock.timers.setTime(new Date("2026-12-18T12:57:00.000Z").getTime());
            t.mock.timers.tick(0);
            await Promise.resolve();

            assert.strictEqual(maintenance.beanMeta.status, "scheduled");
            assert.strictEqual(getRunningTimeslotSpy.mock.callCount(), 1);
        });

        test("runs remaining window for recurring-day-of-month fired late in non-UTC timezone", async (t: TestContext) => {
            // 2026-12-18 in Asia/Hong_Kong (+08:00): 03:55-06:55 HKT = 19:55-22:55 UTC (prev day)
            setupRunMocks(t, "2026-12-17T19:54:59.000Z");
            const maintenance = maintenanceWith({
                id: 8,
                strategy: "recurring-day-of-month",
                days_of_month: "[18]",
                start_time: "03:55",
                end_time: "06:55",
                cron: "55 3 18 * *",
                duration: 10800,
                timezone: "Asia/Hong_Kong",
                beanMeta: {},
            });
            t.after(() => {
                clearTimeout(maintenance.beanMeta.durationTimeout);
                maintenance.stop();
            });

            await maintenance.run(true);

            // 05:00 HKT = 21:00 UTC (1h55m = 6900s remaining until 06:55 HKT = 22:55 UTC)
            t.mock.timers.setTime(new Date("2026-12-17T21:00:00.000Z").getTime());
            t.mock.timers.tick(0);
            await Promise.resolve();

            assert.strictEqual(maintenance.beanMeta.status, "under-maintenance");

            t.mock.timers.tick(6900 * 1000);
            assert.strictEqual(maintenance.beanMeta.status, "scheduled");
        });
    });

    describe("validateCron()", () => {
        test("accepts a valid cron expression", () => {
            assert.doesNotThrow(() => Maintenance.validateCron("*/5 * * * *"));
        });

        test("rejects an invalid cron expression", () => {
            assert.throws(() => Maintenance.validateCron("not a cron"));
        });
    });
});
