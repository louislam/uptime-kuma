const { log } = require("../src/util");
const childProcess = require("child_process");
const fs = require("fs");
const mysqlPromise = require("mysql2/promise");

/**
 * It is only used inside the docker container
 */
class EmbeddedMariaDB {
    static instance = null;

    exec = "mariadbd";

    mariadbDataDir = "/app/data/mariadb";

    runDir = "/app/data/run";

    socketPath = this.runDir + "/mariadb.sock";

    /**
     * The username to connect to the MariaDB
     * @type {string}
     */
    username = null;

    /**
     * @type {ChildProcessWithoutNullStreams}
     * @private
     */
    childProcess = null;
    running = false;

    started = false;

    // Set by stop(), so the child is not restarted on purpose
    stopping = false;

    // How long to wait for MariaDB to finish its normal shutdown
    stopTimeoutSeconds = 20;

    /**
     * @returns {EmbeddedMariaDB} The singleton instance
     */
    static getInstance() {
        if (!EmbeddedMariaDB.instance) {
            EmbeddedMariaDB.instance = new EmbeddedMariaDB();
        }
        return EmbeddedMariaDB.instance;
    }

    /**
     * @returns {boolean} If the singleton instance is created
     */
    static hasInstance() {
        return !!EmbeddedMariaDB.instance;
    }

    /**
     * Start the embedded MariaDB
     * @throws {Error} If the current user is not "node" or "root"
     * @returns {Promise<void>} A promise that resolves when the MariaDB is started or attached
     */
    async start() {
        // Check if the current user is "node" or "root"
        this.username = require("os").userInfo().username;
        if (this.username !== "node" && this.username !== "root") {
            throw new Error(
                "Embedded Mariadb supports only 'node' or 'root' user, but the current user is: " + this.username
            );
        }

        // Attach to an instance already started by another process, e.g. the running server
        if (await this.isAlreadyRunning()) {
            log.info("mariadb", "Embedded MariaDB is already running, reusing the existing instance");
            this.started = true;
            return;
        }

        this.initDB();

        this.startChildProcess();

        return new Promise((resolve) => {
            let interval = setInterval(() => {
                if (this.started) {
                    clearInterval(interval);
                    resolve();
                } else {
                    log.info("mariadb", "Waiting for Embedded MariaDB to start...");
                }
            }, 1000);
        });
    }

    /**
     * Check if an Embedded MariaDB instance is already running by connecting to its socket
     * @returns {Promise<boolean>} True if the existing instance accepts connections
     */
    async isAlreadyRunning() {
        if (!fs.existsSync(this.socketPath)) {
            return false;
        }

        try {
            const connection = await mysqlPromise.createConnection({
                socketPath: this.socketPath,
                user: this.username,
                connectTimeout: 5000,
            });
            await connection.end();
            return true;
        } catch (e) {
            log.debug("mariadb", "Could not connect to the existing MariaDB socket: " + e.message);
            return false;
        }
    }

    /**
     * Start the child process
     * @returns {void}
     */
    startChildProcess() {
        if (this.childProcess) {
            log.info("mariadb", "Already started");
            return;
        }

        this.running = true;
        log.info("mariadb", "Starting Embedded MariaDB");
        this.childProcess = childProcess.spawn(this.exec, [
            "--user=node",
            "--datadir=" + this.mariadbDataDir,
            `--socket=${this.socketPath}`,
            `--pid-file=${this.runDir}/mysqld.pid`,
            // Don't add the following option, the mariadb will not report message to the console, which affects initDBAfterStarted()
            // "--log-error=" + `${this.mariadbDataDir}/mariadb-error.log`,
        ]);

        this.childProcess.on("close", (code) => {
            this.running = false;
            this.childProcess = null;
            this.started = false;
            log.info("mariadb", "Stopped Embedded MariaDB: " + code);

            if (code !== 0 && !this.stopping) {
                log.error("mariadb", "Try to restart Embedded MariaDB as it is not stopped by user");
                this.startChildProcess();
            }
        });

        this.childProcess.on("error", (err) => {
            if (err.code === "ENOENT") {
                log.error("mariadb", `Embedded MariaDB: ${this.exec} is not found`);
            } else {
                log.error("mariadb", err);
            }
        });

        let handler = (data) => {
            log.info("mariadb", data.toString("utf-8"));
            if (data.toString("utf-8").includes("ready for connections")) {
                this.initDBAfterStarted();
            }
        };

        this.childProcess.stdout.on("data", handler);
        this.childProcess.stderr.on("data", handler);
    }

    /**
     * Stop the child process and wait until it has exited.
     * mariadbd ignores SIGINT, so only SIGTERM triggers its normal shutdown.
     * @param {number} timeoutSeconds How long to wait for the process to exit
     * @returns {Promise<void>} Resolves when MariaDB is stopped, or after the timeout
     */
    async stop(timeoutSeconds = this.stopTimeoutSeconds) {
        this.stopping = true;
        this.started = false;
        const child = this.childProcess;
        if (!child) {
            return;
        }

        const exited = new Promise((resolve) => {
            child.once("close", resolve);
            child.once("error", resolve);
        });
        child.kill("SIGTERM");

        let timer;
        const timedOut = await Promise.race([
            exited.then(() => false),
            new Promise((resolve) => {
                timer = setTimeout(() => resolve(true), timeoutSeconds * 1000);
            }),
        ]);
        clearTimeout(timer);

        if (timedOut) {
            log.error("mariadb", `Embedded MariaDB did not stop within ${timeoutSeconds} seconds`);
        } else {
            this.childProcess = null;
        }
    }

    /**
     * Install MariaDB if it is not installed and make sure the `runDir` directory exists
     * @returns {void}
     */
    initDB() {
        if (!fs.existsSync(this.mariadbDataDir)) {
            log.info("mariadb", `Embedded MariaDB: ${this.mariadbDataDir} is not found, create one now.`);
            fs.mkdirSync(this.mariadbDataDir, {
                recursive: true,
            });

            let result = childProcess.spawnSync("mariadb-install-db", [
                "--user=node",
                "--auth-root-socket-user=node",
                "--datadir=" + this.mariadbDataDir,
                "--auth-root-authentication-method=socket",
            ]);

            if (result.status !== 0) {
                let error = result.stderr.toString("utf-8");
                log.error("mariadb", error);
                return;
            } else {
                log.info("mariadb", "Embedded MariaDB: mysql_install_db done:" + result.stdout.toString("utf-8"));
            }
        }

        // Check the owner of the mariadb directory, and change it if necessary
        let stat = fs.statSync(this.mariadbDataDir);
        if (stat.uid !== 1000 || stat.gid !== 1000) {
            fs.chownSync(this.mariadbDataDir, 1000, 1000);
        }

        // Check the permission of the mariadb directory, and change it if it is not 755
        if (stat.mode !== 0o755) {
            fs.chmodSync(this.mariadbDataDir, 0o755);
        }

        if (!fs.existsSync(this.runDir)) {
            log.info("mariadb", `Embedded MariaDB: ${this.runDir} is not found, create one now.`);
            fs.mkdirSync(this.runDir, {
                recursive: true,
            });
        }

        stat = fs.statSync(this.runDir);
        if (stat.uid !== 1000 || stat.gid !== 1000) {
            fs.chownSync(this.runDir, 1000, 1000);
        }
        if (stat.mode !== 0o755) {
            fs.chmodSync(this.runDir, 0o755);
        }
    }

    /**
     * Initialise the "kuma" database in mariadb if it does not exist
     * @returns {Promise<void>}
     */
    async initDBAfterStarted() {
        // Use a promise connection and always close it, an idle connection crashes node on shutdown
        const connection = await mysqlPromise.createConnection({
            socketPath: this.socketPath,
            user: this.username,
        });

        try {
            let result = await connection.execute("CREATE DATABASE IF NOT EXISTS `kuma`");
            log.debug("mariadb", "CREATE DATABASE: " + JSON.stringify(result));
        } finally {
            await connection.end();
        }

        log.info("mariadb", "Embedded MariaDB is ready for connections");
        this.started = true;
    }
}

module.exports = {
    EmbeddedMariaDB,
};
