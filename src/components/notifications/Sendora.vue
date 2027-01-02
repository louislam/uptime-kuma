<template>
    <div class="mb-3">
        <label for="sendora-server-key" class="form-label">{{ $t("sendoraServerKey") }}</label>
        <HiddenInput
            id="sendora-server-key"
            v-model="$parent.notification.sendoraServerKey"
            :required="true"
            autocomplete="new-password"
        ></HiddenInput>
        <i18n-t tag="div" keypath="sendoraServerKeyHelp" class="form-text">
            <a href="https://app.sendora.se/servers" target="_blank" rel="noopener noreferrer">app.sendora.se</a>
        </i18n-t>
    </div>
    <div class="mb-3">
        <label for="sendora-from-email" class="form-label">{{ $t("From Email") }}</label>
        <input
            id="sendora-from-email"
            v-model="$parent.notification.sendoraFromEmail"
            type="text"
            class="form-control"
            required
            autocomplete="false"
            placeholder="alerts@example.com"
        />
        <div class="form-text">{{ $t("sendoraFromEmailHelp") }}</div>
    </div>
    <div class="mb-3">
        <label for="sendora-from-name" class="form-label">{{ $t("From Name") }}</label>
        <input
            id="sendora-from-name"
            v-model="$parent.notification.sendoraFromName"
            type="text"
            class="form-control"
            autocomplete="false"
        />
    </div>
    <div class="mb-3">
        <label for="sendora-to-email" class="form-label">{{ $t("To Email") }}</label>
        <input
            id="sendora-to-email"
            v-model="$parent.notification.sendoraToEmail"
            type="text"
            class="form-control"
            required
            autocomplete="false"
            placeholder="example2@kuma.pet, example3@kuma.pet"
        />
        <div class="form-text">{{ $t("Separate multiple email addresses with commas") }}</div>
    </div>
    <div class="mb-3">
        <label for="sendora-cc-email" class="form-label">{{ $t("smtpCC") }}</label>
        <input
            id="sendora-cc-email"
            v-model="$parent.notification.sendoraCcEmail"
            type="text"
            class="form-control"
            autocomplete="false"
        />
    </div>
    <div class="mb-3">
        <label for="sendora-bcc-email" class="form-label">{{ $t("smtpBCC") }}</label>
        <input
            id="sendora-bcc-email"
            v-model="$parent.notification.sendoraBccEmail"
            type="text"
            class="form-control"
            autocomplete="false"
        />
    </div>
    <div class="mb-3">
        <label for="sendora-subject" class="form-label">{{ $t("emailCustomSubject") }}</label>
        <TemplatedInput
            id="sendora-subject"
            v-model="$parent.notification.customSubject"
            :required="false"
            placeholder=""
        ></TemplatedInput>
        <div class="form-text">{{ $t("leave blank for default subject") }}</div>
    </div>
    <div class="mb-3">
        <label for="sendora-body" class="form-label">{{ $t("emailCustomBody") }}</label>
        <TemplatedTextarea
            id="sendora-body"
            v-model="$parent.notification.customBody"
            :required="false"
            placeholder=""
        ></TemplatedTextarea>
        <div class="form-text">{{ $t("leave blank for default body") }}</div>
    </div>
    <div class="mb-3">
        <div class="form-check">
            <input
                id="sendora-use-html-body"
                v-model="$parent.notification.htmlBody"
                class="form-check-input"
                type="checkbox"
                value=""
            />
            <label class="form-check-label" for="sendora-use-html-body">
                {{ $t("Use HTML for custom E-mail body") }}
            </label>
        </div>
    </div>
    <i18n-t tag="p" keypath="More info on:" style="margin-top: 8px">
        <a href="https://sendora.se/docs/quickstart" target="_blank" rel="noopener noreferrer">
            https://sendora.se/docs/quickstart
        </a>
    </i18n-t>
</template>

<script>
import HiddenInput from "../HiddenInput.vue";
import TemplatedInput from "../TemplatedInput.vue";
import TemplatedTextarea from "../TemplatedTextarea.vue";

export default {
    components: {
        HiddenInput,
        TemplatedInput,
        TemplatedTextarea,
    },
    mounted() {
        if (typeof this.$parent.notification.sendoraFromName === "undefined") {
            this.$parent.notification.sendoraFromName = "Uptime Kuma";
        }
    },
};
</script>
