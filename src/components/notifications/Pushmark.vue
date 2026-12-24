<template>
    <div class="mb-3">
        <label for="pushmark-channel" class="form-label">{{ $t("pushmarkChannel") }}</label>
        <HiddenInput
            id="pushmark-channel"
            v-model="$parent.notification.pushmarkChannel"
            :required="true"
            autocomplete="new-password"
            placeholder="https://api.pushmark.app/…"
        ></HiddenInput>
        <div class="form-text">
            <p>{{ $t("pushmarkChannelDescription") }}</p>
            <i18n-t tag="p" keypath="Read more:">
                <a href="https://docs.pushmark.app/tools/uptime-kuma" target="_blank">
                    https://docs.pushmark.app/tools/uptime-kuma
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
