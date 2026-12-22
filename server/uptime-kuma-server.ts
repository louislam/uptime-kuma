import express from "express";
import https from "node:https";
import fs from "node:fs";
import http from "node:http";
import { Server, type Socket } from "socket.io";
import type { IncomingHttpHeaders } from "node:http";
import { R } from "redbean-node";
import { log, isDevEnv, devOriginList } from "../src/util";
import Database from "./database";
import checkVersion from "./check-version";
import util from "node:util";
import { Settings } from "./settings";
import dayjs from "dayjs";
import { execAsync } from "./util";
import path from "node:path";
import axios from "axios";
import packageJson from "../package.json";
import { isSSL, sslKey, sslCert, sslKeyPassphrase } from "./config";
import { getSession, getDisableAuthSession } from "./better-auth";
import { toCompactMonitor, type CompactMonitorSource } from "./compact-monitor";
import type { Bean } from "redbean-node/dist/bean";
import qs from "qs";
import type { MonitorType } from "./monitor-types/monitor-type";
import type Maintenance from "./model/maintenance";
import type MonitorModel from "./model/monitor";
import type { AuthenticatedSocket } from "./types";

/**
 * The Uptime Kuma server: express app, socket.io server, monitors and maintenances.
 */
export class UptimeKumaServer {
    /**
     * Current server instance
     */
    static instance: UptimeKumaServer | null = null;

    /**
     * Main monitor list
     */
    monitorList: Record<number, MonitorModel> = {};

    /**
     * Main maintenance list
     */
    maintenanceList: Record<number, Maintenance> = {};

    entryPage = "dashboard";
    app!: express.Express;
    httpServer!: http.Server | https.Server;
    io!: Server;

    /**
     * Cache Index HTML
     */
    indexHTML = "";

    /**
     * Registered monitor types
     */
    static monitorTypeList: Record<string, MonitorType> = {};

    /**
     * Get the current instance of the server if it exists, otherwise
     * create a new instance.
     * @returns {UptimeKumaServer} Server instance
     */
    static getInstance(): UptimeKumaServer {
        if (UptimeKumaServer.instance == null) {
            UptimeKumaServer.instance = new UptimeKumaServer();
        }
        return UptimeKumaServer.instance!;
    }

    /**
     *
     */
    constructor() {
        // Set axios default user-agent to Uptime-Kuma/version
        axios.defaults.headers.common["User-Agent"] = this.getUserAgent();

        // Set default axios timeout to 5 minutes instead of infinity
        axios.defaults.timeout = 300 * 1000;

        log.info("server", "Creating express and socket.io instance");
        this.app = express();

        // Keep the first value of repeated query parameters instead of an array
        this.app.set("query parser", (queryString: string) => {
            return qs.parse(queryString, { duplicates: "first" });
        });

        if (isSSL) {
            log.info("server", "Server Type: HTTPS");
            this.httpServer = https.createServer(
                {
                    key: fs.readFileSync(sslKey),
                    cert: fs.readFileSync(sslCert),
                    passphrase: sslKeyPassphrase,
                },
                this.app
            );
        } else {
            log.info("server", "Server Type: HTTP");
            this.httpServer = http.createServer(this.app);
        }

        try {
            this.indexHTML = fs.readFileSync("./dist/index.html").toString();
        } catch (e) {
            // "dist/index.html" is not necessary for development
            if (process.env.NODE_ENV !== "development") {
                log.error("server", "Error: Cannot find 'dist/index.html', did you install correctly?");
                process.exit(1);
            }
        }

        // Set Monitor Types
        UptimeKumaServer.monitorTypeList["real-browser"] = new RealBrowserMonitorType();
        UptimeKumaServer.monitorTypeList["ping"] = new PingMonitorType();
        UptimeKumaServer.monitorTypeList["tailscale-ping"] = new TailscalePing();
        UptimeKumaServer.monitorTypeList["websocket-upgrade"] = new WebSocketMonitorType();
        UptimeKumaServer.monitorTypeList["dns"] = new DnsMonitorType();
        UptimeKumaServer.monitorTypeList["postgres"] = new PostgresMonitorType();
        UptimeKumaServer.monitorTypeList["mqtt"] = new MqttMonitorType();
        UptimeKumaServer.monitorTypeList["smtp"] = new SMTPMonitorType();
        UptimeKumaServer.monitorTypeList["group"] = new GroupMonitorType();
        UptimeKumaServer.monitorTypeList["snmp"] = new SNMPMonitorType();
        UptimeKumaServer.monitorTypeList["grpc-keyword"] = new GrpcKeywordMonitorType();
        UptimeKumaServer.monitorTypeList["mongodb"] = new MongodbMonitorType();
        UptimeKumaServer.monitorTypeList["rabbitmq"] = new RabbitMqMonitorType();
        UptimeKumaServer.monitorTypeList["sip-options"] = new SIPMonitorType();
        UptimeKumaServer.monitorTypeList["gamedig"] = new GameDigMonitorType();
        UptimeKumaServer.monitorTypeList["steam"] = new SteamMonitorType();
        UptimeKumaServer.monitorTypeList["port"] = new TCPMonitorType();
        UptimeKumaServer.monitorTypeList["manual"] = new ManualMonitorType();
        UptimeKumaServer.monitorTypeList["globalping"] = new GlobalpingMonitorType(this.getUserAgent());
        UptimeKumaServer.monitorTypeList["redis"] = new RedisMonitorType();
        UptimeKumaServer.monitorTypeList["pm2"] = new PM2MonitorType();
        UptimeKumaServer.monitorTypeList["system-service"] = new SystemServiceMonitorType();
        UptimeKumaServer.monitorTypeList["sqlserver"] = new MssqlMonitorType();
        UptimeKumaServer.monitorTypeList["mysql"] = new MysqlMonitorType();
        UptimeKumaServer.monitorTypeList["sftp"] = new SFTPMonitorType();
        UptimeKumaServer.monitorTypeList["oracledb"] = new OracleDbMonitorType();
        UptimeKumaServer.monitorTypeList["ntp"] = new NTPMonitorType();

        // Allow all CORS origins (polling) in development
        let cors = undefined;
        if (isDevEnv()) {
            cors = {
                origin: devOriginList,
                credentials: true,
                methods: ["GET", "POST"],
            };
        }

        this.io = new Server(this.httpServer, {
            cors,
            cookie: true,
            perMessageDeflate: {
                threshold: 1024,
            },
            // Compress polling responses too. The login burst is several MB of JSON;
            // without this it is sent uncompressed while the client is still on polling.
            httpCompression: {
                threshold: 1024,
            },
            allowRequest: async (req, callback) => {
                let transport;
                // engine.io sets _query, but its types do not declare it
                const engineRequest = req as typeof req & { _query?: { transport?: string } };
                // It should be always true, but just in case, because this property is not documented
                if (engineRequest._query) {
                    transport = engineRequest._query.transport;
                } else {
                    log.error("socket", "Ops!!! Cannot get transport type, assume that it is polling");
                    transport = "polling";
                }

                const clientIP = await this.getClientIPwithProxy(req.connection.remoteAddress, req.headers);
                log.info("socket", `New ${transport} connection, IP = ${clientIP}`);

                // The following check is only for websocket connections, polling connections are already protected by CORS
                if (transport === "polling") {
                    callback(null, true);
                } else if (transport === "websocket") {
                    const bypass = process.env.UPTIME_KUMA_WS_ORIGIN_CHECK === "bypass";
                    if (bypass) {
                        log.info("auth", "WebSocket origin check is bypassed");
                        callback(null, true);
                    } else if (!req.headers.origin) {
                        log.info("auth", "WebSocket with no origin is allowed");
                        callback(null, true);
                    } else {
                        let host = req.headers.host;
                        let origin = req.headers.origin;

                        try {
                            let originURL = new URL(origin);
                            let xForwardedFor;
                            if (await Settings.get("trustProxy")) {
                                xForwardedFor = req.headers["x-forwarded-for"];
                            }

                            if (host !== originURL.host && xForwardedFor !== originURL.host) {
                                callback(null, false);
                                log.error("auth", `Origin (${origin}) does not match host (${host}), IP: ${clientIP}`);
                            } else {
                                callback(null, true);
                            }
                        } catch (e) {
                            // Invalid origin url, probably not from browser
                            callback(null, false);
                            log.error("auth", `Invalid origin url (${origin}), IP: ${clientIP}`);
                        }
                    }
                }
            },
        });
    }

    /**
     * Initialise app after the database has been set up
     * @returns {Promise<void>}
     */
    async initAfterDatabaseReady() {
        // Screenshots
        this.app.use("/screenshots", async (req, res, next) => {
            try {
                let session;
                if (!(await Settings.get("disableAuth"))) {
                    session = await getSession(req.headers.cookie);
                } else {
                    session = await getDisableAuthSession();
                }
                if (session) {
                    express.static(Database.screenshotDir)(req, res, next);
                } else {
                    res.sendStatus(401);
                }
            } catch (_) {
                res.sendStatus(401);
            }
        });

        process.env.TZ = await this.getTimezone();
        dayjs.tz.setDefault(process.env.TZ);
        log.debug("DEBUG", "Timezone: " + process.env.TZ);
        log.debug("DEBUG", "Current Time: " + dayjs.tz().format());

        await this.loadMaintenanceList();
    }

    /**
     * Send list of monitors to client
     * @param {Socket} socket Socket to send list on
     * @returns {Promise<object>} List of monitors
     */
    async sendMonitorList(socket: AuthenticatedSocket) {
        let list = await this.getMonitorJSONList(null, true);
        this.io.to(socket.userID).emit("monitorList", list);
        return list;
    }

    /**
     * Update Monitor into list
     * @param {Socket} socket Socket to send list on
     * @param {number} monitorID update or deleted monitor id
     * @returns {Promise<void>}
     */
    async sendUpdateMonitorIntoList(socket: AuthenticatedSocket, monitorID: number) {
        let list = await this.getMonitorJSONList(monitorID);
        if (list && list[monitorID]) {
            this.io.to(socket.userID).emit("updateMonitorIntoList", list);
        }
    }

    /**
     * Delete Monitor from list
     * @param {Socket} socket Socket to send list on
     * @param {number} monitorID update or deleted monitor id
     * @returns {Promise<void>}
     */
    async sendDeleteMonitorFromList(socket: AuthenticatedSocket, monitorID: number) {
        this.io.to(socket.userID).emit("deleteMonitorFromList", monitorID);
    }

    /**
     * Get a list of monitors, optionally filtered to a single monitor.
     * @param {number} monitorID - The ID of monitor for.
     * @param {boolean} compact - Send only the fields the dashboard needs
     * @returns {Promise<object>} A promise that resolves to an object with monitor IDs as keys and monitor objects as values.
     *
     * Generated by Trelent
     */
    async getMonitorJSONList(monitorID: number | null = null, compact = false) {
        let queryKeys: string[] = [];
        let queryParams: number[] = [];

        if (monitorID) {
            queryKeys.push(" id = ? ");
            queryParams.push(monitorID);
        }

        const query = queryKeys.join(" AND ");
        const orderBy = "ORDER BY weight DESC, name";

        let monitorList;

        if (queryKeys.length === 0) {
            monitorList = await R.findAll("monitor", orderBy, queryParams);
        } else {
            monitorList = await R.find("monitor", query + orderBy, queryParams);
        }

        const monitorData = monitorList.map((monitor) => ({
            id: monitor.id,
            active: monitor.active,
            name: monitor.name,
        }));
        const preloadData = await Monitor.preparePreloadData(monitorData);

        const result: Record<number, unknown> = {};
        monitorList.forEach((monitor) => {
            result[monitor.id] = compact
                ? toCompactMonitor(monitor as Bean & CompactMonitorSource, preloadData)
                : monitor.toJSON(preloadData);
        });
        return result;
    }

    /**
     * Send maintenance list to client
     * @param {Socket} socket Socket.io instance to send to
     * @returns {Promise<object>} Maintenance list
     */
    async sendMaintenanceList(socket: AuthenticatedSocket) {
        return await this.sendMaintenanceListToDashboard();
    }

    /**
     * Send the maintenance list to the dashboard
     * @returns {Promise<object>} Maintenance list
     */
    async sendMaintenanceListToDashboard() {
        let list = await this.getMaintenanceJSONList();
        this.io.to(socketRoom).emit("maintenanceList", list);
        return list;
    }

    /**
     * Get a list of maintenances
     * @returns {Promise<object>} A promise that resolves to an object with maintenance IDs as keys and maintenances objects as values.
     */
    async getMaintenanceJSONList() {
        let result: Record<string, unknown> = {};
        for (let maintenanceID in this.maintenanceList) {
            result[maintenanceID] = await this.maintenanceList[maintenanceID].toJSON();
        }
        return result;
    }

    /**
     * Load maintenance list and run
     * @returns {Promise<void>}
     */
    async loadMaintenanceList() {
        // redbean returns Maintenance model instances for the maintenance table
        let maintenanceList = (await R.findAll("maintenance", " ORDER BY end_date DESC, title", [])) as Maintenance[];

        for (let maintenance of maintenanceList) {
            this.maintenanceList[maintenance.id] = maintenance;
            // @ts-expect-error BUG: passes the server as `throwError`, so errors are rethrown from this un-awaited call
            maintenance.run(this);
        }
    }

    /**
     * Retrieve a specific maintenance
     * @param {number} maintenanceID ID of maintenance to retrieve
     * @returns {(object|null)} Maintenance if it exists
     */
    getMaintenance(maintenanceID: number) {
        if (this.maintenanceList[maintenanceID]) {
            return this.maintenanceList[maintenanceID];
        }
        return null;
    }

    /**
     * Write error to log file
     * @param {any} error The error to write
     * @param {boolean} outputToConsole Should the error also be output to console?
     * @returns {void}
     */
    static errorLog(error: unknown, outputToConsole = true) {
        const errorLogStream = fs.createWriteStream(path.join(Database.dataDir, "/error.log"), {
            flags: "a",
        });

        errorLogStream.on("error", () => {
            log.info("", "Cannot write to error.log");
        });

        if (errorLogStream) {
            const dateTime = R.isoDateTime();
            errorLogStream.write(`[${dateTime}] ` + util.format(error) + "\n");

            if (outputToConsole) {
                console.error(error);
            }
        }

        errorLogStream.end();
    }

    /**
     * Get the IP of the client connected to the socket
     * @param {Socket} socket Socket to query
     * @returns {Promise<string>} IP of client
     */
    getClientIP(socket: Socket) {
        return this.getClientIPwithProxy(socket.client.conn.remoteAddress, socket.client.conn.request.headers);
    }

    /**
     * @param {string} clientIP Raw client IP
     * @param {IncomingHttpHeaders} headers HTTP headers
     * @returns {Promise<string>} Client IP with proxy (if trusted)
     */
    async getClientIPwithProxy(clientIP: string | undefined, headers: IncomingHttpHeaders) {
        if (clientIP === undefined) {
            clientIP = "";
        }

        if (await Settings.get("trustProxy")) {
            const forwardedFor = headers["x-forwarded-for"];

            return (
                (typeof forwardedFor === "string" ? forwardedFor.split(",")[0].trim() : null) ||
                headers["x-real-ip"] ||
                clientIP.replace(/^::ffff:/, "")
            );
        } else {
            return clientIP.replace(/^::ffff:/, "");
        }
    }

    /**
     * Attempt to get the current server timezone
     * If this fails, fall back to environment variables and then make a
     * guess.
     * @returns {Promise<string>} Current timezone
     */
    async getTimezone(): Promise<string> {
        // From process.env.TZ
        try {
            if (process.env.TZ) {
                this.checkTimezone(process.env.TZ);
                return process.env.TZ;
            }
        } catch (e) {
            log.warn("timezone", (e as Error).message + " in process.env.TZ");
        }

        let timezone = await Settings.get("serverTimezone");

        // From Settings
        try {
            log.debug("timezone", "Using timezone from settings: " + timezone);
            if (timezone) {
                this.checkTimezone(timezone);
                return timezone;
            }
        } catch (e) {
            log.warn("timezone", (e as Error).message + " in settings");
        }

        // Guess
        try {
            let guess = dayjs.tz.guess();
            log.debug("timezone", "Guessing timezone: " + guess);
            if (guess) {
                this.checkTimezone(guess);
                return guess;
            } else {
                return "UTC";
            }
        } catch (e) {
            // Guess failed, fall back to UTC
            log.debug("timezone", "Guessed an invalid timezone. Use UTC as fallback");
            return "UTC";
        }
    }

    /**
     * Get the current offset
     * @returns {string} Time offset
     */
    getTimezoneOffset() {
        return dayjs().format("Z");
    }

    /**
     * Throw an error if the timezone is invalid
     * @param {string} timezone Timezone to test
     * @returns {void}
     * @throws The timezone is invalid
     */
    checkTimezone(timezone: string) {
        try {
            dayjs.utc("2013-11-18 11:55").tz(timezone).format();
        } catch (e) {
            throw new Error("Invalid timezone:" + timezone);
        }
    }

    /**
     * Set the current server timezone and environment variables
     * @param {string} timezone Timezone to set
     * @returns {Promise<void>}
     */
    async setTimezone(timezone: string) {
        this.checkTimezone(timezone);
        await Settings.set("serverTimezone", timezone, "general");
        process.env.TZ = timezone;
        dayjs.tz.setDefault(timezone);
    }

    /**
     * TODO: Listen logic should be moved to here
     * @returns {Promise<void>}
     */
    async start() {
        let enable = await Settings.get("nscd");

        if (enable || enable === null) {
            await this.startNSCDServices();
        }
    }

    /**
     * Stop the server
     * @returns {Promise<void>}
     */
    async stop() {
        let enable = await Settings.get("nscd");

        if (enable || enable === null) {
            await this.stopNSCDServices();
        }
    }

    /**
     * Start all system services (e.g. nscd)
     * For now, only used in Docker
     * @returns {void}
     */
    async startNSCDServices() {
        if (process.env.UPTIME_KUMA_IS_CONTAINER) {
            try {
                log.info("services", "Starting nscd");
                await execAsync("sudo service nscd start");
            } catch (e) {
                log.info("services", "Failed to start nscd");
            }
        }
    }

    /**
     * Stop all system services
     * @returns {void}
     */
    async stopNSCDServices() {
        if (process.env.UPTIME_KUMA_IS_CONTAINER) {
            try {
                log.info("services", "Stopping nscd");
                await execAsync("sudo service nscd stop");
            } catch (e) {
                log.info("services", "Failed to stop nscd");
            }
        }
    }

    /**
     * Default User-Agent when making HTTP requests
     * @returns {string} User-Agent
     */
    getUserAgent() {
        return "Uptime-Kuma/" + packageJson.version;
    }

    /**
     * Force connected sockets of a user to refresh and disconnect.
     * Used for resetting password.
     * @param {string} userID User ID
     * @param {string?} currentSocketID Current socket ID
     * @returns {void}
     */
    disconnectAllSocketClients(userID: string, currentSocketID: string | undefined = undefined) {
        for (const socket of this.io.sockets.sockets.values()) {
            // userID is only set once the socket has logged in
            if ((socket as Socket & { userID?: string }).userID === userID && socket.id !== currentSocketID) {
                try {
                    socket.emit("refresh");
                    socket.disconnect();
                } catch (e) {}
            }
        }
    }
}

/**
 * Server information sent by the `info` socket event and the API
 */
export interface ServerInfo {
    primaryBaseURL: unknown;
    serverTimezone: string;
    serverTimezoneOffset: string;
    version?: string;
    latestVersion?: string | null;
    isContainer?: boolean;
    dbType?: string;
    runtime?: {
        platform: NodeJS.Platform;
        arch: string;
    };
}

/**
 * Collects the server information, shared by the `info` socket event and the API
 * @param hideVersion Should the version information be hidden?
 * @returns Server information
 */
export async function getInfo(hideVersion = false) {
    const server = UptimeKumaServer.getInstance();

    const info: ServerInfo = {
        primaryBaseURL: await Settings.get("primaryBaseURL"),
        serverTimezone: await server.getTimezone(),
        serverTimezoneOffset: server.getTimezoneOffset(),
    };

    if (!hideVersion) {
        info.version = checkVersion.version;
        info.latestVersion = checkVersion.latestVersion;
        info.isContainer = process.env.UPTIME_KUMA_IS_CONTAINER === "1";
        info.dbType = Database.dbConfig.type;
        info.runtime = {
            platform: process.platform, // linux or win32
            arch: process.arch, // x86 or arm
        };
    }

    return info;
}

// Must be at the end to avoid circular dependencies
/* eslint-disable @typescript-eslint/no-require-imports */
const { RealBrowserMonitorType } = require("./monitor-types/real-browser-monitor-type");
const { PingMonitorType } = require("./monitor-types/ping");
const { TailscalePing } = require("./monitor-types/tailscale-ping");
const { WebSocketMonitorType } = require("./monitor-types/websocket-upgrade");
const { DnsMonitorType } = require("./monitor-types/dns");
const { PostgresMonitorType } = require("./monitor-types/postgres");
const { MqttMonitorType } = require("./monitor-types/mqtt");
const { SMTPMonitorType } = require("./monitor-types/smtp");
const { GroupMonitorType } = require("./monitor-types/group");
const { SNMPMonitorType } = require("./monitor-types/snmp");
const { GrpcKeywordMonitorType } = require("./monitor-types/grpc");
const { MongodbMonitorType } = require("./monitor-types/mongodb");
const { RabbitMqMonitorType } = require("./monitor-types/rabbitmq");
const { SIPMonitorType } = require("./monitor-types/sip-options");
const { GameDigMonitorType } = require("./monitor-types/gamedig");
const { SteamMonitorType } = require("./monitor-types/steam");
const { TCPMonitorType } = require("./monitor-types/tcp.js");
const { ManualMonitorType } = require("./monitor-types/manual");
const { GlobalpingMonitorType } = require("./monitor-types/globalping");
const { RedisMonitorType } = require("./monitor-types/redis");
const { PM2MonitorType } = require("./monitor-types/pm2");
const { SystemServiceMonitorType } = require("./monitor-types/system-service");
const { MssqlMonitorType } = require("./monitor-types/mssql");
const { MysqlMonitorType } = require("./monitor-types/mysql");
const { SFTPMonitorType } = require("./monitor-types/sftp");
const { OracleDbMonitorType } = require("./monitor-types/oracledb");
const { NTPMonitorType } = require("./monitor-types/ntp");
const Monitor = require("./model/monitor");
const { socketRoom } = require("./heartbeat-emit");
