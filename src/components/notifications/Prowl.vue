<template>
    <div class="mb-3">
        <label for="prowl-api-key" class="form-label">
            {{ $t("API Key") }}
            <span style="color: red"><sup>*</sup></span>
        </label>
        <HiddenInput
            id="prowl-api-key"
            v-model="$parent.notification.prowlApiKey"
            :required="true"
            autocomplete="new-password"
        ></HiddenInput>
        <div class="form-text">{{ $t("prowlApiKeyDescription") }}</div>
    </div>

    <div class="mb-3">
        <label for="prowl-down-priority" class="form-label">{{ $t("prowlDownPriority") }}</label>
        <select id="prowl-down-priority" v-model="$parent.notification.prowlDownPriority" class="form-select">
            <option v-for="p in priorities" :key="p.value" :value="p.value">{{ $t(p.label) }}</option>
        </select>
    </div>

    <div class="mb-3">
        <label for="prowl-up-priority" class="form-label">{{ $t("prowlUpPriority") }}</label>
        <select id="prowl-up-priority" v-model="$parent.notification.prowlUpPriority" class="form-select">
            <option v-for="p in priorities" :key="p.value" :value="p.value">{{ $t(p.label) }}</option>
        </select>
        <div class="form-text">{{ $t("prowlPriorityDescription") }}</div>
    </div>

    <div class="mb-3">
        <i18n-t tag="p" keypath="More info on:" class="form-text">
            <a href="https://www.prowl.app/api" target="_blank" rel="noopener noreferrer">https://www.prowl.app/api</a>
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
            priorities: [
                { value: "very_low", label: "prowlPriorityVeryLow" },
                { value: "moderate", label: "prowlPriorityModerate" },
                { value: "normal", label: "Normal" },
                { value: "high", label: "High" },
                { value: "emergency", label: "prowlPriorityEmergency" },
            ],
        };
    },
    mounted() {
        if (typeof this.$parent.notification.prowlDownPriority === "undefined") {
            this.$parent.notification.prowlDownPriority = "high";
        }
        if (typeof this.$parent.notification.prowlUpPriority === "undefined") {
            this.$parent.notification.prowlUpPriority = "normal";
        }
    },
};
</script>
