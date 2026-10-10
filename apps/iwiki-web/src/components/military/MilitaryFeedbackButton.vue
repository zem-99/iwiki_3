<script setup lang="ts">
import { computed, ref } from 'vue';
import { submitModuleFeedback } from '@/services/module-feedback';
import type { MilitaryQuery } from '@/composables/military/military-route';

const props = defineProps<{
  selection: MilitaryQuery;
  currentQuestionId?: string;
}>();

const open = ref(false);
const message = ref('');
const state = ref<'idle' | 'saving' | 'sent'>('idle');
const error = ref('');
const canSubmit = computed(() => message.value.trim().length >= 10 && state.value !== 'saving');

function close() {
  if (state.value === 'saving') return;
  open.value = false;
  state.value = 'idle';
  error.value = '';
}

async function submit() {
  if (!canSubmit.value) return;
  state.value = 'saving';
  error.value = '';
  try {
    await submitModuleFeedback({
      module: 'military_practice',
      message: message.value.trim(),
      context: {
        group: props.selection.group || '',
        scope: props.selection.scope || '',
        questionId: props.currentQuestionId || '',
      },
    });
    state.value = 'sent';
    message.value = '';
  } catch (cause) {
    state.value = 'idle';
    error.value = cause instanceof Error ? cause.message : '反馈提交失败，请稍后重试';
  }
}
</script>

<template>
  <button class="military-feedback" data-military-feedback type="button" aria-label="反馈刷题模块建议" @click="open = true">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M20 13a2 2 0 0 1-2 2H9l-5 4V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2Z" />
      <path d="M12 8v5M9.5 10.5h5" />
    </svg>
    反馈
  </button>

  <div v-if="open" class="military-feedback__mask" role="dialog" aria-modal="true" aria-labelledby="military-feedback-title">
    <form class="military-feedback__panel" data-military-feedback-form @submit.prevent="submit">
      <header>
        <div>
          <p>军理刷题</p>
          <h2 id="military-feedback-title">提交板块建议</h2>
        </div>
        <button type="button" aria-label="关闭反馈" :disabled="state==='saving'" @click="close">×</button>
      </header>
      <label>
        <span>反馈内容</span>
        <textarea v-model="message" aria-label="反馈内容" rows="5" maxlength="1000" placeholder="请描述建议或遇到的问题，至少 10 个字"></textarea>
      </label>
      <p class="military-feedback__meta">将同时记录题组、练习范围和当前题目，便于定位问题。</p>
      <p v-if="error" class="military-feedback__error" role="status">{{ error }}</p>
      <p v-if="state==='sent'" class="military-feedback__success" role="status">感谢反馈，我们已经收到你的建议。</p>
      <footer>
        <button type="button" :disabled="state==='saving'" @click="close">取消</button>
        <button v-if="state!=='sent'" class="military-feedback__primary" type="submit" :disabled="!canSubmit">
          {{ state==='saving' ? '正在提交…' : '提交反馈' }}
        </button>
        <button v-else class="military-feedback__primary" type="button" @click="close">完成</button>
      </footer>
    </form>
  </div>
</template>

<style scoped>
.military-feedback {
  position: fixed;
  right: max(16px, env(safe-area-inset-right));
  bottom: max(18px, env(safe-area-inset-bottom));
  z-index: 55;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 42px;
  padding: 10px 16px;
  border: 0;
  border-radius: 999px;
  background: #3567d5;
  color: #fff;
  font-size: 13px;
  font-weight: 600;
  box-shadow: 0 9px 24px rgb(31 55 100 / 24%);
  cursor: pointer;
}
.military-feedback svg { width: 17px; height: 17px; }
.military-feedback:hover { background: #2b58ba; }
.military-feedback:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
.military-feedback__mask {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 18px;
  box-sizing: border-box;
  background: rgb(35 53 82 / 36%);
}
.military-feedback__panel {
  width: min(460px, 100%);
  box-sizing: border-box;
  padding: 22px;
  border: 1px solid var(--course-topic-line);
  border-radius: 8px;
  background: #fff;
  color: var(--course-topic-ink);
  box-shadow: 0 18px 48px rgb(16 31 58 / 22%);
}
.military-feedback__panel header { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; }
.military-feedback__panel header p { margin: 0 0 4px; color: var(--course-topic-blue); font-size: 12px; font-weight: 700; }
.military-feedback__panel h2 { margin: 0; font-size: 20px; line-height: 1.4; }
.military-feedback__panel header button { width: 30px; height: 30px; padding: 0; border-radius: 6px; font-size: 18px; line-height: 1; }
.military-feedback__panel label { display: block; margin-top: 18px; }
.military-feedback__panel label span { display: block; margin-bottom: 7px; font-size: 13px; font-weight: 600; }
.military-feedback__panel textarea { width: 100%; box-sizing: border-box; resize: vertical; min-height: 112px; font: inherit; line-height: 1.7; }
.military-feedback__meta { margin: 9px 0 0; color: #718198; font-size: 12px; line-height: 1.6; }
.military-feedback__error { margin: 10px 0 0; color: #aa3838; font-size: 13px; }
.military-feedback__success { margin: 10px 0 0; color: #226541; font-size: 13px; }
.military-feedback__panel footer { display: flex; justify-content: flex-end; gap: 10px; margin-top: 20px; }
.military-feedback__primary { background: var(--course-topic-blue); border-color: var(--course-topic-blue); color: #fff; }
.military-feedback__primary:disabled { opacity: .55; }
@media (max-width: 600px) {
  .military-feedback { right: 13px; bottom: 15px; min-height: 38px; padding: 8px 13px; font-size: 12px; }
  .military-feedback__mask { align-items: flex-end; padding: 10px; }
  .military-feedback__panel { width: 100%; padding: 18px; }
}
</style>
