<script setup lang="ts">
import { usePageConflict } from '@/composables/wiki/usePageConflict';

const {
  page,
  content,
  blocks,
  remaining,
  submitting,
  loadError,
  pick,
  submitResolved,
  goBackEdit,
} = usePageConflict();
</script>

<template>
  <div class="conflict-page iwiki-animate-in">
    <div class="conflict-page__inner">
      <header class="conflict-page__header">
        <button type="button" class="conflict-page__back" @click="goBackEdit">← 返回编辑</button>
        <div class="conflict-page__title-wrap">
          <h1 class="conflict-page__title">解决编辑冲突</h1>
          <p v-if="page" class="conflict-page__doc">{{ page.title }}</p>
        </div>
        <div class="conflict-page__meta">
          <span v-if="remaining > 0" class="conflict-page__badge conflict-page__badge--warn">
            剩余 {{ remaining }} 处冲突
          </span>
          <span v-else class="conflict-page__badge conflict-page__badge--ok">冲突已全部处理</span>
        </div>
      </header>

      <p v-if="loadError" class="conflict-page__error">{{ loadError }}</p>

      <template v-else>
        <section v-for="block in blocks" :key="block.index" class="conflict-block iwiki-surface">
          <div class="conflict-block__head">
            <span class="conflict-block__label">冲突 #{{ block.index + 1 }}</span>
            <span class="conflict-block__line">约第 {{ block.startLine }} 行</span>
          </div>

          <div class="conflict-block__panes">
            <div class="conflict-block__pane">
              <h3 class="conflict-block__pane-title">我的修改</h3>
              <pre class="conflict-block__pre">{{ block.oursContent.join('\n') || '（空）' }}</pre>
            </div>
            <div class="conflict-block__pane">
              <h3 class="conflict-block__pane-title">线上版本</h3>
              <pre class="conflict-block__pre">{{ block.theirsContent.join('\n') || '（空）' }}</pre>
            </div>
          </div>

          <div class="conflict-block__actions">
            <SlButton size="sm" variant="secondary" @click="pick(block.index, 'ours')">
              保留我的修改
            </SlButton>
            <SlButton size="sm" variant="secondary" @click="pick(block.index, 'theirs')">
              保留线上版本
            </SlButton>
            <SlButton size="sm" @click="pick(block.index, 'both')">两者全部保留</SlButton>
          </div>
        </section>

        <details class="conflict-page__preview iwiki-surface">
          <summary class="conflict-page__preview-summary">预览当前合并结果</summary>
          <pre class="conflict-page__preview-body">{{ content }}</pre>
        </details>

        <footer class="conflict-page__footer">
          <SlButton variant="secondary" @click="goBackEdit">取消</SlButton>
          <SlButton :disabled="submitting || remaining > 0" @click="submitResolved">
            {{ submitting ? '提交中…' : '确认并保存' }}
          </SlButton>
        </footer>
      </template>
    </div>
  </div>
</template>

<style scoped>
.conflict-page {
  min-height: calc(100vh - var(--iwiki-header-h));
  border-left: 1px solid var(--iwiki-border-subtle);
}
.conflict-page__inner {
  max-width: 56rem;
  margin: 0 auto;
  padding: 1.5rem 1.5rem 2.5rem;
}
.conflict-page__header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 0.75rem 1rem;
  margin-bottom: 1.5rem;
  padding-bottom: 1rem;
  border-bottom: 1px solid var(--iwiki-border-subtle);
}
.conflict-page__back {
  border: none;
  background: none;
  font-family: inherit;
  font-size: 0.875rem;
  color: var(--iwiki-muted-fg);
  cursor: pointer;
}
.conflict-page__back:hover {
  color: var(--iwiki-primary);
}
.conflict-page__title-wrap {
  flex: 1;
  min-width: 12rem;
}
.conflict-page__title {
  margin: 0;
  font-size: 1.375rem;
  font-weight: 700;
}
.conflict-page__doc {
  margin: 0.25rem 0 0;
  font-size: 0.8125rem;
  color: var(--iwiki-muted-fg);
}
.conflict-page__badge {
  font-size: 0.75rem;
  padding: 0.25rem 0.625rem;
  border-radius: 999px;
}
.conflict-page__badge--warn {
  color: #b45309;
  background: #fffbeb;
}
.conflict-page__badge--ok {
  color: #059669;
  background: #ecfdf5;
}
.conflict-page__error {
  color: #dc2626;
  font-size: 0.875rem;
}
.conflict-block {
  margin-bottom: 1rem;
  padding: 1rem 1.125rem;
  border: 1px solid #fecaca;
  background: #fffbfb;
}
.conflict-block__head {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  margin-bottom: 0.75rem;
}
.conflict-block__label {
  font-size: 0.8125rem;
  font-weight: 700;
  color: #b91c1c;
}
.conflict-block__line {
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
}
.conflict-block__panes {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.75rem;
  margin-bottom: 0.875rem;
}
@media (max-width: 640px) {
  .conflict-block__panes {
    grid-template-columns: 1fr;
  }
}
.conflict-block__pane-title {
  margin: 0 0 0.375rem;
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--iwiki-fg-secondary);
}
.conflict-block__pre {
  margin: 0;
  padding: 0.625rem 0.75rem;
  font-family: var(--sl-font-mono, ui-monospace, monospace);
  font-size: 0.8125rem;
  line-height: 1.55;
  background: var(--iwiki-muted);
  border-radius: var(--iwiki-radius);
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 12rem;
  overflow: auto;
}
.conflict-block__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}
.conflict-page__preview {
  margin: 1.25rem 0;
  padding: 0;
  overflow: hidden;
}
.conflict-page__preview-summary {
  padding: 0.875rem 1.125rem;
  font-size: 0.8125rem;
  font-weight: 600;
  cursor: pointer;
  list-style: none;
}
.conflict-page__preview-summary::-webkit-details-marker {
  display: none;
}
.conflict-page__preview-body {
  margin: 0;
  padding: 0 1.125rem 1.125rem;
  font-size: 0.75rem;
  line-height: 1.5;
  max-height: 16rem;
  overflow: auto;
  white-space: pre-wrap;
}
.conflict-page__footer {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
  margin-top: 1.5rem;
  padding-top: 1rem;
  border-top: 1px solid var(--iwiki-border-subtle);
}
</style>
