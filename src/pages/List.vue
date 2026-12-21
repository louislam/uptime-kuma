<template>
    <transition name="slide-fade" appear>
        <MonitorList :scrollbar="true" />
    </transition>
</template>

<script>
import MonitorList from "../components/MonitorList.vue";

export default {
    components: {
        MonitorList,
    },
    watch: {
        "$root.isMobile"(newVal) {
            if (!newVal && this.$route.path === "/list") {
                this.$router.replace({ path: "/dashboard" });
            }
        },
    },
    mounted() {
        if (!this.$root.isMobile && this.$route.path === "/list") {
            this.$router.replace({ path: "/dashboard" });
        }
    },
};
</script>

<style lang="scss" scoped>
/* eslint-disable vue-scoped-css/no-unused-selector -- classes come from parents or dynamic bindings */
@import "../assets/vars";

.shadow-box {
    padding: 20px;
}
</style>
