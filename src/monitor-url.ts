import { MAX_BROWSER_URLS } from "./util";

// MariaDB TEXT capacity, measured in UTF-8 bytes (also enforced on SQLite).
export const MAX_BROWSER_URL_BYTES = 65535;

/** Validate API input without interpreting strings as CSV or rewriting URLs. */
export function browserUrlsFromPayload(value: unknown): string[] {
    const urls = Array.isArray(value) ? value : [value];
    if (!urls.length || urls.length > MAX_BROWSER_URLS) {
        throw new Error(`Expected 1 to ${MAX_BROWSER_URLS} browser URLs`);
    }
    return urls.map((value) => {
        if (typeof value !== "string" || !value.trim()) {
            throw new Error("Invalid browser URL");
        }
        const target = value.trim();
        if (!["http:", "https:"].includes(new URL(target).protocol)) {
            throw new Error("Invalid url protocol, only http and https are allowed.");
        }
        return target;
    });
}

/** Encode only validated targets; a single URL remains a legacy string. */
export function browserUrlsToStorage(value: unknown): string {
    const urls = browserUrlsFromPayload(value);
    const stored = urls.length === 1 ? urls[0] : urls.map((url) => `"${url.replaceAll('"', '""')}"`).join(",");
    if (new TextEncoder().encode(stored).length > MAX_BROWSER_URL_BYTES) {
        throw new Error(`Browser URLs exceed ${MAX_BROWSER_URL_BYTES} UTF-8 bytes`);
    }
    return stored;
}

/** Decode the strictly quoted internal CSV format, preserving legacy commas. */
export function browserUrlsFromStorage(stored: string): string[] {
    if (typeof stored !== "string" || !stored.startsWith('"')) {
        return browserUrlsFromPayload(stored);
    }
    const urls: string[] = [];
    let i = 0;
    while (i < stored.length) {
        if (stored[i++] !== '"') {
            throw new Error("Malformed browser URL CSV");
        }
        let value = "";
        let closed = false;
        while (i < stored.length) {
            const char = stored[i++];
            if (char !== '"') {
                value += char;
            } else if (stored[i] === '"') {
                value += '"';
                i++;
            } else {
                closed = true;
                break;
            }
        }
        if (!closed) {
            throw new Error("Malformed browser URL CSV");
        }
        urls.push(value);
        if (i === stored.length) {
            break;
        }
        if (stored[i++] !== "," || i === stored.length) {
            throw new Error("Malformed browser URL CSV");
        }
    }
    return browserUrlsFromPayload(urls);
}

/** API projection is a string for one target and an array for multiple targets. */
export function browserUrlsToPayload(stored: string): string | string[] {
    const urls = browserUrlsFromStorage(stored);
    return urls.length === 1 ? urls[0] : urls;
}

/** Project a public API URL to one destination without mutating the list. */
export function primaryMonitorUrl(value: string | string[] | null | undefined): string | null | undefined {
    return Array.isArray(value) ? value[0] : value;
}

/** Validate the type boundary before handing values to the ORM. */
export function monitorUrlToStorage(type: string, value: unknown): string | null | undefined {
    if (type === "real-browser") {
        return browserUrlsToStorage(value);
    }
    if (value !== null && value !== undefined && typeof value !== "string") {
        throw new Error("This monitor type requires a single URL string");
    }
    return value as string | null | undefined;
}
