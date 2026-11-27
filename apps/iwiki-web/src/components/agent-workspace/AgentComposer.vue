<script setup lang="ts">
import { ref } from 'vue';
import AgentIcon from './AgentIcon.vue';
const props = defineProps<{ busy: boolean; ready: boolean; placeholder: string; fail: boolean }>();
const emit = defineEmits<{ send: [text: string]; stop: []; failure: [value: boolean] }>();
const input = ref(''); const showOptions = ref(false); const field = ref<HTMLTextAreaElement>();
function send() { if (props.busy || !props.ready || !input.value.trim()) return; emit('send', input.value); input.value = ''; }
function keydown(e: KeyboardEvent) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } }
defineExpose({ focus: () => field.value?.focus(), reset: () => { input.value = ''; showOptions.value = false; } });
</script>
<template><div class="aw-composer-wrap"><form class="aw-composer" @submit.prevent="send"><textarea ref="field" v-model="input" aria-label="向 Agent 提问" :placeholder="placeholder" :disabled="!ready && !busy" rows="2" maxlength="3000" @keydown="keydown" /><div class="aw-composer-bottom"><span><AgentIcon name="network" :size="14" />{{ busy ? '探索进行中，你可以随时停止' : '从一个问题，连接更多可能' }}</span><button v-if="busy" type="button" class="aw-send aw-stop" aria-label="停止任务" @click="$emit('stop')"><AgentIcon name="stop" :size="16" /></button><button v-else class="aw-send" type="submit" aria-label="发送消息" :disabled="!ready || !input.trim()"><AgentIcon name="send" :size="18" /></button></div></form><div class="aw-composer-foot"><span>仅前端演示 · 回答与资料均为模拟数据</span><button type="button" :aria-expanded="showOptions" @click="showOptions = !showOptions">演示选项 <span>⌄</span></button></div><div v-if="showOptions" class="aw-demo-options"><label><input type="checkbox" :checked="fail" :disabled="busy" @change="$emit('failure', ($event.target as HTMLInputElement).checked)" />下次任务模拟课程 Agent 失败（单 Agent 模式为当前 Agent）</label><small>失败后点击「重试任务」，即可演示恢复。</small></div></div></template>
