<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { agentProgressLabel } from '@/services/agent-message';
import type { AgentStep } from '@/services/ai-agent-client';
import { DEFAULT_AGENTS } from '@/services/agent-definitions';

const props = defineProps<{ step: AgentStep }>();

const emit = defineEmits<{
  (e: 'open', spaceId: string, pageId: string): void;
  (e: 'openUrl', url: string): void;
  (e: 'edit', spaceId: string, pageId: string): void;
  (e: 'retry', step: AgentStep): void;
}>();

/** 每类工具的语义图标（24 网格描边路径） */
const TOOL_ICONS: Record<string, string[]> = {
  search_kb: ['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z', 'M21 21l-4.35-4.35'],
  search_web: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M3 12h18', 'M12 3c2.5 2.6 3.8 5.7 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.7-3.8-9s1.3-6.4 3.8-9z'],
  fetch_url: ['M14 3v4a1 1 0 0 0 1 1h4', 'M5 3h9l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'M9 13h6'],
  read_doc: ['M13.6 3.2H7.4A2.4 2.4 0 0 0 5 5.6v12.8a2.4 2.4 0 0 0 2.4 2.4h9.2a2.4 2.4 0 0 0 2.4-2.4V8.6z', 'M13.6 3.2v4.2a1.2 1.2 0 0 0 1.2 1.2h4.2', 'M9 13.4h6', 'M9 17h4'],
  read_image: ['M3 5.5A1.5 1.5 0 0 1 4.5 4h15A1.5 1.5 0 0 1 21 5.5v13A1.5 1.5 0 0 1 19.5 20h-15A1.5 1.5 0 0 1 3 18.5z', 'M8.5 10.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z', 'M21 15.5 16.5 11 6 20'],
  read_current_doc: ['M13.6 3.2H7.4A2.4 2.4 0 0 0 5 5.6v12.8a2.4 2.4 0 0 0 2.4 2.4h9.2a2.4 2.4 0 0 0 2.4-2.4V8.6z', 'M13.6 3.2v4.2a1.2 1.2 0 0 0 1.2 1.2h4.2', 'M9 13.4h6', 'M9 17h4'],
  get_doc_outline: ['M8 6h13', 'M8 12h13', 'M8 18h13', 'M3.5 6h.01', 'M3.5 12h.01', 'M3.5 18h.01'],
  list_spaces: ['M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z'],
  list_docs: ['M8 6h13', 'M8 12h13', 'M8 18h13', 'M3.5 6h.01', 'M3.5 12h.01', 'M3.5 18h.01'],
  list_doc_tree: ['M8 6h13', 'M8 12h13', 'M8 18h13', 'M3.5 6h.01', 'M3.5 12h.01', 'M3.5 18h.01'],
  list_recent_docs: ['M3 12a9 9 0 1 0 3-6.7L3 8', 'M3 3v5h5', 'M12 7v5l3 3'],
  write_note: ['M12 20h9', 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z'],
  append_to_doc: ['M12 20h9', 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z'],
  edit_doc: ['M12 20h9', 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z'],
  edit_page_config: ['M4 21V8l8-5 8 5v13', 'M9 21v-6h6v6'],
  get_page_config: ['M4 21V8l8-5 8 5v13', 'M9 21v-6h6v6'],
  remember_user: ['M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z'],
  recall_user: ['M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z'],
  ask_clarify: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M9.5 9a2.5 2.5 0 0 1 4.9.8c0 1.7-2.4 2.2-2.4 3.7', 'M12 17h.01'],
  list_doc_tree_alt: [],
  delegate_agent: ['M12 3v4', 'M12 17v4', 'M3 12h4', 'M17 12h4', 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8'],
};
const toolIcon = computed(() => TOOL_ICONS[props.step.name] ?? TOOL_ICONS.search_kb);

const TOOL_LABELS: Record<string, string> = {
  list_spaces: '浏览空间',
  list_docs: '列出文档',
  read_current_doc: '读取当前文档',
  read_doc: '读取文档',
  read_image: '查看图片',
  search_kb: '检索知识库',
  search_web: '全网搜索',
  fetch_url: '抓取网页',
  get_doc_outline: '查看大纲',
  list_recent_docs: '最近阅读',
  write_note: '创建笔记',
  append_to_doc: '追加内容',
  ask_clarify: '向你确认',
  search_course_resources: '检索课程资料',
  get_my_party_progress: '查询培养进度',
  get_party_records: '查询活动审核',
  get_party_cohort_stats: '统计培养情况',
  search_competition_and_teams: '检索竞赛与组队',
  get_my_team_applications: '查询组队报名',
  search_activity_notifications: '检索活动通知',
  search_research_projects: '检索科研与项目',
  search_student_work: '检索学生工作资料',
  search_domain_kb: '检索领域文档',
};

/** 过渡旁白（模型在工具间隙的说明文字），渲染为轻量文本行 */
const isNarration = computed(() => props.step.name === '_narration');
const delegatedLabel = computed(() => {
  if (props.step.name !== 'delegate_agent') return '';
  const id = String(props.step.args?.agent ?? '');
  return DEFAULT_AGENTS.find((agent) => agent.id === id)?.label ?? '领域 Agent';
});
const label = computed(() => delegatedLabel.value || TOOL_LABELS[props.step.name] || props.step.name);

/** 结果详情默认收起：卡片只留一行「动作：参数」，点开才看结果（失败时自动展开） */
const defaultExpanded = computed(() => props.step.status === 'error');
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
  if (props.step.name === 'delegate_agent') return '正在检索…';
  return '';
});
</script>

<template>
  <!-- 旁白：轻量文字行 -->
  <p v-if="isNarration" class="tcc-narration">{{ step.summary }}</p>

  <div v-else class="tcc" :class="[`tcc--${step.status}`, { 'tcc--degraded': isDegraded }]">
    <button type="button" class="tcc__head" :aria-expanded="expanded" @click="toggle">
      <span class="tcc__icon" aria-hidden="true">
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path v-for="(d, i) in toolIcon" :key="i" :d="d" />
        </svg>
      </span>
      <span class="tcc__line">
        <span class="tcc__name">{{ label }}</span>
        <!-- 参数就写在动作后面，整行读起来是一句话：检索知识库：「权限配置」 -->
        <span v-if="step.argsSummary" class="tcc__args">：{{ step.argsSummary }}</span>
        <!-- 历史记录里反问曾被写成失败：旧数据也别再挂「失败」标签 -->
        <span v-if="step.status === 'error' && step.name !== 'ask_clarify'" class="tcc__fail">失败</span>
        <span v-else-if="isDegraded" class="tcc__degraded-label">已降级</span>
        <svg
          v-else-if="step.status === 'ok' && step.name === 'delegate_agent'"
          class="tcc__returned"
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          role="img"
          aria-label="已返回"
        >
          <title>已返回</title>
          <circle cx="12" cy="12" r="9" />
          <path d="m8 12 2.5 2.5L16 9" />
        </svg>
        <span v-if="runningHint" class="tcc__hint">· {{ runningHint }}</span>
      </span>
      <span v-if="step.status === 'running'" class="tcc__spinner" aria-hidden="true" />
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
          <!-- 反问（ask_clarify）没有「重试」可言：它等的是用户在输入框里补充说明 -->
          <p v-if="step.name === 'ask_clarify'" class="tcc__summary">
            <span class="tcc__waiting">在下方输入框补充后继续</span>
          </p>
          <p v-else-if="step.status === 'error'" class="tcc__error">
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

          <!-- read_image：模型读过的图（缩略图，点击新窗口看原图） -->
          <button
            v-if="step.imageUrl"
            type="button"
            class="tcc__thumb"
            :title="`打开原图：${step.imageUrl}`"
            @click.stop="emit('openUrl', step.imageUrl!)"
          >
            <img :src="step.imageUrl" alt="工具读取的图片" loading="lazy" />
          </button>

          <!-- 读取 / 检索 / 大纲 / 树等工具的结果详情（人类可读文本） -->
          <pre v-if="step.detail" class="tcc__detail">{{ step.detail }}</pre>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tcc__actions { display: flex; gap: 1rem; padding: 0.25rem 0.625rem 0.625rem; }
/* read_image 的缩略图：限高、圆角、悬停描边（点击看原图） */
.tcc__thumb {
  display: block;
  padding: 0;
  margin: 0.375rem 0.625rem 0.5rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 8px;
  background: var(--iwiki-muted, #eef0f3);
  overflow: hidden;
  cursor: zoom-in;
}
.tcc__thumb img {
  display: block;
  max-width: min(16rem, 100%);
  max-height: 10rem;
  object-fit: contain;
}
.tcc__thumb:hover { border-color: var(--iwiki-primary, #3370ff); }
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
/* 工具卡片走「写作流里的一行」：无底色无边框，悬停才浮出一层浅底表示可点开 */
.tcc {
  border-radius: 6px;
  background: transparent;
  margin-bottom: 0.0625rem;
  min-width: 0;
  color: var(--iwiki-fg);
  transition: background 0.15s ease;
}
.tcc:hover {
  background: color-mix(in srgb, var(--iwiki-muted, #f1f2f4) 70%, transparent);
}
.tcc--error {
  color: #c62828;
}
.tcc--degraded {
  color: var(--iwiki-text-secondary, #64748b);
}
.tcc__returned {
  flex: none;
  width: 13px;
  height: 13px;
  color: #24936e;
}
.tcc__degraded-label {
  flex: none;
  color: var(--iwiki-text-secondary, #64748b);
  font-size: 0.6875rem;
}
.tcc__fail {
  flex: none;
  color: #c62828;
  font-size: 0.75rem;
}
.tcc__head {
  display: flex;
  align-items: center;
  gap: 0.375rem;
  width: 100%;
  padding: 0.1875rem 0.375rem;
  background: none;
  border: none;
  cursor: pointer;
  text-align: left;
  font: inherit;
  color: inherit;
  min-width: 0;
}
/* 一行式：图标 + 「动作：参数」，参数用正文色，读起来是一句话 */
.tcc__line {
  display: flex;
  align-items: baseline;
  gap: 0.25rem;
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
}
.tcc__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  flex: none;
  color: var(--iwiki-muted-fg, #94a3b8);
}
.tcc--running .tcc__icon {
  color: var(--iwiki-primary, #4f6ef7);
}
.tcc--error .tcc__icon {
  color: #c62828;
}
.tcc__spinner {
  flex: none;
  width: 10px;
  height: 10px;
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
  flex: none;
  font-size: 0.8125rem;
  font-weight: 500;
  color: var(--iwiki-text-secondary, var(--iwiki-text-2, #6b7280));
}
.tcc__args {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.8125rem;
  color: var(--iwiki-fg);
}
.tcc__hint {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg, #94a3b8);
}
.tcc__ms {
  flex: none;
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg, #94a3b8);
  font-variant-numeric: tabular-nums;
}
.tcc__ms + .tcc__chevron {
  margin-left: 0.125rem;
}
.tcc__chevron {
  flex: none;
  color: var(--iwiki-muted-fg, #94a3b8);
  transition: transform 0.15s ease;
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
  /* 与「动作：参数」那行左对齐，展开的内容缩进在图标右侧 */
  padding: 0.125rem 0.5rem 0.5rem 1.375rem;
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
.tcc__waiting {
  display: inline-block;
  padding: 0.1rem 0.4rem;
  border-radius: 999px;
  background: color-mix(in srgb, var(--iwiki-primary, #4f6ef7) 10%, transparent);
  color: var(--iwiki-muted-fg);
  font-size: 0.7rem;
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
