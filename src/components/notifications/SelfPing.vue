<template>
    <div class="mb-3">
        <label for="selfping-api-key" class="form-label">{{ $t("API Key") }}</label>
        <HiddenInput
            id="selfping-api-key"
            v-model="$parent.notification.selfpingApiKey"
            :required="true"
            autocomplete="new-password"
        ></HiddenInput>
        <i18n-t tag="div" class="form-text" keypath="selfpingApiKeyDescription">
            <template #here>
                <a href="https://www.selfping.com/dashboard" target="_blank">{{ $t("here") }}</a>
            </template>
        </i18n-t>
    </div>

    <div class="mb-3">
        <i18n-t tag="p" keypath="More info on:" style="margin-top: 8px">
            <a href="https://www.selfping.com/docs" target="_blank">https://www.selfping.com/docs</a>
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
