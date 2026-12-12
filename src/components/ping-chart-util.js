/**
 * Return the ping value when the monitor was up and has a non-null avgPing, otherwise null.
 * @param {object} datapoint Datapoint with up, avgPing, minPing, maxPing
 * @param {number|null|undefined} value Specific ping field to return (defaults to datapoint.avgPing)
 * @returns {number|null} The ping value or null if filtered out
 */
export function filterPingValue(datapoint, value = datapoint.avgPing) {
    return datapoint.up > 0 && datapoint.avgPing != null ? value : null;
}

/**
 * Push null gap datapoints to separate large time gaps in chart series.
 * @param {string[]} gapX Gap boundary timestamps
 * @param {Array<Array<{x: string, y: number|null}>>} pingSeriesList Line series arrays to receive null points
 * @param {Array<{x: string, y: number|null}>} downData Bar chart down series
 * @param {string[]} colorData Bar chart color series
 * @returns {void}
 */
export function pushGapDatapoints(gapX, pingSeriesList, downData, colorData) {
    for (const x of gapX) {
        for (const series of pingSeriesList) {
            series.push({
                x,
                y: null,
            });
        }
        downData.push({
            x,
            y: null,
        });
        colorData.push("#000");
    }
}

/**
 * Build a line chart dataset with shared PingChart styling.
 * @param {object} options Dataset configuration
 * @param {Array<{x: string, y: number|null}>} options.data Line series data
 * @param {string} options.borderColor Line stroke color
 * @param {string} options.backgroundColor Area fill color
 * @param {string} options.label Legend/tooltip label
 * @returns {object} Chart.js line dataset
 */
export function buildLineDataset({ data, borderColor, backgroundColor, label }) {
    return {
        data,
        fill: "origin",
        tension: 0.2,
        borderColor,
        backgroundColor,
        yAxisID: "y",
        label,
    };
}

/**
 * Build the status bar chart dataset shared by heartbeat and stats chart modes.
 * @param {Array<{x: string, y: number|null}>} downData Down/maintenance count series
 * @param {string[]} colorData Per-bar color list
 * @returns {object} Chart.js bar dataset
 */
export function buildStatusBarDataset(downData, colorData) {
    return {
        type: "bar",
        data: downData,
        borderColor: "#00000000",
        backgroundColor: colorData,
        yAxisID: "y1",
        barThickness: "flex",
        barPercentage: 1,
        categoryPercentage: 1,
        inflateAmount: 0.05,
        label: "status",
    };
}
