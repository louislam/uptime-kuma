/**
 * Minimum number of heartbeats before the elapsed-time row is meaningful.
 * Fewer beats means the monitor is too new to have a real timeline, but the
 * row must still occupy its space so status-page cards keep equal height.
 */
export const MIN_BEATS_FOR_TIMELINE = 5;

/**
 * Whether a monitor has enough heartbeats to show the elapsed-time labels.
 * @param beatCount Number of heartbeats available for the monitor
 * @returns true when the elapsed-time row should show real values
 */
export function hasTimelineDuration(beatCount: number): boolean {
    return beatCount >= MIN_BEATS_FOR_TIMELINE;
}
