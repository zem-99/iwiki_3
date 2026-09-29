<script setup lang="ts">
/**
 * 插入模式选择弹窗：文件上传/转换完成后，让用户选择「页面内渲染」还是「附件卡片」。
 * 打开时点遮罩或 Esc 关闭（取消插入）。
 */
import { onBeforeUnmount, onMounted } from 'vue';
import type { EmbedKind } from './embed-types';
import { formatFileSize } from './embed-types';

const props = withDefaults(
  defineProps<{
    kind: EmbedKind;
    fileName: string;
    size?: number;
    /** 文件还在上传/转换中（此时只展示进度与取消） */
    busy?: boolean;
    progress?: number;
    error?: string;
    /** 该类型是否支持页面内渲染（html 支持；file 不支持） */
    canRenderInline?: boolean;
  }>(),
  { size: 0, busy: false, progress: 0, error: '', canRenderInline: true }
);
const emit = defineEmits<{ confirm: [mode: 'render' | 'card']; cancel: []; retry: [] }>();

const kindLabel: Record<string, string> = { ppt: 'PPT', pdf: 'PDF', html: 'HTML', file: '附件' };

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') emit('cancel');
}
onMounted(() => document.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown));
</script>

<template>
  <Teleport to="body">
    <div class="sl-embed-dialog" role="dialog" aria-modal="true" aria-label="选择插入方式" @click.self="emit('cancel')">
      <div class="sl-embed-dialog__box">
        <header class="sl-embed-dialog__head">
          <strong>插入 {{ kindLabel[kind] ?? '文件' }}</strong>
          <button type="button" class="sl-embed-dialog__close" title="取消" @click="emit('cancel')">✕</button>
        </header>

        <p class="sl-embed-dialog__file">
          <span class="sl-embed-dialog__file-name">{{ fileName }}</span>
          <span v-if="size" class="sl-embed-dialog__file-size">{{ formatFileSize(size) }}</span>
        </p>

        <p v-if="busy" class="sl-embed-dialog__busy">
          正在上传… {{ progress }}%
        </p>
        <p v-else-if="error" class="sl-embed-dialog__error" role="alert">{{ error }}</p>

        <div v-else class="sl-embed-dialog__modes">
          <button
            type="button"
            class="sl-embed-dialog__mode"
            :disabled="!canRenderInline"
            :title="canRenderInline ? '' : '该类型暂不支持页面内渲染'"
            @click="emit('confirm', 'render')"
          >
            <span class="sl-embed-dialog__mode-title">页面内渲染</span>
            <span class="sl-embed-dialog__mode-desc">
              <template v-if="kind === 'ppt'">文档里直接预览（Office 在线预览，可翻页、可下载）</template>
              <template v-else-if="kind === 'pdf'">文档里直接预览，滚轮翻页，宽屏自动双页</template>
              <template v-else-if="kind === 'html'">内嵌网页效果，滚轮上下滚动</template>
              <template v-else>在当前文档内直接展示</template>
            </span>
          </button>
          <button type="button" class="sl-embed-dialog__mode" @click="emit('confirm', 'card')">
            <span class="sl-embed-dialog__mode-title">附件卡片</span>
            <span class="sl-embed-dialog__mode-desc">插入长方形卡片，点击在新标签页全屏预览，可下载源文件</span>
          </button>
        </div>

        <footer class="sl-embed-dialog__foot">
          <button v-if="error" type="button" class="sl-embed-dialog__ghost" @click="emit('retry')">重试</button>
          <button type="button" class="sl-embed-dialog__ghost" @click="emit('cancel')">{{ busy ? '后台继续' : '取消' }}</button>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.sl-embed-dialog {
  position: fixed;
  inset: 0;
  z-index: 2200;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgb(15 23 42 / 38%);
  padding: 1rem;
}
.sl-embed-dialog__box {
  width: min(30rem, 100%);
  padding: 1rem 1.1rem 0.9rem;
  border: 1px solid var(--iwiki-border, #e5e7eb);
  border-radius: 12px;
  background: var(--iwiki-card, #fff);
  box-shadow: var(--iwiki-shadow-lg, 0 18px 48px rgb(15 23 42 / 20%));
  box-sizing: border-box;
}
.sl-embed-dialog__head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 0.5rem; }
.sl-embed-dialog__head strong { font-size: 0.92rem; color: var(--iwiki-fg, #111827); }
.sl-embed-dialog__close {
  border: 0;
  background: transparent;
  color: var(--iwiki-muted-fg, #6b7280);
  font-size: 0.85rem;
  cursor: pointer;
}
.sl-embed-dialog__file {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  margin: 0 0 0.75rem;
  font-size: 0.78rem;
  color: var(--iwiki-fg-secondary, #475569);
}
.sl-embed-dialog__file-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sl-embed-dialog__file-size { flex: none; color: var(--iwiki-muted-fg, #6b7280); }
.sl-embed-dialog__busy,
.sl-embed-dialog__error { margin: 0 0 0.6rem; font-size: 0.78rem; }
.sl-embed-dialog__busy { color: var(--iwiki-primary, #2563eb); }
.sl-embed-dialog__error { color: var(--iwiki-danger, #dc2626); }
.sl-embed-dialog__modes { display: grid; gap: 0.5rem; }
.sl-embed-dialog__mode {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  padding: 0.6rem 0.7rem;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 10px;
  background: var(--iwiki-card, #fff);
  text-align: left;
  cursor: pointer;
  font: inherit;
}
.sl-embed-dialog__mode:hover:not(:disabled) {
  border-color: var(--iwiki-primary-border, #c7d9ff);
  background: var(--iwiki-primary-soft, #eef4ff);
}
.sl-embed-dialog__mode:disabled { opacity: 0.5; cursor: not-allowed; }
.sl-embed-dialog__mode-title { font-size: 0.82rem; font-weight: 600; color: var(--iwiki-fg, #111827); }
.sl-embed-dialog__mode-desc { font-size: 0.72rem; color: var(--iwiki-muted-fg, #6b7280); }
.sl-embed-dialog__foot { display: flex; justify-content: flex-end; gap: 0.5rem; margin-top: 0.8rem; }
.sl-embed-dialog__ghost {
  padding: 0.3rem 0.8rem;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 999px;
  background: transparent;
  color: var(--iwiki-fg-secondary, #475569);
  font: inherit;
  font-size: 0.76rem;
  cursor: pointer;
}
.sl-embed-dialog__ghost:hover { border-color: var(--iwiki-primary-border, #c7d9ff); color: var(--iwiki-primary, #2563eb); }
</style>
