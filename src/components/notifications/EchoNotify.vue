<template>
    <div class="mb-3">
        <label class="form-label d-block">
            {{ $t("echoNotifyPushId") }}
            <HiddenInput v-model="$parent.notification.echoNotifyPushId" :required="true" autocomplete="new-password" />
        </label>
        <i18n-t tag="div" keypath="echoNotifyPushIdHelp" class="form-text">
            <a href="https://echo.dorimu.cn/dashboard/user/" target="_blank" rel="noopener noreferrer">
                {{ $t("echoNotifyDashboard") }}
            </a>
        </i18n-t>
    </div>
    <div class="mb-3">
        <label class="form-label d-block">
            {{ $t("echoNotifySigningKey") }}
            <HiddenInput v-model="$parent.notification.echoNotifySigningKey" autocomplete="new-password" />
        </label>
        <div class="form-text">{{ $t("echoNotifySigningKeyHelp") }}</div>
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
