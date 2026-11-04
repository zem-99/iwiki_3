<script setup lang="ts">
import { defineAsyncComponent, ref } from 'vue';
const Modal = defineAsyncComponent(() => import('./AgentWorkspaceModal.vue'));
const open = ref(true);
// This launcher renders only on the existing public login screen of the test host.
// It grants no application/API access and stores no session data.
</script>
<template><button v-if="!open" class="aw-preview-reopen" @click="open = true">重新体验 AI 协作 Demo ↗</button><Modal v-if="open" @close="open = false" /></template>
<style scoped>.aw-preview-reopen{position:fixed;right:24px;bottom:24px;z-index:50;border:1px solid #dce6ff;border-radius:10px;background:#3370ff;color:white;box-shadow:0 6px 30px #3370ff33;padding:14px 20px;font:500 13px var(--iwiki-font);cursor:pointer}</style>
