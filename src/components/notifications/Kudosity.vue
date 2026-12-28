<template>
    <div class="mb-3">
        <label for="kudosity-api-key" class="form-label">{{ $t("API Key") }}</label>
        <HiddenInput
            id="kudosity-api-key"
            v-model="$parent.notification.kudosityApiKey"
            :required="true"
            autocomplete="new-password"
        ></HiddenInput>
        <i18n-t tag="div" class="form-text" keypath="kudosityApiKeyDescription">
            <template #here>
                <a href="https://kudosity.transmitsms.com/u/settings/api" target="_blank">{{ $t("here") }}</a>
            </template>
        </i18n-t>
    </div>

    <div class="mb-3">
        <label for="kudosity-sender" class="form-label">{{ $t("kudositySender") }}</label>
        <input
            id="kudosity-sender"
            v-model="$parent.notification.kudositySender"
            type="text"
            class="form-control"
            placeholder="61400000000"
            required
        />
        <div class="form-text">{{ $t("kudositySenderDescription") }}</div>
    </div>

    <div class="mb-3">
        <label for="kudosity-recipient" class="form-label">{{ $t("Recipient Number") }}</label>
        <input
            id="kudosity-recipient"
            v-model="$parent.notification.kudosityRecipient"
            type="text"
            class="form-control"
            placeholder="61400000000"
            required
        />
        <div class="form-text">{{ $t("kudosityRecipientDescription") }}</div>
    </div>

    <div class="mb-3">
        <i18n-t tag="p" keypath="More info on:" style="margin-top: 8px">
            <a href="https://developers.kudosity.com" target="_blank">https://developers.kudosity.com</a>
        </i18n-t>
    </div>
</template>

<script>
import HiddenInput from "../HiddenInput.vue";

export default {
    components: {
        HiddenInput,
    },
};
</script>
