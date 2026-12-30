import { DOWN, MAINTENANCE, PENDING, UP } from "./util";

export interface BeatStatusEntry {
    text: string;
    color: string;
}

/** Translator signature of the app ($t) */
export type Translate = (key: string) => string;

/**
 * Display text and color for a heartbeat status
 * @param translate Translation function
 * @param beat Latest heartbeat, if any
 * @returns Status entry for the dashboard
 */
export function beatStatusEntry(translate: Translate, beat: { status?: number } | undefined): BeatStatusEntry {
    if (!beat) {
        return { text: translate("Unknown"), color: "secondary" };
    }

    switch (beat.status) {
        case UP:
            return { text: translate("Up"), color: "primary" };
        case DOWN:
            return { text: translate("Down"), color: "danger" };
        case PENDING:
            return { text: translate("Pending"), color: "warning" };
        case MAINTENANCE:
            return { text: translate("statusMaintenance"), color: "maintenance" };
        default:
            return { text: translate("Unknown"), color: "secondary" };
    }
}

/**
 * Check whether the next check uses the retry interval, including after the last pending beat.
 * @param beat Latest heartbeat
 * @param beat.status Latest heartbeat status
 * @param beat.retries Retry count reported with the heartbeat
 * @param maxRetries Configured retry limit
 * @returns Whether to use the retry interval
 */
export function isRetryDue(beat: { status: number; retries?: number }, maxRetries: number): boolean {
    return beat.status === PENDING && beat.retries !== undefined && beat.retries <= maxRetries;
}

/** Reactive containers the socket mixin updates per beat */
export interface BeatState {
    lastHeartbeatList: Record<number, unknown>;
    statusList: Record<number, BeatStatusEntry>;
    lastBeatRaw: Record<number, unknown>;
}

/**
 * Store the newest beat of a monitor, in place, so a beat stays O(1)
 * @param state Mixin state
 * @param monitorID Monitor id
 * @param beat Latest heartbeat
 * @param entry Display status for the heartbeat
 * @returns void
 */
export function applyBeat(state: BeatState, monitorID: number, beat: unknown, entry: BeatStatusEntry): void {
    state.lastHeartbeatList[monitorID] = beat;
    state.statusList[monitorID] = entry;
    state.lastBeatRaw[monitorID] = beat;
}

/**
 * Store the latest-beat payload without shrinking a history that loaded first.
 * @param heartbeatList Heartbeats per monitor
 * @param monitorID Monitor id
 * @param beats Latest beats from the server
 * @returns void
 */
export function applyLatestBeats(
    heartbeatList: Record<number | string, unknown[]>,
    monitorID: number | string,
    beats: unknown[]
): void {
    const current = heartbeatList[monitorID];
    if (current && current.length > beats.length) {
        return;
    }
    heartbeatList[monitorID] = beats;
}

/**
 * Store the newest beat of each monitor from a REST heartbeat payload
 * @param state Mixin state
 * @param heartbeatList Beats per monitor, oldest first
 * @param translate Translation function
 * @returns void
 */
export function applyHeartbeatSnapshot(
    state: BeatState,
    heartbeatList: Record<number | string, unknown[]>,
    translate: Translate
): void {
    for (const monitorID in heartbeatList) {
        const beats = heartbeatList[monitorID];
        if (!beats || beats.length === 0) {
            continue;
        }
        const beat = beats[beats.length - 1];
        applyBeat(state, Number(monitorID), beat, beatStatusEntry(translate, beat));
    }
}
