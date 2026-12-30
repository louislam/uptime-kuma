import { betterAuth } from "better-auth";
import type { BetterAuthPlugin } from "better-auth";
import { randomUUID } from "node:crypto";
// @ts-ignore
import * as Database from "./database.js";
import { genSecret, isDevEnv, log } from "../src/util";
import { R } from "redbean-node";
import { username } from "better-auth/plugins";
import { admin } from "better-auth/plugins";
import { Socket } from "socket.io";
import { haveIBeenPwned } from "better-auth/plugins";
import { twoFactor } from "better-auth/plugins";
import { apiKey } from "@better-auth/api-key";
import { createAuthMiddleware, isAPIError } from "better-auth/api";
// @ts-ignore
import * as oldAuth from "./auth";
import { symmetricEncrypt, hashPassword } from "better-auth/crypto";
// @ts-ignore
import config from "./config.js";

export type BetterAuthUser = ReturnType<typeof createAuthInstance>["$Infer"]["Session"]["user"];

/**
 * Unique internal email for a better-auth user, never used, only valid (#8210).
 * @returns An internal email
 */
export function genInternalEmail() {
    return `${randomUUID()}@noreply.uptime-kuma.internal`;
}

let authInstance: ReturnType<typeof createAuthInstance>;

/**
 * Whether the HIBP password check is enabled (`UPTIME_KUMA_DISABLE_LEAK_PWD_CHECK` / `--disable-leak-pwd-check`).
 * @returns True to run the check
 */
function isHaveIBeenPwnedEnabled() {
    const disableHibp = process.env.UPTIME_KUMA_DISABLE_LEAK_PWD_CHECK;
    const disabledByEnv = !!disableHibp && disableHibp !== "false" && disableHibp !== "0";
    return !disabledByEnv && !config.args["disable-leak-pwd-check"];
}

// Shared haveIBeenPwned plugin options; `enabled` is turned off during legacy user migration (#7946).
const haveIBeenPwnedOptions = {
    enabled: true,
};

/**
 * Get the singleton instance of better-auth
 * Mainly used for http and socket.io authentication
 * @param force If true, create a new instance even if one already exists. Should only be used for testing or special cases.
 * @returns The singleton instance of better-auth
 */
export function auth(force = false) {
    if (authInstance && !force) {
        return authInstance;
    }

    authInstance = createAuthInstance();
    return authInstance;
}

/**
 * Do staff without any auth
 * For internal usage only, the api should be a superset of auth().api
 * @returns Internal adapter of better-auth
 */
export async function authInternal() {
    return (await auth().$context).internalAdapter;
}

/**
 * Whether the leaked-password check could not run (service unreachable).
 * @param error Error thrown while hashing a password
 * @returns True to hash without the check
 */
function isLeakCheckUnavailable(error: unknown): boolean {
    return isAPIError(error) && error.statusCode === 500 && error.message.startsWith("Failed to check password");
}

/**
 * Keep setup and password changes working without internet (#8212).
 * @returns Plugin wrapping the check above
 */
function leakCheckFailOpen(): BetterAuthPlugin {
    return {
        id: "leak-check-fail-open",
        init(ctx) {
            const hashWithLeakCheck = ctx.password.hash;
            return {
                context: {
                    password: {
                        ...ctx.password,
                        async hash(password: string) {
                            try {
                                return await hashWithLeakCheck(password);
                            } catch (e) {
                                if (!isLeakCheckUnavailable(e)) {
                                    throw e;
                                }

                                // No internet: the check cannot run, so let the password through
                                log.warn("auth", "Leaked-password service is unreachable, skipping the check.");
                                return hashPassword(password);
                            }
                        },
                    },
                },
            };
        },
    };
}

/**
 * Create a new instance of better-auth
 * @throws Error if Database.initDataDir() has not been called
 * @returns A new instance
 */
function createAuthInstance() {
    // Check if Database.initDataDir() has been called before using this function
    if (!Database.dataDir) {
        throw new Error(
            "Database data directory is not initialized. Please call Database.initDataDir() before using auth."
        );
    }

    // Apply the UPTIME_KUMA_DISABLE_LEAK_PWD_CHECK / --disable-leak-pwd-check setting
    haveIBeenPwnedOptions.enabled = isHaveIBeenPwnedEnabled();
    if (!haveIBeenPwnedOptions.enabled) {
        log.warn("auth", "haveIBeenPwned password check is disabled (UPTIME_KUMA_DISABLE_LEAK_PWD_CHECK).");
    }

    const authDatabase = Database.createAuthDatabase(Database.dbConfig);

    return betterAuth({
        database: authDatabase,

        // Just want to silent the warning message
        // As we don't use callback/redirect, it is not used
        baseURL: "http://localhost:3000",

        secret: getAuthSecret(),
        // Should be handled in Express.js, check better-auth-router.ts
        trustedOrigins: ["*"],

        // Since multiple users are not supported yet, disable these paths to prevent accidental usage
        disabledPaths: [
            "/admin/create-user",
            "/admin/get-user",
            "/admin/list-users",
            "/admin/update-user",
            "/admin/set-user-password",
            "/admin/set-role",
            "/admin/ban-user",
            "/admin/unban-user",
            "/admin/impersonate-user",
            "/admin/stop-impersonating",
            "/admin/remove-user",
            "/admin/list-user-sessions",
            "/admin/revoke-user-session",
            "/admin/revoke-user-sessions",
            "/admin/has-permission",
        ],

        emailAndPassword: {
            revokeSessionsOnPasswordReset: true,
            enabled: true,
            disableSignUp: true,
        },
        rateLimit: {
            // Disabled in development (e.g. E2E tests) to avoid throttling rapid logins
            enabled: !isDevEnv(),

            // Seconds
            window: 60,

            // Requests per window
            max: 10,
        },
        plugins: [
            // Enable login by username
            username({
                // v1/v2 accepted any username (email, spaces, non-Latin), the defaults allow only [a-zA-Z0-9_.] (#8210)
                usernameValidator: () => true,
                minUsernameLength: 1,
                maxUsernameLength: 255,
            }),

            // Enable user management API (used for creating the first admin user)
            admin(),

            // Check if the password has been pwned in data breaches
            haveIBeenPwned(haveIBeenPwnedOptions),

            // Keep setup and password changes working when the service above cannot be reached
            leakCheckFailOpen(),

            twoFactor({
                schema: {
                    twoFactor: {
                        modelName: "better_auth_twofactor",
                    },
                },
            }),

            apiKey({
                // Allow the socket and HTTP API to authenticate with an API key
                enableSessionForAPIKeys: true,
                // Better Auth defaults to 10 requests per key per 24h; Uptime Kuma limits in requireApiKey instead
                rateLimit: {
                    enabled: false,
                },
                schema: {
                    apikey: {
                        modelName: "better_auth_apikey",
                    },
                },
            }),

            // It is not suitable for "Disable Auth", because it can not turn on/off after init.
            //anonymous(),
        ],
        user: {
            modelName: "better_auth_user",
        },
        account: {
            modelName: "better_auth_account",
        },
        session: {
            modelName: "better_auth_session",
        },
        verification: {
            modelName: "better_auth_verification",
        },

        hooks: {
            before: createAuthMiddleware(async (ctx) => {
                if (ctx.path.startsWith("/sign-in/")) {
                    const username = ctx.body?.username;
                    const password = ctx.body?.password;

                    // Migrate the legacy user while better-auth has no password for it
                    const credentialAccount = await R.knex("better_auth_account")
                        .where({ providerId: "credential" })
                        .first();

                    if (!credentialAccount) {
                        await migrateUser(username, password);
                    }
                }
            }),
        },
    });
}

/**
 * Get the authentication secret for better-auth
 * @returns The authentication secret
 */
export function getAuthSecret() {
    const env = process.env.UPTIME_KUMA_AUTH_SECRET;
    if (env) {
        return env;
    }

    if (!Database.dbConfig.authSecret) {
        Database.dbConfig.authSecret = genSecret();
        Database.writeDBConfig(Database.dbConfig);
    }

    return Database.dbConfig.authSecret;
}

/**
 * Encrypt a string using the BetterAuth encryption method
 * @param data The string to encrypt
 * @returns The encrypted string
 */
export async function betterAuthEncrypt(data: string): Promise<string> {
    const encrypted = await symmetricEncrypt({
        key: auth().options.secret,
        data,
    });

    return encrypted;
}

/**
 * Get session from cookie
 * @param cookie Cookie string
 * @returns Session Object
 */
export function getSession(cookie?: string) {
    log.info("auth", "Logged in with httpOnly cookie session");
    const context = {
        headers: createHeaders(cookie),
    };
    return authInstance.api.getSession(context);
}

/**
 * Get session from incoming request headers, either a cookie or an API key
 * @param cookie Cookie string of the request
 * @param apiKey API key of the request
 * @returns Session Object, or null when the request is not authenticated
 */
export async function getSessionFromHeaders(cookie?: string, apiKey?: string | string[]) {
    // Prefer the browser session, an API key never overrides a valid cookie
    if (cookie) {
        const cookieSession = await authInstance.api.getSession({
            headers: createHeaders(cookie),
        });

        if (cookieSession) {
            return cookieSession;
        }
    }

    if (typeof apiKey !== "string" || !apiKey) {
        return null;
    }

    try {
        const sessionHeaders = new Headers();
        sessionHeaders.set("x-api-key", apiKey);

        return await authInstance.api.getSession({
            headers: sessionHeaders,
        });
    } catch (e) {
        // Better Auth throws for an invalid API key
        return null;
    }
}

/**
 * Create Headers object with cookie for API calls
 * @param cookie Cookie string
 * @returns Headers object
 */
export function createHeaders(cookie?: string) {
    const headers = new Headers();
    headers.set("cookie", cookie || "");
    return headers;
}

/**
 * Unfortunatety, there is no way to get a user object from better-auth api, so we have to craft a session object here.
 * @returns Crafted Session Object
 */
export async function getDisableAuthSession(): ReturnType<typeof getSession> {
    log.info("auth", "Logged in with Disable Auth");

    let obj = await R.getRow("SELECT * FROM better_auth_user LIMIT 1");

    if (!obj) {
        // Disable Auth never signs in, so import the v2 user here
        const legacyUser = await R.getRow("SELECT * FROM user ORDER BY id LIMIT 1");

        if (!legacyUser) {
            throw new Error("Unexpected Error: No user found in the database.");
        }

        await importLegacyUserForDisableAuth(legacyUser);
        obj = await R.getRow("SELECT * FROM better_auth_user LIMIT 1");
    }

    if (!obj) {
        throw new Error("Unexpected Error: No user found in the database.");
    }

    const user = {
        id: obj.id as string,
        createdAt: obj.createdAt as Date,
        updatedAt: obj.updatedAt as Date,
        email: obj.email as string,
        emailVerified: obj.emailVerified === 1,
        name: obj.name as string,
        image: obj.image as string | null,
        username: obj.username as string | null,
        displayUsername: obj.displayUsername as string | null,
        banned: obj.banned === 1,
        role: obj.role as string | null,
        banReason: obj.banReason as string | null,
        banExpires: obj.banExpires as Date | null,
        twoFactorEnabled: obj.twoFactorEnabled === 1,
    };

    return {
        user,
        session: {
            id: "disable-auth",
            userId: user.id,
            ipAddress: null,
            userAgent: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 24 * 365),
            token: "disable-auth",
        },
    };
}

/**
 * Import the v2 user into better-auth for Disable Auth, no password or 2FA yet.
 * @param legacyUser Row of the old `user` table
 */
async function importLegacyUserForDisableAuth(legacyUser: Record<string, unknown>) {
    const userId = String(legacyUser.id);
    log.info("auth", `Disable Auth is importing the legacy user: ${legacyUser.username}`);

    const now = new Date();
    await R.knex("better_auth_user")
        .insert({
            id: userId,
            name: legacyUser.username,
            email: `legacy-${legacyUser.id}@noreply.uptime-kuma.internal`,
            emailVerified: false,
            createdAt: now,
            updatedAt: now,
            username: legacyUser.username,
            displayUsername: legacyUser.username,
            role: "admin",
        })
        // Two sockets can connect at the same time
        .onConflict("id")
        .ignore();
}

/**
 * Check Login (Better Auth New!)
 * @param socket Socket.IO Socket
 * @throws Error if not logged in
 */
export function checkLogin(socket: Socket) {
    // @ts-ignore
    if (!socket.session) {
        throw new Error("You are not logged in.");
    }
}

/**
 * For logged-in users, double-check the password
 * @param cookie Cookie string
 * @param currentPassword Password to verify
 * @throws Error if the password is incorrect or the user is not found
 */
export async function doubleCheckPassword(cookie: string, currentPassword: string): Promise<void> {
    const { status } = await authInstance.api.verifyPassword({
        body: {
            password: currentPassword,
        },
        headers: createHeaders(cookie),
    });

    if (!status) {
        throw new Error("Incorrect current password");
    }
}

/**
 * Verify an API key with Better Auth
 * @param key Clear API key
 * @returns True if the key is valid
 */
export async function verifyApiKey(key: string): Promise<boolean> {
    const result = await auth().api.verifyApiKey({
        body: {
            key,
        },
    });

    return result.valid;
}

/**
 * Migrate a legacy user from the old `user` table to better-auth tables.
 * @param username Legacy username
 * @param password Plain-text password from the login form
 */
export async function migrateUser(username: string, password: string) {
    const legacyUser = await oldAuth.login(username, password);
    if (legacyUser) {
        // Disable Auth imported the user row without a password, attach it now
        const importedUser = await R.knex("better_auth_user").where({ username }).first();
        if (importedUser) {
            const internalAdapter = await authInternal();
            const accounts = await internalAdapter.findAccounts(importedUser.id);

            if (!accounts.some((account) => account.providerId === "credential")) {
                await internalAdapter.linkAccount({
                    userId: importedUser.id,
                    accountId: importedUser.id,
                    providerId: "credential",
                    password: await hashPassword(password),
                });
                log.info("auth", `Attached the legacy password to the imported user: ${username}`);
            }
            return;
        }

        // Skip the HIBP check: the legacy user's existing password must not be rejected (#7946)
        haveIBeenPwnedOptions.enabled = false;
        try {
            // Create BetterAuth user with the same username and password
            const newUser = await auth().api.createUser({
                body: {
                    name: username,
                    email: genInternalEmail(),
                    password,
                    role: "admin",
                    data: {
                        username,
                    },
                },
            });

            // Migrate 2FA settings if they exist
            if (legacyUser.twofa_status) {
                log.info("auth", `Migrating 2FA settings for user: ${username}`);

                const rowId = genSecret(32);
                const userId = newUser.user.id;

                const encryptedSecret = await betterAuthEncrypt(legacyUser.twofa_secret);
                const encryptedBackupCodes = await betterAuthEncrypt(JSON.stringify([])); // Empty backup codes for migration, as we don't have the original backup codes

                await R.knex("better_auth_twofactor").insert({
                    id: rowId,
                    secret: encryptedSecret,
                    backupCodes: encryptedBackupCodes,
                    verified: true,
                    userId: userId,
                });

                await R.knex("better_auth_user").where({ id: userId }).update({
                    twoFactorEnabled: true,
                });
            }
            log.info("auth", `Migrated legacy user: ${username}`);
        } catch (e) {
            log.error("auth", `Failed to migrate legacy user ${username}:`, e);
        } finally {
            haveIBeenPwnedOptions.enabled = isHaveIBeenPwnedEnabled();
        }
    } else {
        log.info("auth", `No legacy user found for username: ${username}, do not migrate.`);
    }
}

/**
 * @deprecated DO NOT USE THIS FUNCTION, just for backward compatibility
 * Check username / password without creating a session, mainly for basic auth
 * @param username Username
 * @param password Plain-text password
 * @returns True if the username and password are correct, false otherwise
 */
export async function checkPassword(username: string, password: string): Promise<boolean> {
    const { adapter, password: passwordVerifier } = await auth().$context;
    const internalAdapter = await authInternal();

    const user = await adapter.findOne<{ id: string }>({
        model: "user",
        where: [{ field: "username", value: username }],
    });

    if (!user) {
        return false;
    }

    const accounts = await internalAdapter.findAccounts(user.id);
    const credentialAccount = accounts.find((ac) => ac.providerId === "credential");

    if (!credentialAccount?.password) {
        return false;
    }

    return passwordVerifier.verify({
        hash: credentialAccount.password,
        password,
    });
}
