export interface CompactPreloadData {
    paths: Map<number, string[]>;
    activeStatus: Map<number, boolean>;
    childrenIDs: Map<number, number[]>;
    tags: Map<number, unknown[]>;
}

export interface CompactMonitor {
    id: number;
    name: string;
    type: string;
    active: boolean | undefined;
    parent: number | null;
    childrenIDs: number[];
    tags: unknown[];
    path: string[];
    pathName: string;
    interval: number;
    weight: number | null;
    sourceMonitorId?: number | null;
}

/**
 * Source monitor ID of a json-query-shared monitor, read from its config
 * @param config Monitor config (JSON string or object)
 * @returns Source monitor ID, or null
 */
function readSourceMonitorId(config: unknown): number | null {
    let parsed = config;
    if (typeof config === "string") {
        try {
            parsed = JSON.parse(config);
        } catch {
            return null;
        }
    }
    const id = (parsed as { sourceMonitorId?: unknown } | null)?.sourceMonitorId;
    return typeof id === "number" ? id : null;
}

/**
 * Fields the dashboard needs for one monitor. toJSON() builds ~60 fields per
 * monitor, which costs over a second for thousands of monitors at login.
 * @param monitor Monitor bean
 * @param preloadData Data prepared for the whole list
 * @returns Slim monitor payload
 */
export function toCompactMonitor(
    monitor: {
        id: number;
        name: string;
        type: string;
        parent?: number | null;
        interval: number;
        weight?: number | null;
        config?: unknown;
    },
    preloadData: CompactPreloadData
): CompactMonitor {
    const path = preloadData.paths.get(monitor.id) || [];

    const compact: CompactMonitor = {
        id: monitor.id,
        name: monitor.name,
        type: monitor.type,
        active: preloadData.activeStatus.get(monitor.id),
        parent: monitor.parent ?? null,
        childrenIDs: preloadData.childrenIDs.get(monitor.id) || [],
        tags: preloadData.tags.get(monitor.id) || [],
        path,
        pathName: path.join(" / "),
        interval: monitor.interval,
        weight: monitor.weight ?? null,
    };

    // The delete dialog counts the dependents of a source from this list
    if (monitor.type === "json-query-shared") {
        compact.sourceMonitorId = readSourceMonitorId(monitor.config);
    }

    return compact;
}
