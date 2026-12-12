<template>
    <component :is="headingTag" class="mt-5 mb-2">{{ $t("Authentication") }}</component>

    <div class="my-3">
        <label :for="authMethodId" class="form-label">{{ $t("Method") }}</label>
        <select :id="authMethodId" v-model="model.authMethod" class="form-select">
            <option :value="null">
                {{ $t("None") }}
            </option>
            <option value="basic">
                {{ $t("HTTP Basic Auth") }}
            </option>
            <option value="bearer">
                {{ $t("Bearer Token") }}
            </option>
            <option value="oauth2-cc">
                {{ $t("OAuth2: Client Credentials") }}
            </option>
            <option v-if="allowNtlm" value="ntlm">NTLM</option>
            <option v-if="allowMtls" value="mtls">mTLS</option>
        </select>
    </div>

    <template v-if="model.authMethod">
        <template v-if="allowMtls && model.authMethod === 'mtls'">
            <div class="my-3">
                <label :for="`${idPrefix}tls-cert`" class="form-label">
                    {{ $t("mtls-auth-server-cert-label") }}
                </label>
                <textarea
                    :id="`${idPrefix}tls-cert`"
                    v-model="model.tlsCert"
                    class="form-control"
                    :placeholder="$t('mtls-auth-server-cert-placeholder')"
                    required
                ></textarea>
            </div>
            <div class="my-3">
                <label :for="`${idPrefix}tls-key`" class="form-label">
                    {{ $t("mtls-auth-server-key-label") }}
                </label>
                <textarea
                    :id="`${idPrefix}tls-key`"
                    v-model="model.tlsKey"
                    class="form-control"
                    :placeholder="$t('mtls-auth-server-key-placeholder')"
                    required
                ></textarea>
            </div>
            <div class="my-3">
                <label :for="`${idPrefix}tls-ca`" class="form-label">
                    {{ $t("mtls-auth-server-ca-label") }}
                </label>
                <textarea
                    :id="`${idPrefix}tls-ca`"
                    v-model="model.tlsCa"
                    class="form-control"
                    :placeholder="$t('mtls-auth-server-ca-placeholder')"
                ></textarea>
            </div>
        </template>

        <template v-else-if="model.authMethod === 'bearer'">
            <div class="my-3">
                <label :for="`${idPrefix}bearer-token`" class="form-label">{{ $t("Token") }}</label>
                <HiddenInput
                    :id="`${idPrefix}bearer-token`"
                    v-model="model.bearer_token"
                    autocomplete="new-password"
                    :placeholder="$t('Token')"
                />
            </div>
        </template>

        <template v-else-if="model.authMethod === 'oauth2-cc'">
            <div class="my-3">
                <label :for="`${idPrefix}oauth-auth-method`" class="form-label">
                    {{ $t("Authentication Method") }}
                </label>
                <select :id="`${idPrefix}oauth-auth-method`" v-model="model.oauth_auth_method" class="form-select">
                    <option value="client_secret_basic">
                        {{ $t("Authorization Header") }}
                    </option>
                    <option value="client_secret_post">
                        {{ $t("Form Data Body") }}
                    </option>
                </select>
            </div>
            <div class="my-3">
                <label :for="`${idPrefix}oauth-token-url`" class="form-label">
                    {{ $t("OAuth Token URL") }}
                </label>
                <input
                    :id="`${idPrefix}oauth-token-url`"
                    v-model="model.oauth_token_url"
                    type="text"
                    class="form-control"
                    :placeholder="$t('OAuth Token URL')"
                    required
                />
            </div>
            <div class="my-3">
                <label :for="`${idPrefix}oauth-client-id`" class="form-label">
                    {{ $t("Client ID") }}
                </label>
                <input
                    :id="`${idPrefix}oauth-client-id`"
                    v-model="model.oauth_client_id"
                    type="text"
                    class="form-control"
                    :placeholder="$t('Client ID')"
                    required
                />
            </div>
            <template
                v-if="
                    model.oauth_auth_method === 'client_secret_post' ||
                    model.oauth_auth_method === 'client_secret_basic'
                "
            >
                <div class="my-3">
                    <label :for="`${idPrefix}oauth-client-secret`" class="form-label">
                        {{ $t("Client Secret") }}
                    </label>
                    <HiddenInput
                        :id="`${idPrefix}oauth-client-secret`"
                        v-model="model.oauth_client_secret"
                        :placeholder="$t('Client Secret')"
                        :required="true"
                    />
                </div>
                <div class="my-3">
                    <label :for="`${idPrefix}oauth-scopes`" class="form-label">
                        {{ $t("OAuth Scope") }}
                    </label>
                    <input
                        :id="`${idPrefix}oauth-scopes`"
                        v-model="model.oauth_scopes"
                        type="text"
                        class="form-control"
                        :placeholder="$t('Optional: Space separated list of scopes')"
                    />
                </div>
                <div class="my-3">
                    <label :for="`${idPrefix}oauth-audience`" class="form-label">
                        {{ $t("OAuth Audience") }}
                    </label>
                    <input
                        :id="`${idPrefix}oauth-audience`"
                        v-model="model.oauth_audience"
                        type="text"
                        class="form-control"
                        :placeholder="$t('Optional: The audience to request the JWT for')"
                    />
                </div>
            </template>
        </template>

        <template v-else-if="model.authMethod === 'basic' || (allowNtlm && model.authMethod === 'ntlm')">
            <div class="my-3">
                <label :for="`${idPrefix}basicauth-user`" class="form-label">{{ $t("Username") }}</label>
                <input
                    :id="`${idPrefix}basicauth-user`"
                    v-model="model.basic_auth_user"
                    type="text"
                    class="form-control"
                    :placeholder="$t('Username')"
                />
            </div>

            <div class="my-3">
                <label :for="`${idPrefix}basicauth-pass`" class="form-label">{{ $t("Password") }}</label>
                <HiddenInput
                    :id="`${idPrefix}basicauth-pass`"
                    v-model="model.basic_auth_pass"
                    autocomplete="new-password"
                    :placeholder="$t('Password')"
                />
            </div>

            <template v-if="allowNtlm && model.authMethod === 'ntlm'">
                <div class="my-3">
                    <label :for="`${idPrefix}ntlm-domain`" class="form-label">{{ $t("Domain") }}</label>
                    <input
                        :id="`${idPrefix}ntlm-domain`"
                        v-model="model.authDomain"
                        type="text"
                        class="form-control"
                        :placeholder="$t('Domain')"
                    />
                </div>

                <div class="my-3">
                    <label :for="`${idPrefix}ntlm-workstation`" class="form-label">
                        {{ $t("Workstation") }}
                    </label>
                    <input
                        :id="`${idPrefix}ntlm-workstation`"
                        v-model="model.authWorkstation"
                        type="text"
                        class="form-control"
                        :placeholder="$t('Workstation')"
                    />
                </div>
            </template>
        </template>
    </template>
</template>

<script>
import HiddenInput from "./HiddenInput.vue";

export default {
    components: {
        HiddenInput,
    },
    props: {
        modelValue: {
            type: Object,
            required: true,
        },
        idPrefix: {
            type: String,
            default: "",
        },
        headingTag: {
            type: String,
            default: "h4",
        },
        allowNtlm: {
            type: Boolean,
            default: false,
        },
        allowMtls: {
            type: Boolean,
            default: false,
        },
    },
    emits: ["update:modelValue"],
    computed: {
        model: {
            get() {
                return this.modelValue;
            },
            set(value) {
                this.$emit("update:modelValue", value);
            },
        },
        authMethodId() {
            return this.idPrefix ? `${this.idPrefix}auth-method` : "method";
        },
    },
};
</script>
