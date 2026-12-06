<template>
    <div class="mb-3">
        <label for="opush-key" class="form-label">
            {{ $t("opushKey") }}
            <span style="color: red"><sup>*</sup></span>
        </label>
        <HiddenInput
            id="opush-key"
            v-model="$parent.notification.opushKey"
            :required="true"
            autocomplete="new-password"
        ></HiddenInput>
        <div class="form-text">{{ $t("opushKeyDescription") }}</div>
    </div>

    <div class="mb-3">
        <label for="opush-server-url" class="form-label">{{ $t("Server URL") }}</label>
        <input
            id="opush-server-url"
            v-model="$parent.notification.opushServerURL"
            type="url"
            class="form-control"
            placeholder="https://opu.sh"
        />
        <div class="form-text">{{ $t("opushServerURLDescription") }}</div>
    </div>

    <div class="mb-3">
        <label for="opush-down-level" class="form-label">{{ $t("opushDownLevel") }}</label>
        <select id="opush-down-level" v-model="$parent.notification.opushDownLevel" class="form-select">
            <option v-for="level in levels" :key="level.value" :value="level.value">{{ $t(level.label) }}</option>
        </select>
    </div>

    <div class="mb-3">
        <label for="opush-up-level" class="form-label">{{ $t("opushUpLevel") }}</label>
        <select id="opush-up-level" v-model="$parent.notification.opushUpLevel" class="form-select">
            <option v-for="level in levels" :key="level.value" :value="level.value">{{ $t(level.label) }}</option>
        </select>
        <div class="form-text">{{ $t("opushLevelDescription") }}</div>
    </div>

    <div class="mb-3">
        <label for="opush-group" class="form-label">{{ $t("opushGroup") }}</label>
        <input
            id="opush-group"
            v-model="$parent.notification.opushGroup"
            type="text"
            class="form-control"
            placeholder="Uptime Kuma"
        />
    </div>

    <div class="mb-3">
        <label for="opush-sound" class="form-label">{{ $t("Notification Sound") }}</label>
        <input id="opush-sound" v-model="$parent.notification.opushSound" type="text" class="form-control" />
        <div class="form-text">{{ $t("opushSoundDescription") }}</div>
    </div>

    <div class="mb-3">
        <i18n-t tag="p" keypath="More info on:" class="form-text">
            <a href="https://opu.sh/docs" target="_blank" rel="noopener noreferrer">https://opu.sh/docs</a>
        </i18n-t>
    </div>
</template>

<script>
import HiddenInput from "../HiddenInput.vue";

export default {
    components: {
        HiddenInput,
    },
    data() {
        return {
            levels: [
                { value: "passive", label: "opushLevelPassive" },
                { value: "active", label: "opushLevelActive" },
                { value: "timeSensitive", label: "opushLevelTimeSensitive" },
            ],
        };
    },
    mounted() {
        if (typeof this.$parent.notification.opushDownLevel === "undefined") {
            this.$parent.notification.opushDownLevel = "timeSensitive";
        }
        if (typeof this.$parent.notification.opushUpLevel === "undefined") {
            this.$parent.notification.opushUpLevel = "active";
        }
    },
};
</script>
