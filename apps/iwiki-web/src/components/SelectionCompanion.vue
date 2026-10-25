<script setup lang="ts">
import { watch } from 'vue';
import {
  COMPANION_ACTIONS,
  COMPANION_LANGS,
  useSelectionCompanion,
  type CompanionTask,
} from '@/composables/wiki/useSelectionCompanion';

/**
 * 阅读页选中文本伴写工具条 + 流式结果小窗（§6）。
 * 仅在 PageView（阅读页）挂载；编辑页伴写由编辑器侧另行处理，不在本组件范围。
 * PageView 合并模式下（hide-toolbar），自带工具条不再弹出，伴写动作并入批注气泡，本组件保留流式结果小窗。
 */
const props = defineProps<{
  /** 当前文档标题（作为任务上下文传给后端 prompt） */
  title?: string;
  /** 切换文档时收起工具条/弹窗 */
  pageId?: string;
  /** 自带工具条并入批注气泡时置真：只隐藏工具条，选区追踪与结果小窗照常 */
  hideToolbar?: boolean;
}>();

const {
  toolbarPos,
  showToolbar,
  popup,
  popupPos,
  copied,
  runTask,
  rerunTranslate,
  retryLast,
  closePopup,
  copyOutput,
} = useSelectionCompanion();

watch(
  () => props.pageId,
  () => closePopup()
);

const ACTIONS = COMPANION_ACTIONS;

const TASK_LABELS: Record<CompanionTask, string> = {
  continue: '续写',
  polish: '润色',
  translate: '翻译',
  table: '改成表格',
};

function onRun(task: CompanionTask) {
  runTask(task, { title: props.title });
}

/** 合并模式下由 PageView 转发批注气泡里的伴写动作 */
defineExpose({ runTask });
</script>

<template>
  <Teleport to="body">
    <!-- 选区浮动工具条：mousedown.prevent 保住选区不被点击清除；合并模式下不渲染（动作在批注气泡里） -->
    <div
      v-if="showToolbar && toolbarPos && !hideToolbar"
      class="selc-toolbar"
      :style="{ left: `${toolbarPos.x}px`, top: `${toolbarPos.y}px` }"
      @mousedown.prevent
      @mouseup.stop
    >
      <button
        v-for="a in ACTIONS"
        :key="a.task"
        type="button"
        class="selc-toolbar__btn"
        @click="onRun(a.task)"
      >
        {{ a.label }}
      </button>
    </div>

    <!-- 流式结果小窗 -->
    <div
      v-if="popup.open"
      class="selc-popup"
      :style="{ left: `${popupPos.x}px`, top: `${popupPos.y}px` }"
      role="dialog"
      aria-label="AI 伴写结果"
      @mousedown.stop
    >
      <header class="selc-popup__head">
        <span class="selc-popup__title">{{ TASK_LABELS[popup.task] }}</span>
        <template v-if="popup.task === 'translate'">
          <select
            v-model="popup.lang"
            class="selc-popup__lang"
            :disabled="popup.streaming"
            aria-label="目标语言"
            @change="rerunTranslate"
          >
            <option v-for="lang in COMPANION_LANGS" :key="lang" :value="lang">{{ lang }}</option>
          </select>
        </template>
        <span class="selc-popup__spacer" />
        <button
          type="button"
          class="selc-popup__act"
          :disabled="!popup.output"
          @click="copyOutput"
        >
          {{ copied ? '已复制' : '复制' }}
        </button>
        <button type="button" class="selc-popup__close" aria-label="关闭" @click="closePopup">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </header>

      <div class="selc-popup__body">
        <p v-if="popup.error" class="selc-popup__error">
          {{ popup.error }}
          <button type="button" class="selc-popup__retry" @click="retryLast">重试</button>
        </p>
        <SlMarkdownView v-else-if="popup.output" :content="popup.output" />
        <p v-else-if="popup.streaming" class="selc-popup__loading">
          <span class="selc-popup__spinner" /> 正在生成…
        </p>
        <p v-else class="selc-popup__empty">没有可显示的内容</p>
      </div>

      <footer v-if="popup.streaming" class="selc-popup__foot">
        <span class="selc-popup__cursor" />
        AI 正在输出，可随时 Esc 关闭
      </footer>
    </div>
  </Teleport>
</template>

<style scoped>
.selc-toolbar {
  position: fixed;
  z-index: 2200;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 4px;
  border-radius: 10px;
  border: 1px solid var(--iwiki-border, #e5e7eb);
  background: var(--iwiki-card, #fff);
  box-shadow: 0 10px 30px rgb(15 23 42 / 14%);
  width: max-content;
}
.selc-toolbar__btn {
  border: none;
  background: none;
  font: inherit;
  font-size: 0.8125rem;
  color: var(--iwiki-text, #111827);
  padding: 5px 10px;
  border-radius: 7px;
  cursor: pointer;
  white-space: nowrap;
}
.selc-toolbar__btn:hover {
  background: color-mix(in srgb, var(--iwiki-primary, #4f6ef7) 10%, transparent);
  color: var(--iwiki-primary, #4f6ef7);
}

.selc-popup {
  position: fixed;
  z-index: 2200;
  width: min(520px, calc(100vw - 24px));
  max-height: min(64vh, 560px);
  display: flex;
  flex-direction: column;
  border-radius: 12px;
  border: 1px solid var(--iwiki-border, #e5e7eb);
  background: var(--iwiki-card, #fff);
  box-shadow: 0 18px 48px rgb(15 23 42 / 18%);
  overflow: hidden;
}
.selc-popup__head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--iwiki-border-subtle, #f1f5f9);
  flex: none;
}
.selc-popup__title {
  font-size: 0.8125rem;
  font-weight: 700;
  color: var(--iwiki-primary, #4f6ef7);
}
.selc-popup__lang {
  font: inherit;
  font-size: 0.75rem;
  border: 1px solid var(--iwiki-border, #e5e7eb);
  border-radius: 6px;
  background: none;
  color: inherit;
  padding: 2px 4px;
}
.selc-popup__spacer {
  flex: 1;
}
.selc-popup__act,
.selc-popup__close {
  border: none;
  background: none;
  font: inherit;
  font-size: 0.75rem;
  color: var(--iwiki-text-secondary, #6b7280);
  cursor: pointer;
  padding: 4px 6px;
  border-radius: 6px;
}
.selc-popup__act:hover:not(:disabled),
.selc-popup__close:hover {
  background: color-mix(in srgb, var(--iwiki-primary, #4f6ef7) 10%, transparent);
  color: var(--iwiki-primary, #4f6ef7);
}
.selc-popup__act:disabled {
  opacity: 0.45;
  cursor: default;
}

.selc-popup__body {
  padding: 10px 14px 12px;
  overflow: auto;
  font-size: 0.875rem;
  line-height: 1.65;
  min-height: 48px;
}
.selc-popup__loading,
.selc-popup__empty {
  margin: 0;
  color: var(--iwiki-text-secondary, #6b7280);
  font-size: 0.8125rem;
  display: flex;
  align-items: center;
  gap: 6px;
}
.selc-popup__error {
  margin: 0;
  color: #c62828;
  font-size: 0.8125rem;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
}
.selc-popup__retry {
  border: 1px solid currentColor;
  border-radius: 6px;
  background: none;
  color: inherit;
  font: inherit;
  font-size: 0.6875rem;
  padding: 1px 8px;
  cursor: pointer;
  margin-left: 6px;
}
.selc-popup__retry:hover {
  background: color-mix(in srgb, currentColor 10%, transparent);
}
.selc-popup__spinner {
  width: 12px;
  height: 12px;
  flex: none;
  border-radius: 50%;
  border: 2px solid color-mix(in srgb, var(--iwiki-primary, #4f6ef7) 30%, transparent);
  border-top-color: var(--iwiki-primary, #4f6ef7);
  animation: selc-spin 0.8s linear infinite;
}
@keyframes selc-spin {
  to {
    transform: rotate(360deg);
  }
}

.selc-popup__foot {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-top: 1px solid var(--iwiki-border-subtle, #f1f5f9);
  font-size: 0.6875rem;
  color: var(--iwiki-text-secondary, #6b7280);
}
.selc-popup__cursor {
  width: 7px;
  height: 13px;
  background: var(--iwiki-primary, #4f6ef7);
  animation: selc-blink 1s steps(1) infinite;
}
@keyframes selc-blink {
  50% {
    opacity: 0;
  }
}

@media(max-width:640px){.selc-toolbar{max-width:calc(100vw - 16px);flex-wrap:wrap;box-sizing:border-box}.selc-toolbar__btn{min-height:44px}.selc-popup{max-width:calc(100vw - 16px);max-height:70dvh;overflow:auto;box-sizing:border-box}.selc-popup__head{flex-wrap:wrap}}
</style>
