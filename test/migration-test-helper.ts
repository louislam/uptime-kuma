import assert from "node:assert";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import zlib from "node:zlib";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { io, Socket } from "socket.io-client";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(__dirname, "..");

/**
 * Get a free TCP port from the OS.
 * @returns A free port
 */
export function getFreePort(): Promise<number> {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.on("error", reject);
        server.listen(0, "127.0.0.1", () => {
            const addr = server.address();
            const port = typeof addr === "object" && addr ? addr.port : 0;
            server.close(() => resolve(port));
        });
    });
}

/**
 * Wait until the server answers HTTP requests.
 * @param url URL to poll
 * @param timeoutMs Maximum time to wait
 */
export async function waitForServer(url: string, timeoutMs = 60000): Promise<void> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        try {
            if ((await fetch(url)).ok) {
                return;
            }
        } catch (e) {
            // Not up yet
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new Error(`Server did not become ready within ${timeoutMs}ms`);
}

/**
 * Emit a socket.io event and await its acknowledgement.
 * @param socket Connected socket
 * @param event Event name
 * @param args Event arguments
 * @returns Acknowledgement payload
 */
export function emitAsync(socket: Socket, event: string, ...args: any[]): Promise<any> {
    return new Promise((resolve) => socket.emit(event, ...args, resolve));
}

/**
 * Assert a socket call succeeded.
 * @param socket Connected socket
 * @param event Event name
 * @param args Event arguments
 * @returns The acknowledgement payload
 */
export async function callOk(socket: Socket, event: string, ...args: any[]): Promise<any> {
    const result = await emitAsync(socket, event, ...args);
    assert.strictEqual(result.ok, true, `${event} failed: ${result.msg}`);
    return result;
}

/**
 * Extract a gzipped SQLite database fixture into a clean data directory.
 * @param fixturePath Path to the .db.gz fixture file
 * @param dataDir Target data directory
 */
export function prepareFixtureDataDir(fixturePath: string, dataDir: string): void {
    assert.ok(fs.existsSync(fixturePath), `fixture not found: ${fixturePath}`);
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, "kuma.db"), zlib.gunzipSync(fs.readFileSync(fixturePath)));
}

/**
 * Extract a Cookie header value from a fetch Response or Headers object.
 * @param headers Response headers
 * @returns Cookie header string
 */
export function cookieFrom(headers: Headers): string {
    return headers
        .getSetCookie()
        .map((cookie) => cookie.split(";")[0])
        .join("; ");
}

/**
 * Spawn an Uptime Kuma server against a data directory, run a callback, and tear down cleanly.
 * @param dataDir Data directory containing kuma.db
 * @param fn Test callback receiving server context
 */
export async function withMigrationServer(
    dataDir: string,
    fn: (ctx: {
        baseUrl: string;
        getServerOutput: () => string;
        connectSocket: (extraHeaders?: Record<string, string>) => Promise<Socket>;
    }) => Promise<void>
): Promise<void> {
    let child;
    const sockets: Socket[] = [];

    try {
        const port = await getFreePort();
        child = spawn(process.execPath, ["--import=tsx", "server/server.js"], {
            cwd: repoRoot,
            env: {
                ...process.env,
                DATA_DIR: dataDir,
                UPTIME_KUMA_PORT: String(port),
                UPTIME_KUMA_DB_TYPE: "sqlite",
            },
            stdio: ["ignore", "pipe", "pipe"],
        });
        let serverOutput = "";
        child.stdout.on("data", (data) => (serverOutput += data.toString()));
        child.stderr.on("data", (data) => (serverOutput += data.toString()));

        const baseUrl = `http://127.0.0.1:${port}`;
        await waitForServer(`${baseUrl}/api/entry-page`);

        const connectSocket = async (extraHeaders?: Record<string, string>): Promise<Socket> => {
            const socket = io(baseUrl, { ...(extraHeaders ? { extraHeaders } : {}), reconnection: false });
            sockets.push(socket);
            await new Promise<void>((resolve, reject) => {
                socket.on("connect", () => resolve());
                socket.on("connect_error", reject);
            });
            return socket;
        };

        await fn({
            baseUrl,
            getServerOutput: () => serverOutput,
            connectSocket,
        });
    } finally {
        for (const socket of sockets) {
            socket.close();
        }
        if (child) {
            child.kill();
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
        try {
            fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
        } catch (e) {
            // Windows/Dropbox can keep a handle on the directory for a moment; the next run cleans it up
        }
    }
}
