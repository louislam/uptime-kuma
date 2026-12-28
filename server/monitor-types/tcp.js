const net = require("net");
const { MonitorType } = require("./monitor-type");
const { UP } = require("../../src/util");

const DEFAULT_TIMEOUT_MS = 5000;

/**
 * Send TCP request to specified hostname and port
 * @param {string} hostname Hostname / address of machine
 * @param {number} port TCP port to test
 * @param {number} [timeout] Timeout in ms
 * @returns {Promise<number>} Elapsed time in ms rounded to nearest integer
 */
const tcping = (hostname, port, timeout = DEFAULT_TIMEOUT_MS) => {
    return new Promise((resolve, reject) => {
        const socket = new net.Socket();
        const start = process.hrtime.bigint();
        let settled = false;

        const done = (fn, value) => {
            if (settled) {
                return;
            }
            settled = true;
            fn(value);
        };

        socket.setTimeout(timeout);

        socket.once("connect", () => {
            const ms = Number(process.hrtime.bigint() - start) / 1e6;
            // Drain any server-first banner (e.g. MySQL handshake) and send a clean FIN
            // instead of destroy(), which sends RST and increments MySQL max_connect_errors.
            socket.resume();
            socket.end();
            done(resolve, Math.round(ms));
        });

        socket.once("timeout", () => {
            socket.destroy();
            done(reject, new Error("Connection timed out"));
        });

        socket.once("error", (err) => {
            socket.destroy();
            done(reject, err);
        });

        socket.connect(port, hostname);
    });
};

class TCPMonitorType extends MonitorType {
    name = "port";

    /**
     * @inheritdoc
     */
    async check(monitor, heartbeat, _server) {
        try {
            const resp = await tcping(monitor.hostname, monitor.port);
            heartbeat.ping = resp;
            heartbeat.msg = `${resp} ms`;
            heartbeat.status = UP;
        } catch {
            throw new Error("Connection failed");
        }
    }
}

module.exports = {
    TCPMonitorType,
};
