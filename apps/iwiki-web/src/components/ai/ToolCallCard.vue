<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { agentProgressLabel } from '@/services/agent-message';
import type { AgentStep } from '@/services/ai-agent-client';

const props = withDefaults(
  defineProps<{
    step: AgentStep;
    /** 运行中默认展开；完成后收起（search_kb 命中默认展开） */
    live?: boolean;
  }>(),
  { live: false }
);

const emit = defineEmits<{
  (e: 'open', spaceId: string, pageId: string): void;
  (e: 'openUrl', url: string): void;
  (e: 'edit', spaceId: string, pageId: string): void;
  (e: 'retry', step: AgentStep): void;
}>();

const TOOL_LABELS: Record<string, string> = {
  list_spaces: '浏览空间',
  list_docs: '列出文档',
  read_current_doc: '读取当前文档',
  read_doc: '读取文档',
  search_kb: '检索知识库',
  search_web: '全网搜索',
  fetch_url: '抓取网页',
  get_doc_outline: '查看大纲',
  list_recent_docs: '最近阅读',
  write_note: '创建笔记',
  append_to_doc: '追加内容',
  ask_clarify: '向你确认',
};

/** 过渡旁白（模型在工具间隙的说明文字），渲染为轻量文本行 */
const isNarration = computed(() => props.step.name === '_narration');
const label = computed(() => TOOL_LABELS[props.step.name] ?? props.step.name);

const defaultExpanded = computed(() => {
  if (props.step.status === 'running') return true;
  if (props.step.status === 'error') return true;
  if (props.step.name === 'search_kb' && (props.step.kbHits?.length ?? 0) > 0) return true;
  // 读取/检索类有结果详情时默认展开——让用户直接看到「工具拿到了什么」
  if (props.step.status === 'ok' && Boolean(props.step.detail)) return true;
  return false;
});
const expanded = ref(defaultExpanded.value);

function toggle() {
  if (isNarration.value) return;
  expanded.value = !expanded.value;
}

const hits = computed(() => props.step.kbHits ?? []);
const webHits = computed(() => props.step.webHits ?? []);
const isDegraded = computed(() => Boolean(props.step.degraded));

function scorePercent(score?: number): string {
  if (score == null || !Number.isFinite(score)) return '';
  const pct = Math.round(Math.min(1, Math.max(0, score)) * 100);
  return pct > 0 ? `${pct}%` : '';
}

function retry() {
  emit('retry', props.step);
}

/** 运行中实时耗时计数 + 长任务阶段提示（>10s 的抓取/保存等给用户明确进度） */
const liveMs = ref(0);
let liveTimer: ReturnType<typeof setInterval> | undefined;
const startLive = () => {
  if (liveTimer) return;
  const startedAt = props.step.startedAt ?? Date.now();
  liveMs.value = Date.now() - startedAt;
  liveTimer = setInterval(() => {
    liveMs.value = Date.now() - startedAt;
  }, 100);
};
const stopLive = () => {
  if (liveTimer) {
    clearInterval(liveTimer);
    liveTimer = undefined;
  }
};
watch(
  () => props.step.status,
  (s) => (s === 'running' ? startLive() : stopLive()),
  { immediate: true }
);
onMounted(() => {
  if (props.step.status === 'running') startLive();
});
onUnmounted(stopLive);

const runningHint = computed(() => {
  if (props.step.status !== 'running') return '';
  const progress = agentProgressLabel(props.step.progress, props.step.linkIndex);
  if (progress) return progress;
  if (props.step.name === 'write_note') return '正在保存…';
  if (props.step.name === 'fetch_url') return '正在抓取网页…';
  if (props.step.name === 'search_web') return '正在联网搜索…';
  return '';
});
</script>

<template>
  <!-- 旁白：轻量文字行 -->
  <p v-if="isNarration" class="tcc-narration">{{ step.summary }}</p>

  <div v-else class="tcc" :class="[`tcc--${step.status}`, { 'tcc--degraded': isDegraded }]">
    <button type="button" class="tcc__head" :aria-expanded="expanded" @click="toggle">
      <span class="tcc__state" aria-hidden="true">
        <span v-if="step.status === 'running'" class="tcc__spinner" />
        <svg
          v-else-if="step.status === 'ok'"
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.5"
        >
          <path d="M20 6 9 17l-5-5" />
        </svg>
        <svg v-else width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
          <path d="M18 6 6 18M6 6l12 12" />
        </svg>
      </span>
      <span class="tcc__name">{{ label }}</span>
      <span v-if="step.argsSummary" class="tcc__args">{{ step.argsSummary }}</span>
      <span v-if="runningHint" class="tcc__hint">{{ runningHint }}</span>
      <span
        v-if="step.status === 'running' || (step.status === 'ok' && step.ms != null)"
        class="tcc__ms"
      >{{ step.status === 'running' ? `${(liveMs / 1000).toFixed(1)}s` : `${((step.ms ?? 0) / 1000).toFixed(1)}s` }}</span>
      <svg
        class="tcc__chevron"
        :class="{ 'tcc__chevron--open': expanded }"
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        aria-hidden="true"
      >
        <path d="M6 9l6 6 6-6" />
      </svg>
    </button>

    <div v-if="step.noteRef" class="tcc__actions">
      <button type="button" class="tcc__link" @click.stop="emit('open', step.noteRef.spaceId, step.noteRef.pageId)">打开笔记</button>
      <button type="button" class="tcc__link" @click.stop="emit('edit', step.noteRef.spaceId, step.noteRef.pageId)">继续编辑</button>
    </div>
    <p v-if="step.status === 'running' && liveMs >= 10000" class="tcc__elapsed" role="status">{{ runningHint || '正在执行工具…' }} · 已用时 {{ Math.floor(liveMs / 1000) }} 秒</p>
    <div class="tcc__collapse" :class="{ 'tcc__collapse--open': expanded }" :inert="!expanded" :aria-hidden="!expanded">
      <div class="tcc__collapse-inner">
        <div class="tcc__body">
          <p v-if="step.status === 'error'" class="tcc__error">
            {{ step.error || step.summary || '执行失败' }}
            <button type="button" class="tcc__retry" @click.stop="retry">重试</button>
          </p>
          <p v-else-if="step.summary" class="tcc__summary">
            <span v-if="isDegraded" class="tcc__degraded-label">已降级</span>
            {{ step.summary }}
          </p>

          <!-- search_kb 命中列表 -->
          <ul v-if="hits.length" class="tcc__hits">
            <li v-for="h in hits" :key="h.pageId">
              <button type="button" class="tcc__hit" @click.stop="emit('open', h.spaceId, h.pageId)">
                <span class="tcc__hit-title">{{ h.title }}</span>
                <span v-if="scorePercent(h.score)" class="tcc__hit-score">{{ scorePercent(h.score) }}</span>
                <span class="tcc__hit-excerpt">{{ h.excerpt }}</span>
              </button>
            </li>
          </ul>

          <!-- search_web 命中列表 -->
          <ul v-if="webHits.length" class="tcc__hits">
            <li v-for="h in webHits" :key="h.url">
              <button type="button" class="tcc__hit" @click.stop="emit('openUrl', h.url)">
                <span class="tcc__hit-title">{{ h.title }} <span class="tcc__hit-ext">↗</span></span>
                <span class="tcc__hit-excerpt">{{ h.snippet }}</span>
              </button>
            </li>
          </ul>

          <!-- 读取 / 检索 / 大纲 / 树等工具的结果详情（人类可读文本） -->
          <pre v-if="step.detail" class="tcc__detail">{{ step.detail }}</pre>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tcc__actions { display: flex; gap: 1rem; padding: 0.25rem 0.625rem 0.625rem; }
.tcc__elapsed { margin: 0; padding: 0.25rem 0.625rem 0.5rem; font-size: 0.75rem; color: var(--iwiki-muted-fg); }
.tcc-narration {
  margin: 0 0 0.5rem;
  padding: 0.375rem 0.625rem;
  border-left: 2px solid var(--iwiki-border-subtle);
  color: var(--iwiki-text-secondary, var(--iwiki-text-2, #6b7280));
  font-size: 0.8125rem;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
}
.tcc {
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 8px;
  background: var(--iwiki-card);
  margin-bottom: 0.25rem;
  min-width: 0;
  color: var(--iwiki-fg);
  overflow: hidden;
}
.tcc--running {
  border-color: color-mix(in srgb, var(--iwiki-primary, #4f6ef7) 40%, transparent);
}
.tcc--error {
  border-color: #ef9a9a;
  background: color-mix(in srgb, #ef5350 5%, var(--iwiki-card));
}
.tcc--degraded {
  border-color: var(--iwiki-border-subtle);
  background: color-mix(in srgb, #64748b 6%, var(--iwiki-card));
}
.tcc__degraded-label {
  display: inline-block;
  margin-right: 0.35rem;
  color: var(--iwiki-text-secondary, #64748b);
  font-size: 0.6875rem;
}
.tcc__head {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  width: 100%;
  padding: 0.4375rem 0.625rem;
  background: none;
  border: none;
  cursor: pointer;
  text-align: left;
  font: inherit;
  color: inherit;
}
.tcc__state {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  flex: none;
  border-radius: 50%;
  color: #2e7d32;
  background: color-mix(in srgb, currentColor 12%, transparent);
}
.tcc--error .tcc__state {
  color: #c62828;
}
.tcc__spinner {
  width: 11px;
  height: 11px;
  border-radius: 50%;
  border: 2px solid color-mix(in srgb, var(--iwiki-primary, #4f6ef7) 30%, transparent);
  border-top-color: var(--iwiki-primary, #4f6ef7);
  animation: tcc-spin 0.8s linear infinite;
}
@keyframes tcc-spin {
  to {
    transform: rotate(360deg);
  }
}
.tcc__name {
  font-size: 0.8125rem;
  font-weight: 600;
  flex: none;
}
.tcc__args {
  font-size: 0.75rem;
  color: var(--iwiki-text-secondary, var(--iwiki-text-2, #6b7280));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}
.tcc__hint {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.6875rem;
  color: var(--iwiki-text-secondary, var(--iwiki-text-2, #6b7280));
}
.tcc__hint + .tcc__ms {
  margin-left: auto;
}
.tcc__ms {
  margin-left: auto;
  flex: none;
  font-size: 0.6875rem;
  color: var(--iwiki-text-secondary, var(--iwiki-text-2, #6b7280));
  font-variant-numeric: tabular-nums;
}
.tcc__ms + .tcc__chevron {
  margin-left: 0.25rem;
}
.tcc__chevron {
  flex: none;
  color: var(--iwiki-text-secondary, var(--iwiki-text-2, #6b7280));
  transition: transform 0.15s ease;
}
.tcc__ms + .tcc__chevron {
  margin-left: 0.25rem;
}
.tcc__head > .tcc__chevron {
  margin-left: 0.25rem;
}
.tcc__chevron--open {
  transform: rotate(180deg);
}
.tcc__collapse {
  display: grid;
  grid-template-rows: 0fr;
  visibility: hidden;
  transition: grid-template-rows 150ms ease, visibility 150ms;
}
.tcc__collapse--open {
  grid-template-rows: 1fr;
  visibility: visible;
}
.tcc__collapse-inner {
  min-height: 0;
  overflow: hidden;
}
.tcc__body {
  padding: 0.125rem 0.625rem 0.5rem;
  overflow-wrap: anywhere;
}
.tcc__head:focus-visible,
.tcc__hit:focus-visible,
.tcc__retry:focus-visible,
.tcc__link:focus-visible {
  outline: 2px solid var(--iwiki-primary);
  outline-offset: -2px;
}
@media (prefers-reduced-motion: reduce) {
  .tcc__collapse, .tcc__chevron { transition: none; }
  .tcc__spinner { animation: none; }
}
.tcc__summary {
  margin: 0.25rem 0 0.375rem;
  font-size: 0.8125rem;
  line-height: 1.55;
  color: var(--iwiki-text-secondary, var(--iwiki-text-2, #6b7280));
  white-space: pre-wrap;
  word-break: break-word;
}
.tcc__detail {
  margin: 0.375rem 0 0.25rem;
  padding: 0.5rem 0.625rem;
  max-height: 240px;
  overflow: auto;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 6px;
  background: color-mix(in srgb, var(--iwiki-primary, #4f6ef7) 3%, transparent);
  color: var(--iwiki-fg);
  font-family: ui-monospace, 'SFMono-Regular', Consolas, 'Courier New', monospace;
  font-size: 0.75rem;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
}
.tcc__error {
  margin: 0.25rem 0 0.375rem;
  font-size: 0.8125rem;
  line-height: 1.55;
  color: #c62828;
  white-space: pre-wrap;
  word-break: break-word;
  display: flex;
  gap: 0.5rem;
  align-items: baseline;
  flex-wrap: wrap;
}
.tcc__retry {
  flex: none;
  border: 1px solid currentColor;
  border-radius: 6px;
  background: none;
  color: inherit;
  font: inherit;
  font-size: 0.6875rem;
  padding: 0.0625rem 0.5rem;
  cursor: pointer;
}
.tcc__retry:hover {
  background: color-mix(in srgb, currentColor 10%, transparent);
}
.tcc__link {
  border: none;
  background: none;
  color: var(--iwiki-primary, #4f6ef7);
  font: inherit;
  font-size: 0.75rem;
  cursor: pointer;
  padding: 0;
}
.tcc__hits {
  list-style: none;
  margin: 0;
  padding: 0;
}
.tcc__hit {
  display: block;
  width: 100%;
  text-align: left;
  border: none;
  background: color-mix(in srgb, var(--iwiki-primary, #4f6ef7) 4%, transparent);
  border-radius: 6px;
  padding: 0.375rem 0.5rem;
  margin-bottom: 0.25rem;
  cursor: pointer;
  font: inherit;
  color: inherit;
}
.tcc__hit:hover {
  background: color-mix(in srgb, var(--iwiki-primary, #4f6ef7) 10%, transparent);
}
.tcc__hit-title {
  display: inline-block;
  font-size: 0.8125rem;
  font-weight: 600;
  margin-right: 0.375rem;
}
.tcc__hit-ext {
  font-weight: 400;
  font-size: 0.75rem;
}
.tcc__hit-score {
  display: inline-block;
  font-size: 0.6875rem;
  color: var(--iwiki-primary, #4f6ef7);
  background: color-mix(in srgb, var(--iwiki-primary, #4f6ef7) 12%, transparent);
  border-radius: 999px;
  padding: 0 0.375rem;
  margin-right: 0.375rem;
}
.tcc__hit-excerpt {
  display: block;
  font-size: 0.75rem;
  color: var(--iwiki-text-secondary, var(--iwiki-text-2, #6b7280));
  overflow: hidden;
  text-overflow: ellipsis;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  margin-top: 0.125rem;
}
</style>
