const { browserUrlsFromStorage } = require("../../src/monitor-url");
const { MonitorType } = require("./monitor-type");
const { chromium } = require("playwright-core");
const { UP, log } = require("../../src/util");
const { Settings } = require("../settings");
const childProcess = require("child_process");
const path = require("path");
const Database = require("../database");
const config = require("../config");
const { RemoteBrowser } = require("../remote-browser");
const { commandExists } = require("../util");
const { R } = require("redbean-node");

/**
 * Cached instance of a browser
 * @type {import ("playwright-core").Browser}
 */
let browser = null;

let allowedList = [];
let lastAutoDetectChromeExecutable = null;

if (process.platform === "win32") {
    allowedList.push(process.env.LOCALAPPDATA + "\\Google\\Chrome\\Application\\chrome.exe");
    allowedList.push(process.env.PROGRAMFILES + "\\Google\\Chrome\\Application\\chrome.exe");
    allowedList.push(process.env["ProgramFiles(x86)"] + "\\Google\\Chrome\\Application\\chrome.exe");

    // Allow Chromium too
    allowedList.push(process.env.LOCALAPPDATA + "\\Chromium\\Application\\chrome.exe");
    allowedList.push(process.env.PROGRAMFILES + "\\Chromium\\Application\\chrome.exe");
    allowedList.push(process.env["ProgramFiles(x86)"] + "\\Chromium\\Application\\chrome.exe");

    // Allow MS Edge
    allowedList.push(process.env["ProgramFiles(x86)"] + "\\Microsoft\\Edge\\Application\\msedge.exe");

    // For Loop A to Z
    for (let i = 65; i <= 90; i++) {
        let drive = String.fromCharCode(i);
        allowedList.push(drive + ":\\Program Files\\Google\\Chrome\\Application\\chrome.exe");
        allowedList.push(drive + ":\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe");
    }
} else if (process.platform === "linux") {
    allowedList = [
        "chromium",
        "chromium-browser",
        "google-chrome",

        "/usr/bin/chromium",
        "/usr/bin/chromium-browser",
        "/usr/bin/google-chrome",
        "/snap/bin/chromium", // Ubuntu
    ];
} else if (process.platform === "darwin") {
    allowedList = [
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Chromium.app/Contents/MacOS/Chromium",
    ];
}

/**
 * Is the executable path allowed?
 * @param {string} executablePath Path to executable
 * @returns {Promise<boolean>} The executable is allowed?
 */
async function isAllowedChromeExecutable(executablePath) {
    if (config.args["allow-all-chrome-exec"] || process.env.UPTIME_KUMA_ALLOW_ALL_CHROME_EXEC === "1") {
        return true;
    }

    // Check if the executablePath is in the list of allowed executables
    return allowedList.includes(executablePath);
}

/**
 * Get the current instance of the browser. If there isn't one, create
 * it.
 * @returns {Promise<import ("playwright-core").Browser>} The browser
 */
async function getBrowser() {
    if (browser && browser.isConnected()) {
        return browser;
    } else {
        let executablePath = await Settings.get("chromeExecutable");

        executablePath = await prepareChromeExecutable(executablePath);

        browser = await chromium.launch({
            //headless: false,
            executablePath,
        });

        return browser;
    }
}

/**
 * Get the current instance of the browser. If there isn't one, create it
 * @param {integer} remoteBrowserID Path to executable
 * @returns {Promise<Browser>} The browser
 */
async function getRemoteBrowser(remoteBrowserID) {
    let remoteBrowser = await RemoteBrowser.get(remoteBrowserID);
    log.debug("chromium", `Using remote browser: ${remoteBrowser.name} (${remoteBrowser.id})`);
    browser = await chromium.connect(remoteBrowser.url);
    return browser;
}

/**
 * Prepare the chrome executable path
 * @param {string} executablePath Path to chrome executable
 * @returns {Promise<string>} Executable path
 */
async function prepareChromeExecutable(executablePath) {
    // Special code for using the playwright_chromium
    if (typeof executablePath === "string" && executablePath.toLocaleLowerCase() === "#playwright_chromium") {
        // Set to undefined = use playwright_chromium
        executablePath = undefined;
    } else if (!executablePath) {
        if (process.env.UPTIME_KUMA_IS_CONTAINER) {
            executablePath = "/usr/bin/chromium";
            await installChromiumViaApt(executablePath);
        } else {
            executablePath = await findChrome(allowedList);
        }
    } else {
        // User specified a path
        // Check if the executablePath is in the list of allowed
        if (!(await isAllowedChromeExecutable(executablePath))) {
            throw new Error(
                "This Chromium executable path is not allowed by default. If you are sure this is safe, please add an environment variable UPTIME_KUMA_ALLOW_ALL_CHROME_EXEC=1 to allow it."
            );
        }
    }
    return executablePath;
}

/**
 * Installs Chromium and required font packages via APT if the Chromium executable
 * is not already available.
 * @async
 * @param {string} executablePath - Path to the Chromium executable used to check
 * whether Chromium is available and to query its version after installation.
 * @returns {Promise<void>} Resolves when Chromium is successfully installed or
 * when no installation is required.
 * @throws {Error} If the APT installation fails or exits with an unexpected
 * exit code.
 */
async function installChromiumViaApt(executablePath) {
    if (await commandExists(executablePath)) {
        return;
    }
    await new Promise((resolve, reject) => {
        log.info("chromium", "Installing Chromium...");
        let child = childProcess.exec(
            "apt update && apt --yes --no-install-recommends install chromium fonts-indic fonts-noto fonts-noto-cjk"
        );

        // On exit
        child.on("exit", (code) => {
            log.info("chromium", "apt install chromium exited with code " + code);

            if (code === 0) {
                log.info("chromium", "Installed Chromium");
                let version = childProcess.execSync(executablePath + " --version").toString("utf8");
                log.info("chromium", "Chromium version: " + version);
                resolve();
            } else if (code === 100) {
                reject(new Error("Installing Chromium, please wait..."));
            } else {
                reject(new Error("apt install chromium failed with code " + code));
            }
        });
    });
}

/**
 * Find the chrome executable
 * @param {string[]} executables Executables to search through
 * @returns {Promise<string>} Executable
 * @throws {Error} Could not find executable
 */
async function findChrome(executables) {
    // Use the last working executable, so we don't have to search for it again
    if (lastAutoDetectChromeExecutable) {
        if (await commandExists(lastAutoDetectChromeExecutable)) {
            return lastAutoDetectChromeExecutable;
        }
    }

    for (let executable of executables) {
        if (await commandExists(executable)) {
            lastAutoDetectChromeExecutable = executable;
            return executable;
        }
    }
    throw new Error("Chromium not found, please specify Chromium executable path in the settings page.");
}

/**
 * Reset chrome
 * @returns {Promise<void>}
 */
async function resetChrome() {
    if (browser) {
        await browser.close();
        browser = null;
    }
}

/**
 * Test if the chrome executable is valid and return the version
 * @param {string} executablePath Path to executable
 * @returns {Promise<string>} Chrome version
 */
async function testChrome(executablePath) {
    try {
        executablePath = await prepareChromeExecutable(executablePath);

        log.info("chromium", "Testing Chromium executable: " + executablePath);

        const browser = await chromium.launch({
            executablePath,
        });
        const version = browser.version();
        await browser.close();
        return version;
    } catch (e) {
        throw new Error(e.message);
    }
}
// test remote browser
/**
 * @param {string} remoteBrowserURL Remote Browser URL
 * @returns {Promise<boolean>} Returns if connection worked
 */
async function testRemoteBrowser(remoteBrowserURL) {
    try {
        const browser = await chromium.connect(remoteBrowserURL);
        browser.version();
        await browser.close();
        return true;
    } catch (e) {
        throw new Error(e.message);
    }
}
class RealBrowserMonitorType extends MonitorType {
    name = "real-browser";

    /**
     * @inheritdoc
     */
    async check(monitor, heartbeat, server) {
        const originalUrl = monitor.url;
        const urls = browserUrlsFromStorage(originalUrl);
        if (urls.length === 1) {
            const target = urls[0];
            try {
                await this.checkUrl(monitor, heartbeat, server, target);
                heartbeat.msg = `${target}: ${heartbeat.msg}`;
            } catch (error) {
                throw new Error(`${target}: ${error.message}`);
            }
            return;
        }

        const index = monitor.getConfigValue("browserUrlIndex", 0);
        const target = urls[index % urls.length];
        const originalConfig = monitor.config;
        try {
            await this.checkUrl(monitor, heartbeat, server, target);
            heartbeat.msg = `${target}: ${heartbeat.msg}`;
            // A list edit invalidates in-flight checks, even if the list is later restored.
            const nextConfig = JSON.stringify({
                ...monitor.getConfig(),
                browserUrlIndex: (index + 1) % urls.length,
            });
            const updated = await R.knex("monitor")
                .where({ id: monitor.id, url: originalUrl, config: originalConfig })
                .update({ config: nextConfig });
            if (updated) {
                monitor.config = nextConfig;
            }
        } catch (error) {
            throw new Error(`${target}: ${error.message}`);
        }
    }

    /**
     * Check one target using the existing browser and screenshot lifecycle.
     * @param {object} monitor Monitor
     * @param {object} heartbeat Heartbeat
     * @param {object} server Server
     * @param {string} target URL to visit
     * @returns {Promise<void>} Completion
     */
    async checkUrl(monitor, heartbeat, server, target) {
        const browser = monitor.remote_browser ? await getRemoteBrowser(monitor.remote_browser) : await getBrowser();
        const context = await browser.newContext();
        try {
            const page = await context.newPage();

            // Prevent Local File Inclusion
            // Accept only http:// and https://
            // https://github.com/louislam/uptime-kuma/security/advisories/GHSA-2qgm-m29m-cj2h
            let url = new URL(target);
            if (url.protocol !== "http:" && url.protocol !== "https:") {
                throw new Error("Invalid url protocol, only http and https are allowed.");
            }

            const res = await page.goto(target, {
                waitUntil: "domcontentloaded",
                timeout: monitor.interval * 1000 * 0.8,
            });

            // Wait for additional time before taking screenshot if configured
            if (monitor.screenshot_delay > 0) {
                await page.waitForTimeout(monitor.screenshot_delay);
            }

            let filename = monitor.id + ".png";

            await page.screenshot({
                path: path.join(Database.screenshotDir, filename),
            });

            if (res.status() >= 200 && res.status() < 400) {
                heartbeat.status = UP;
                heartbeat.msg = res.status();

                const timing = res.request().timing();
                heartbeat.ping = timing.responseEnd;
            } else {
                throw new Error(res.status() + "");
            }
        } finally {
            await context.close();
        }
    }
}

module.exports = {
    RealBrowserMonitorType,
    testChrome,
    resetChrome,
    testRemoteBrowser,
};
