<template>
    <div class="mb-3">
        <label for="amonit-integration-url" class="form-label">{{ $t("amonitIntegrationURL") }}</label>
        <HiddenInput
            id="amonit-integration-url"
            v-model="$parent.notification.amonitIntegrationURL"
            :required="true"
            autocomplete="new-password"
            placeholder="https://example.amonit.dev/api/v1/integrations/…/events"
        ></HiddenInput>
        <div class="form-text">
            <p>{{ $t("amonitIntegrationURLDescription") }}</p>
            <i18n-t tag="p" keypath="Read more:">
                <a href="https://www.amonit.dev/docs/uptime-kuma/" target="_blank">
                    https://www.amonit.dev/docs/uptime-kuma/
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
