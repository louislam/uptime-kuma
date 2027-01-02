<template>
    <div class="mb-3">
        <label for="quikpush-api-key" class="form-label">{{ $t("quikPushApiKey") }}</label>
        <HiddenInput
            id="quikpush-api-key"
            v-model="$parent.notification.quikpushApiKey"
            :required="true"
            autocomplete="new-password"
            placeholder="qkp_…"
        ></HiddenInput>
        <div class="form-text">
            <p>{{ $t("quikPushApiKeyDescription") }}</p>
            <i18n-t tag="p" keypath="Read more:">
                <a href="https://quikpu.sh/docs/uptime-kuma.html" target="_blank">
                    https://quikpu.sh/docs/uptime-kuma.html
                </a>
            </i18n-t>
        </div>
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
