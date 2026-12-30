<template>
    <div class="mb-3">
        <label for="mezon-webhook-url" class="form-label">{{ $t("Webhook URL") }}</label>
        <HiddenInput
            id="mezon-webhook-url"
            v-model="$parent.notification.mezonWebhookURL"
            :required="true"
            autocomplete="new-password"
            placeholder="https://webhook.mezon.ai/webhooks/…"
        ></HiddenInput>
        <div class="form-text">
            <p>{{ $t("wayToGetMezonURL") }}</p>
            <i18n-t tag="p" keypath="Read more:">
                <a href="https://mezon.ai/docs/en/developer/webhooks/channel-webhook" target="_blank">
                    https://mezon.ai/docs/en/developer/webhooks/channel-webhook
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
