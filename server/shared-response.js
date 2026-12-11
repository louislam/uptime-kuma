const { R } = require("redbean-node");
const { log, UP, PENDING, MAINTENANCE } = require("../src/util");

/**
 * Monitor type that evaluates the response of another monitor instead of making its own request.
 */
const SHARED_TYPE = "json-query-shared";

/**
 * Monitor types whose response can be shared with dependents.
 */
const SOURCE_TYPES = ["http", "keyword", "json-query"];

/**
 * Extra time a dependent waits for a source cycle before it records a non-UP beat.
 * Exposed so tests can shorten it.
 */
const watchdog = {
    graceMs: 10 * 1000,
};

/**
 * Most entries a dependent keeps waiting while its current beat runs.
 * Cycles beyond this are folded into one overflow entry, which is stored as a non-UP beat.
 * Exposed so tests can shorten it.
 */
const cycleQueue = {
    maxLength: 50,
};

/**
 * Source monitor ID → (dependent monitor ID → handler)
 * @type {Map<number, Map<number, Function>>}
 */
const subscribers = new Map();

let lastCycleId = 0;

/**
 * Error for failures of the shared source or its body. Upside-down mode never turns it into UP.
 */
class SharedSourceError extends Error {
    /**
     * @param {string} message Heartbeat message
     */
    constructor(message) {
        super(message);
        this.sharedSourceFailure = true;
    }
}

/**
 * Register a dependent to receive every cycle of a source.
 * A second call for the same dependent replaces its handler.
 * @param {number} sourceId Source monitor ID
 * @param {number} dependentId Dependent monitor ID
 * @param {Function} handler Called with each cycle
 * @returns {void}
 */
function subscribe(sourceId, dependentId, handler) {
    sourceId = Number(sourceId);
    if (!subscribers.has(sourceId)) {
        subscribers.set(sourceId, new Map());
    }
    subscribers.get(sourceId).set(Number(dependentId), handler);
}

/**
 * Remove a dependent, but only if the handler is still the registered one,
 * so stopping an old instance never removes the instance that replaced it.
 * @param {number} sourceId Source monitor ID
 * @param {number} dependentId Dependent monitor ID
 * @param {Function} handler Handler given to subscribe()
 * @returns {void}
 */
function unsubscribe(sourceId, dependentId, handler) {
    sourceId = Number(sourceId);
    const subs = subscribers.get(sourceId);
    if (!subs) {
        return;
    }
    if (subs.get(Number(dependentId)) === handler) {
        subs.delete(Number(dependentId));
    }
    if (subs.size === 0) {
        subscribers.delete(sourceId);
    }
}

/**
 * Number of dependents currently registered for a source
 * @param {number} sourceId Source monitor ID
 * @returns {number} Count
 */
function subscriberCount(sourceId) {
    return subscribers.get(Number(sourceId))?.size ?? 0;
}

/**
 * Hand one source cycle to every registered dependent.
 * Handlers run on a later microtask, so the source never waits for them,
 * and a handler that throws affects neither the source nor its siblings.
 * @param {number} sourceId Source monitor ID
 * @param {object} result Cycle result built by the source beat
 * @returns {number} Number of dependents the cycle was handed to
 */
function dispatch(sourceId, result) {
    const subs = subscribers.get(Number(sourceId));
    if (!subs || subs.size === 0) {
        return 0;
    }

    const cycle = Object.freeze({
        ...result,
        sourceId: Number(sourceId),
        cycleId: ++lastCycleId,
    });

    for (const [dependentId, handler] of subs) {
        Promise.resolve()
            .then(() => handler(cycle))
            .catch((e) => {
                log.error("shared-response", `Dependent #${dependentId} failed to receive a cycle: ${e.message}`);
            });
    }
    return subs.size;
}

/**
 * Raw text of a cycle's body, or undefined when there is no text to parse.
 * A request that bypasses the raw-body capture, such as NTLM, only has Axios' parsed data,
 * which is serialized again.
 * @param {object} cycle Source cycle
 * @returns {string|undefined} Body text
 */
function bodyTextOf(cycle) {
    if (typeof cycle.rawBody === "string") {
        return cycle.rawBody;
    }
    if (cycle.data !== null && typeof cycle.data === "object" && !Buffer.isBuffer(cycle.data)) {
        return JSON.stringify(cycle.data);
    }
    return undefined;
}

/**
 * Whether a cycle could not have produced UP for any dependent
 * @param {object} cycle Source cycle
 * @returns {boolean} True when the request failed or the body is not valid JSON
 */
function isFailedCycle(cycle) {
    if (cycle.maintenance) {
        return false;
    }
    if (!cycle.ok) {
        return true;
    }
    try {
        JSON.parse(bodyTextOf(cycle));
        return false;
    } catch {
        return true;
    }
}

/**
 * Add a cycle to a dependent's waiting cycles, oldest first. When the queue is full, the oldest
 * waiting cycles are folded into one overflow entry at its head instead of being dropped, so a
 * stalled dependent cannot grow without limit and the gap still reaches its history.
 * The overflow entry is stored at the time of the newest cycle it replaces.
 * @param {object[]} queue Waiting entries of one dependent, oldest first
 * @param {object} cycle Cycle handed over by dispatch()
 * @param {string} monitorName Dependent name, for the warning
 * @returns {void}
 */
function enqueueCycle(queue, cycle, monitorName) {
    queue.push(cycle);
    while (queue.length > cycleQueue.maxLength && queue.length > 1) {
        const overflow = queue[0].overflow
            ? queue.shift()
            : { overflow: true, sourceId: cycle.sourceId, skipped: 0, failed: 0, time: null };
        const skipped = queue.shift();
        overflow.skipped++;
        if (isFailedCycle(skipped)) {
            overflow.failed++;
        }
        overflow.time = skipped.time;
        queue.unshift(overflow);
        log.warn(
            "shared-response",
            `[${monitorName}] More than ${cycleQueue.maxLength} source cycles are waiting; skipped cycle #${skipped.cycleId}`
        );
    }
}

/**
 * Classify a failed request
 * @param {Error} error Error thrown by the request
 * @returns {"timeout"|"status"|"network"} Kind of failure
 */
function errorKindOf(error) {
    if (
        error?.name === "CanceledError" ||
        error?.code === "ECONNABORTED" ||
        error?.code === "ETIMEDOUT" ||
        (typeof error?.message === "string" && error.message.includes("timeout"))
    ) {
        return "timeout";
    }
    if (error?.response) {
        return "status";
    }
    return "network";
}

/**
 * How long a dependent waits for the next cycle of a source
 * @param {object} source Source monitor (interval, retryInterval, timeout in seconds)
 * @returns {number} Milliseconds
 */
function watchdogMs(source) {
    const interval = Math.max(Number(source?.interval) || 0, Number(source?.retryInterval) || 0, 1);
    const timeout = Number(source?.timeout) > 0 ? Number(source.timeout) : interval * 0.8;
    return Math.round((interval + timeout) * 1000 + watchdog.graceMs);
}

/**
 * Check the source of a shared JSON Query monitor before it is saved, and copy the
 * source's interval so the dependent's statistics use the same cadence.
 * @param {object} monitor Dependent monitor bean
 * @returns {Promise<object>} The source monitor
 * @throws {Error} When the source is missing, foreign, unsupported or the monitor itself
 */
async function validateSharedSource(monitor) {
    const sourceId = Number(monitor.getConfigValue("sourceMonitorId"));
    if (!Number.isInteger(sourceId) || sourceId <= 0) {
        throw new Error("Source monitor is required.");
    }
    if (monitor.id && Number(monitor.id) === sourceId) {
        throw new Error("A monitor cannot use itself as its source.");
    }

    const source = await R.findOne("monitor", " id = ? ", [sourceId]);
    if (!source || String(source.user_id) !== String(monitor.user_id)) {
        throw new Error("Source monitor not found.");
    }
    if (!SOURCE_TYPES.includes(source.type)) {
        throw new Error("Source monitor must be an HTTP(s), HTTP(s) - Keyword or HTTP(s) - Json Query monitor.");
    }

    if (!monitor.jsonPath) {
        throw new Error("Json Query Expression is required.");
    }
    if (!monitor.jsonPathOperator) {
        throw new Error("Condition is required.");
    }
    if (monitor.expectedValue === undefined || monitor.expectedValue === null || monitor.expectedValue === "") {
        throw new Error("Expected Value is required.");
    }

    monitor.setConfigValue("sourceMonitorId", sourceId);
    monitor.interval = source.interval;
    monitor.retryInterval = source.interval;
    monitor.retry_only_on_status_code_failure = false;
    return source;
}

/**
 * Copy a source's interval to its shared JSON Query dependents after the source is edited,
 * so their stored and displayed interval matches the cadence they are evaluated at.
 * @param {object} source Source monitor bean
 * @returns {Promise<number[]>} IDs of the dependents whose interval changed
 */
async function syncDependentIntervals(source) {
    const dependents = await R.find("monitor", " type = ? AND user_id = ? ", [SHARED_TYPE, source.user_id]);
    const updated = [];
    for (const dependent of dependents) {
        if (Number(dependent.getConfigValue("sourceMonitorId")) !== Number(source.id)) {
            continue;
        }
        if (dependent.interval === source.interval && dependent.retryInterval === source.interval) {
            continue;
        }
        await R.knex("monitor").where("id", dependent.id).update({
            interval: source.interval,
            retry_interval: source.interval,
        });
        updated.push(dependent.id);
    }
    return updated;
}

/**
 * Explain why no cycle arrived from the source, or report maintenance.
 * @param {object} monitor Dependent monitor
 * @param {object} bean Heartbeat being built
 * @param {number} waitedMs How long the dependent waited
 * @param {Function} isUnderMaintenance Monitor.isUnderMaintenance
 * @returns {Promise<void>}
 * @throws {SharedSourceError} Always, unless the source is under maintenance
 */
async function explainMissingCycle(monitor, bean, waitedMs, isUnderMaintenance) {
    const sourceId = Number(monitor.getConfigValue("sourceMonitorId"));
    const source = sourceId ? await R.findOne("monitor", " id = ? ", [sourceId]) : null;

    if (!source || String(source.user_id) !== String(monitor.user_id)) {
        throw new SharedSourceError("Source monitor not found");
    }
    if (!SOURCE_TYPES.includes(source.type)) {
        throw new SharedSourceError(`Source monitor #${sourceId} is not an HTTP(s), keyword or JSON Query monitor`);
    }
    if (await isUnderMaintenance(sourceId)) {
        bean.status = MAINTENANCE;
        bean.msg = `Source monitor #${sourceId} is under maintenance`;
        return;
    }
    if (!source.active) {
        throw new SharedSourceError(`Source monitor #${sourceId} is paused`);
    }
    throw new SharedSourceError(`No response from source monitor #${sourceId} within ${Math.round(waitedMs / 1000)}s`);
}

/**
 * Evaluate one waiting entry (a source cycle or an overflow summary) for a dependent
 * and fill in the heartbeat.
 * An overflow without failures is PENDING, never UP, because the skipped results are unknown.
 * The body is parsed here first, because evaluateJsonQuery silently treats invalid JSON as a string.
 * @param {object} monitor Dependent monitor (jsonPath, jsonPathOperator, expectedValue)
 * @param {object} bean Heartbeat being built
 * @param {object} cycle Entry taken from the dependent's queue
 * @param {Function} evaluateJsonQuery JSONata evaluation shared with json-query monitors
 * @returns {Promise<void>}
 * @throws {Error} When the source failed, the body is not JSON or the query does not pass
 */
async function evaluateSharedCycle(monitor, bean, cycle, evaluateJsonQuery) {
    if (cycle.overflow) {
        const msg = `Skipped ${cycle.skipped} source cycles (${cycle.failed} failed) while busy`;
        if (cycle.failed > 0) {
            throw new SharedSourceError(msg);
        }
        bean.status = PENDING;
        bean.msg = msg;
        return;
    }

    if (cycle.maintenance) {
        bean.status = MAINTENANCE;
        bean.msg = `Source monitor #${cycle.sourceId} is under maintenance`;
        return;
    }

    if (!cycle.ok) {
        throw new SharedSourceError(`Source request failed: ${cycle.errorMessage}`);
    }

    bean.ping = cycle.ping;

    const body = bodyTextOf(cycle);
    try {
        JSON.parse(body);
    } catch {
        throw new SharedSourceError(`Shared response is not valid JSON (HTTP ${cycle.statusCode})`);
    }

    const { status, response } = await evaluateJsonQuery(
        body,
        monitor.jsonPath,
        monitor.jsonPathOperator,
        monitor.expectedValue
    );

    if (status) {
        bean.status = UP;
        bean.msg = `JSON query passes (comparing ${response} ${monitor.jsonPathOperator} ${monitor.expectedValue})`;
    } else {
        throw new Error(
            `JSON query does not pass (comparing ${response} ${monitor.jsonPathOperator} ${monitor.expectedValue})`
        );
    }
}

module.exports = {
    SHARED_TYPE,
    SOURCE_TYPES,
    SharedSourceError,
    watchdog,
    cycleQueue,
    subscribe,
    unsubscribe,
    subscriberCount,
    dispatch,
    enqueueCycle,
    isFailedCycle,
    errorKindOf,
    watchdogMs,
    validateSharedSource,
    syncDependentIntervals,
    explainMissingCycle,
    evaluateSharedCycle,
};
