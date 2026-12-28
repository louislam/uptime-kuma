<template>
    <div class="mb-3">
        <label for="teampager-webhook-url" class="form-label">{{ $t("Webhook URL") }}</label>
        <input
            id="teampager-webhook-url"
            v-model="$parent.notification.teampagerWebhookURL"
            type="url"
            pattern="https?://.+"
            class="form-control"
            required
            placeholder="https://hooks.teampager.io/webhooks/…"
        />
        <div class="form-text">
            {{ $t("teampagerWebhookURLDescription") }}
        </div>
    </div>

    <div class="mb-3">
        <label for="teampager-webhook-secret" class="form-label">{{ $t("teampagerWebhookSecret") }}</label>
        <HiddenInput
            id="teampager-webhook-secret"
            v-model="$parent.notification.teampagerWebhookSecret"
            :required="true"
            autocomplete="new-password"
        ></HiddenInput>
        <div class="form-text">
            <p>{{ $t("teampagerWebhookSecretDescription") }}</p>
            <i18n-t tag="p" keypath="Read more:">
                <a href="https://www.teampager.io/help#page-the-on-call-person-from-uptime-kuma" target="_blank">
                    https://www.teampager.io/help#page-the-on-call-person-from-uptime-kuma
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
