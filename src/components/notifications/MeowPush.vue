<template>
    <div class="mb-3">
        <label for="meowpush-key" class="form-label">{{ $t("meowpushKey") }}</label>
        <HiddenInput
            id="meowpush-key"
            ref="keyInput"
            v-model="$parent.notification.meowpushKey"
            :required="true"
            :readonly="controller ? 'readonly' : undefined"
        />
        <button
            v-if="canConnect"
            type="button"
            class="btn btn-outline-primary"
            @click="controller ? cancel() : authorize()"
        >
            {{ controller ? $t("Cancel") : $t("meowpushConnect") }}
        </button>
        <a v-if="authURL" :href="authURL" target="_blank" rel="noopener noreferrer" class="ms-2">
            {{ $t("meowpushConnect") }}
        </a>
        <p v-if="failed" role="alert" class="text-danger mt-2">{{ $t("meowpushError") }}</p>
        <i18n-t tag="div" :keypath="canConnect ? 'meowpushHelp' : 'meowpushManualHelp'" class="form-text">
            <a
                :href="`https://docs.meowpush.com/${$i18n.locale.startsWith('zh') || $i18n.locale === 'yue' ? 'zh' : 'en'}/applications/`"
                class="text-nowrap"
                target="_blank"
                rel="noopener noreferrer"
            >
                {{ $t("meowpushLearnMore") }}
            </a>
        </i18n-t>
    </div>
    <div class="mb-3">
        <label for="meowpush-group" class="form-label">{{ $t("Group") }}</label>
        <input
            id="meowpush-group"
            v-model.trim="$parent.notification.meowpushGroup"
            type="text"
            class="form-control"
            :placeholder="$t('Optional')"
            pattern=".{0,64}"
            aria-describedby="meowpush-group-help"
        />
        <div id="meowpush-group-help" class="form-text">{{ $t("meowpushGroupHelp") }}</div>
    </div>
</template>

<script>
import { connect, isConnectSupported } from "@azurdream/meowpush-app-connect";
import HiddenInput from "../HiddenInput.vue";

export default {
    components: { HiddenInput },
    data() {
        return { canConnect: isConnectSupported(), controller: null, authURL: "", failed: false };
    },
    mounted() {
        this.$parent.$refs.modal.addEventListener("hide.bs.modal", this.cancel);
    },
    beforeUnmount() {
        this.$parent.$refs.modal?.removeEventListener("hide.bs.modal", this.cancel);
        this.cancel();
    },
    methods: {
        /**
         * Cancel pending authorization when closing the dialog or changing provider.
         * @returns {void}
         */
        cancel() {
            this.controller?.abort();
            this.$refs.keyInput?.hideInput();
            this.controller = null;
            this.authURL = "";
            this.failed = false;
        },
        /**
         * Fill the current form only. The user still chooses when to save.
         * @returns {Promise<void>} Resolves after authorization or cancellation
         */
        async authorize() {
            const notification = this.$parent.notification;
            const controller = new AbortController();
            this.controller = controller;
            this.failed = false;
            try {
                const { protocol, hostname, origin } = globalThis.location ?? {};
                const websiteUrl =
                    (protocol === "http:" || protocol === "https:") &&
                    hostname !== "localhost" &&
                    hostname !== "127.0.0.1" &&
                    origin &&
                    origin !== "null"
                        ? origin
                        : "https://uptime.kuma.pet/";
                const { pushKey } = await connect({
                    application: {
                        name: "Uptime Kuma",
                        description: this.$t("meowpushPurpose"),
                        websiteUrl,
                        iconUrl: "https://dstatic.meowpush.com/third-party-res/icons/uptime-kuma.png",
                    },
                    signal: controller.signal,
                    onAuthorizationRequired: ({ url }) => (this.authURL = url),
                });
                if (!controller.signal.aborted && this.$parent.notification === notification) {
                    this.$refs.keyInput.hideInput();
                    notification.meowpushKey = pushKey;
                }
            } catch {
                if (!controller.signal.aborted) {
                    this.failed = true;
                }
            } finally {
                if (!controller.signal.aborted) {
                    this.controller = null;
                    this.authURL = "";
                }
            }
        },
    },
};
</script>
