<template>
    <div class="mb-3">
        <label for="farazsms-api-key" class="form-label">{{ $t("API Key") }}</label>
        <HiddenInput
            id="farazsms-api-key"
            v-model="$parent.notification.farazsmsApiKey"
            :required="true"
            autocomplete="new-password"
        ></HiddenInput>
        <i18n-t tag="div" class="form-text" keypath="farazsmsApiKeyDescription">
            <template #docs>
                <a href="https://docs.farazsms.com" target="_blank" rel="noopener noreferrer">
                    {{ $t("farazsmsDocs") }}
                </a>
            </template>
        </i18n-t>
    </div>
    <div class="mb-3">
        <label for="farazsms-line-number" class="form-label">{{ $t("farazsmsLineNumber") }}</label>
        <input
            id="farazsms-line-number"
            v-model="$parent.notification.farazsmsLineNumber"
            placeholder="3000505"
            type="text"
            class="form-control"
            required
        />
        <div class="form-text">{{ $t("farazsmsLineNumberDescription") }}</div>
    </div>
    <div class="mb-3">
        <label for="farazsms-recipients" class="form-label">{{ $t("Recipient Numbers") }}</label>
        <input
            id="farazsms-recipients"
            v-model="$parent.notification.farazsmsRecipients"
            placeholder="09120000000,09350000000"
            type="text"
            class="form-control"
            required
        />
        <div class="form-text">{{ $t("farazsmsRecipientsDescription") }}</div>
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
