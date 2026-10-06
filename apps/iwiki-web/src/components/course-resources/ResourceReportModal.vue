<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import type { ContributionClient, Resource } from '@/types/course-resources';
import { courseFormError } from '@/composables/course-resources/useCourseContribution';
const props = defineProps<{ open: boolean; client: Pick<ContributionClient, 'reportResource'>; resource: Resource | null }>();
const emit = defineEmits<{ 'update:open': [value: boolean]; reported: [result: { reportId: string; status: 'open' }] }>();
const dialog = ref<HTMLDialogElement>(); const reason = ref(''), message = ref(''), busy = ref(false), submitted = ref(false);
let token = 0; let returnFocus: HTMLElement | null = null;
watch(() => props.resource?.id, () => { token++; reason.value = ''; message.value = ''; busy.value = false; submitted.value = false; });
watch(() => props.open, async open => { if (open) returnFocus = document.activeElement as HTMLElement; await nextTick(); if (open && !dialog.value?.open) dialog.value?.showModal(); else if (!open && dialog.value?.open) { dialog.value.close(); returnFocus?.focus(); } }, { immediate: true });
function close() { emit('update:open', false); }
function containFocus(event: KeyboardEvent) { if (event.key !== 'Tab' || !dialog.value) return; const controls = [...dialog.value.querySelectorAll<HTMLElement>('button:not([disabled]),textarea:not([disabled])')].filter(el => el.getClientRects().length > 0); const first = controls[0], last = controls[controls.length - 1]; if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); } }
async function submit() {
  if (busy.value || submitted.value || !props.resource) return;
  if (!reason.value.trim()) { message.value = '请填写举报理由'; return; }
  busy.value = true; message.value = ''; const current = ++token;
  try { const response = await props.client.reportResource(props.resource.id, reason.value.trim()); if (current !== token) return; submitted.value = true; message.value = '举报已提交，等待审核。资料不会因此自动隐藏。'; emit('reported', response); }
  catch (error) { if (current === token) { const detail = courseFormError(error); message.value = detail.fieldErrors?.reason || detail.message; if (detail.retryAfterSeconds) message.value += ` 请在 ${detail.retryAfterSeconds} 秒后重试。`; } }
  finally { if (current === token) busy.value = false; }
}
onBeforeUnmount(() => { token++; dialog.value?.close(); });
</script>

<template>
  <dialog ref="dialog" class="report" aria-labelledby="resource-report-title" @cancel.prevent="close" @close="emit('update:open', false)" @keydown="containFocus"><header><h2 id="resource-report-title">举报资料</h2><button type="button" class="close" aria-label="关闭举报表单" autofocus @click="close">×</button></header><p class="title">{{ resource?.title }}</p><form novalidate @submit.prevent="submit"><label for="resource-report-reason">举报理由</label><textarea id="resource-report-reason" v-model="reason" rows="5" placeholder="请说明问题，方便审核人员核对" :disabled="busy || submitted"></textarea><p v-if="message" class="status" role="status">{{ message }}</p><footer><button type="button" @click="close">关闭</button><button v-if="!submitted" type="submit" class="primary" :disabled="busy || !resource">{{ busy ? '正在提交…' : '提交举报' }}</button></footer></form></dialog>
</template>

<style scoped>
.report { box-sizing:border-box; width:min(520px,calc(100vw - 32px)); max-height:calc(100dvh - 40px); margin:auto; padding:25px; border:1px solid var(--iwiki-border); border-radius:14px; background:var(--iwiki-card); color:var(--iwiki-fg); font-family:var(--iwiki-font); box-shadow:0 8px 30px rgb(38 75 126 / 20%); }.report::backdrop { background:rgb(21 40 73 / 32%); }.report header { display:flex; justify-content:space-between; align-items:flex-start; gap:15px; }.report h2 { margin:0; font-size:25px; }.report .title { overflow-wrap:anywhere; color:var(--iwiki-fg-secondary); line-height:1.6; }.report label { display:block; margin-bottom:10px; font-size:16px; font-weight:600; }.report textarea { box-sizing:border-box; width:100%; padding:12px; border:1px solid var(--iwiki-border); border-radius:8px; background:var(--iwiki-card); color:var(--iwiki-fg); font:inherit; font-size:15px; resize:vertical; line-height:1.6; }.report button { padding:9px 16px; border:1px solid var(--iwiki-primary-border); border-radius:8px; background:var(--iwiki-card); color:var(--iwiki-primary); font:inherit; font-size:15px; cursor:pointer; }.report .close { width:32px; height:32px; padding:0; border:0; background:var(--iwiki-primary-soft); font-size:25px; }.report .primary { background:var(--iwiki-primary); color:var(--iwiki-card); border-color:var(--iwiki-primary); }.report button:disabled { opacity:.5; cursor:default; }.report .status { padding:13px; border-radius:8px; background:var(--iwiki-muted); color:var(--iwiki-fg-secondary); line-height:1.6; }.report footer { display:flex; justify-content:flex-end; gap:10px; margin-top:20px; }.report :focus-visible { outline:3px solid var(--iwiki-primary); outline-offset:3px; }
@media(max-width:480px) { .report { width:calc(100vw - 16px); max-height:calc(100dvh - 16px); padding:18px; }.report footer button { flex:1; } }
</style>
