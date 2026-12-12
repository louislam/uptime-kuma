<template>
    <div class="my-3">
        <label for="acceptedStatusCodes" class="form-label">
            {{ $t("Accepted Status Codes") }}
        </label>

        <VueMultiselect
            id="acceptedStatusCodes"
            v-model="model"
            :options="options"
            :multiple="true"
            :close-on-select="false"
            :clear-on-select="false"
            :preserve-search="true"
            :placeholder="$t('Pick Accepted Status Codes...')"
            :preselect-first="false"
            :max-height="600"
            :taggable="true"
            @tag="addAcceptedStatusCode"
        ></VueMultiselect>

        <div class="form-text">
            {{ $t("acceptedStatusCodesDescription") }}
        </div>
        <slot />
    </div>
</template>

<script>
import VueMultiselect from "vue-multiselect";

export default {
    components: {
        VueMultiselect,
    },
    props: {
        modelValue: {
            type: Array,
            default: () => [],
        },
        options: {
            type: Array,
            required: true,
        },
    },
    emits: ["update:modelValue"],
    computed: {
        model: {
            get() {
                return this.modelValue;
            },
            set(value) {
                this.$emit("update:modelValue", value);
            },
        },
    },
    methods: {
        /**
         * Add a custom accepted status code tag.
         * @param {string} newCode Status code or range to add
         * @returns {void}
         */
        addAcceptedStatusCode(newCode) {
            this.$emit("update:modelValue", [...(this.modelValue || []), newCode]);
        },
    },
};
</script>
