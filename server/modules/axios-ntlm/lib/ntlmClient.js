"use strict";
const axios = require("axios");
const ntlm = require("./ntlm");
const https = require("https");
const http = require("http");
const devnull = require("dev-null");

/**
 * Create an axios instance configured for NTLM authentication.
 * @param {object} credentials An NtlmCredentials object containing the username and password
 * @param {object} [AxiosConfig] The Axios config for the instance you wish to create
 * @returns {import("axios").AxiosInstance} An axios instance configured to use the provided credentials
 */
function NtlmClient(credentials, AxiosConfig) {
    const config = AxiosConfig ?? {};
    if (!config.httpAgent) {
        config.httpAgent = new http.Agent({ keepAlive: true });
    }
    if (!config.httpsAgent) {
        config.httpsAgent = new https.Agent({ keepAlive: true });
    }
    const client = axios.create(config);
    client.interceptors.response.use(
        (response) => response,
        async (err) => {
            const error = err.response;
            if (
                error &&
                error.status === 401 &&
                error.headers["www-authenticate"] &&
                error.headers["www-authenticate"].includes("NTLM")
            ) {
                // The header may look like this: `Negotiate, NTLM, Basic realm="itsahiddenrealm.example.net"`
                // so extract the 'NTLM' part first
                const ntlmheader =
                    error.headers["www-authenticate"]
                        .split(",")
                        .find((_) => _.match(/ *NTLM/))
                        ?.trim() || "";

                // This length check is a hack because SharePoint is awkward and will
                // include the Negotiate option when responding with the T2 message
                // There is more we could do to ensure we are processing correctly,
                // but this is the easiest option for now
                if (ntlmheader.length < 50) {
                    const t1Msg = ntlm.createType1Message(credentials.workstation, credentials.domain);
                    error.config.headers["Authorization"] = t1Msg;
                } else {
                    const t2Msg = ntlm.decodeType2Message((ntlmheader.match(/^NTLM\s+(.+?)(,|\s+|$)/) || [])[1]);
                    const t3Msg = ntlm.createType3Message(
                        t2Msg,
                        credentials.username,
                        credentials.password,
                        credentials.workstation,
                        credentials.domain
                    );
                    error.config.headers["X-retry"] = "false";
                    error.config.headers["Authorization"] = t3Msg;
                }

                if (error.config.responseType === "stream") {
                    const stream = err.response?.data;
                    if (stream && !stream.readableEnded) {
                        await new Promise((resolve) => {
                            stream.pipe(devnull());
                            stream.once("close", resolve);
                        });
                    }
                }

                return client(error.config);
            }

            throw err;
        }
    );
    return client;
}

exports.NtlmClient = NtlmClient;
