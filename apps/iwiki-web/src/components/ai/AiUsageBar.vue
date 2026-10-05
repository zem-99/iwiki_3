<script setup lang="ts">
/**
 * AI 对话状态栏（浮窗 / 整页共用）：
 *   ⟳ N 轮 M 步 · X tok/s   ▤ 17.4M tok · 缓存命中 74%   ◔ 72%
 * 三个条目各自点开一个明细弹层（会话统计 / Token 用量 / 上下文构成）。
 *
 * 数据来源：每条助手消息 agentRun.usage / agentRun.context —— 服务端每轮模型调用后
 * 下发一次累计快照，这里对「当前会话所有消息」求和；没有数据（如纯文本旧协议会话）
 * 时整条状态栏不渲染。
 */
import { computed, onMounted, onUnmounted, ref } from 'vue';
import type { RagMessage } from '@/services/ai-rag';
import type { AgentContextUsage } from '@/services/ai-agent-client';

const props = defineProps<{ messages: RagMessage[] }>();

type Popover = 'stats' | 'tokens' | 'context';
const open = ref<Popover | null>(null);
const rootRef = ref<HTMLElement | null>(null);

function toggle(which: Popover) {
  open.value = open.value === which ? null : which;
}

/** 点状态栏之外（含面板内其它区域）或 Esc 都关掉明细弹层 */
function onDocumentPointerDown(e: PointerEvent) {
  if (!open.value) return;
  const target = e.target;
  if (rootRef.value && target instanceof Node && rootRef.value.contains(target)) return;
  open.value = null;
}
function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && open.value) open.value = null;
}
onMounted(() => {
  // pointerdown：与面板一致，避免被拖动把手的 preventDefault 吞掉 compat mousedown
  document.addEventListener('pointerdown', onDocumentPointerDown, true);
  document.addEventListener('keydown', onKeydown);
});
onUnmounted(() => {
  document.removeEventListener('pointerdown', onDocumentPointerDown, true);
  document.removeEventListener('keydown', onKeydown);
});

/** 会话级汇总：所有消息的 run 快照求和 */
const totals = computed(() => {
  const sum = {
    turns: 0,
    steps: 0,
    calls: 0,
    prompt: 0,
    completion: 0,
    total: 0,
    cached: 0,
    miss: 0,
    modelMs: 0,
    toolMs: 0,
    ttftMsSum: 0,
    ttftCount: 0,
    estimated: false,
  };
  let hasAny = false;
  let live = false;
  for (const message of props.messages) {
    const run = message.agentRun;
    if (run?.status === 'running' || message.streaming) live = true;
    const usage = run?.usage;
    if (!usage) continue;
    hasAny = true;
    // 轮/步取最近一条（会话统计的语义是「最近这段跑了多少」）
    sum.turns = usage.turns;
    sum.steps = usage.steps;
    sum.calls += usage.calls;
    sum.prompt += usage.promptTokens;
    sum.completion += usage.completionTokens;
    sum.total += usage.totalTokens;
    sum.cached += usage.cachedTokens;
    sum.miss += usage.cacheMissTokens;
    sum.modelMs += usage.modelMs;
    sum.toolMs += usage.toolMs;
    sum.ttftMsSum += usage.ttftMsSum;
    sum.ttftCount += usage.ttftCount;
    if (usage.estimated) sum.estimated = true;
  }
  return { ...sum, hasAny, live };
});

/** 最近一次模型调用的上下文占用（取最新的一条快照） */
const context = computed<AgentContextUsage | null>(() => {
  for (let i = props.messages.length - 1; i >= 0; i -= 1) {
    const ctx = props.messages[i]?.agentRun?.context;
    if (ctx) return ctx;
  }
  return null;
});

/**
 * 输出速度：输出 token / 生成耗时（模型总用时去掉各次首 token 等待）。
 * 采样太短（<0.5 秒）时除法会给出几千上万 tok/s 的假数字，宁可不显示。
 */
const tps = computed(() => {
  const t = totals.value;
  const genMs = t.modelMs - t.ttftMsSum;
  if (!t.completion || genMs < 500) return null;
  return t.completion / (genMs / 1000);
});
const avgTtftMs = computed(() =>
  totals.value.ttftCount ? totals.value.ttftMsSum / totals.value.ttftCount : null
);
const cacheHitRate = computed(() => {
  const t = totals.value;
  if (!t.prompt) return null;
  return (t.cached / t.prompt) * 100;
});
const contextRate = computed(() => {
  const c = context.value;
  if (!c || !c.windowTokens) return null;
  return Math.min(100, (c.promptTokens / c.windowTokens) * 100);
});

function fmtTokens(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}K`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(Math.round(n));
}
function fmtFull(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—';
  return Math.round(n).toLocaleString('en-US');
}
function fmtDuration(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms <= 0) return '—';
  const totalSec = ms / 1000;
  if (totalSec < 60) return `${totalSec.toFixed(1)} 秒`;
  const minutes = Math.floor(totalSec / 60);
  const seconds = Math.round(totalSec - minutes * 60);
  if (minutes < 60) return `${minutes} 分 ${seconds} 秒`;
  const hours = Math.floor(minutes / 60);
  return `${hours} 时 ${minutes - hours * 60} 分`;
}
function fmtSpeed(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value) || value <= 0) return '—';
  return value >= 100 ? value.toFixed(0) : value.toFixed(1);
}

/** 上下文构成条的三段宽度（按 token 占比，至少留 1% 可见） */
const contextSegments = computed(() => {
  const c = context.value;
  if (!c) return [];
  const entries = [
    { key: 'system', label: '系统提示词', value: c.system, cls: 'sys' },
    { key: 'tools', label: '工具定义', value: c.tools, cls: 'tools' },
    { key: 'dialogue', label: '对话消息', value: c.dialogue, cls: 'dialogue' },
  ];
  const total = Math.max(1, entries.reduce((n, e) => n + e.value, 0));
  return entries.map((e) => ({ ...e, pct: Math.max(e.value > 0 ? 1 : 0, (e.value / total) * 100) }));
});
</script>

<template>
  <div v-if="totals.hasAny" ref="rootRef" class="ai-usage" :class="{ 'ai-usage--live': totals.live }">
    <!-- ① 轮 / 步 · 输出速度 → 会话统计 -->
    <button
      type="button"
      class="ai-usage__item"
      :class="{ 'ai-usage__item--on': open === 'stats' }"
      title="会话统计：模型用时 / 工具用时 / 首 token 平均 / 输出速度"
      @click="toggle('stats')"
    >
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true">
        <circle cx="12" cy="12" r="8.25" />
        <path d="M12 7.5V12l3 1.8" />
      </svg>
      <span>{{ totals.turns }} 轮 {{ totals.steps }} 步</span>
      <span v-if="tps !== null" class="ai-usage__muted">· {{ fmtSpeed(tps) }} tok/s</span>
      <div v-if="open === 'stats'" class="ai-usage__pop" @click.stop>
        <p class="ai-usage__pop-title">会话统计</p>
        <div class="ai-usage__row"><span>模型用时</span><b>{{ fmtDuration(totals.modelMs) }}</b></div>
        <div class="ai-usage__row"><span>工具调用用时</span><b>{{ fmtDuration(totals.toolMs) }}</b></div>
        <div class="ai-usage__row"><span>首 token 平均（TTFT）</span><b>{{ avgTtftMs === null ? '—' : fmtDuration(avgTtftMs) }}</b></div>
        <div class="ai-usage__row"><span>输出速度（TPS）</span><b>{{ tps === null ? '—' : `${fmtSpeed(tps)} tok/s` }}</b></div>
      </div>
    </button>

    <!-- ② 总 token · 缓存命中 → Token 用量 -->
    <button
      type="button"
      class="ai-usage__item"
      :class="{ 'ai-usage__item--on': open === 'tokens' }"
      title="Token 用量：缓存命中 / 未缓存输入 / 缓存读取 / 输出"
      @click="toggle('tokens')"
    >
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
        <ellipse cx="12" cy="5.6" rx="7" ry="2.6" />
        <path d="M5 5.6v12.8c0 1.44 3.13 2.6 7 2.6s7-1.16 7-2.6V5.6" />
        <path d="M5 12c0 1.44 3.13 2.6 7 2.6s7-1.16 7-2.6" />
      </svg>
      <span>{{ totals.estimated ? '≈' : '' }}{{ fmtTokens(totals.total) }} tok</span>
      <span v-if="cacheHitRate !== null" class="ai-usage__muted">· 缓存命中 {{ cacheHitRate.toFixed(0) }}%</span>
      <div v-if="open === 'tokens'" class="ai-usage__pop" @click.stop>
        <p class="ai-usage__pop-title">Token 用量</p>
        <div class="ai-usage__row"><span>合计</span><b>{{ fmtFull(totals.total) }} tok</b></div>
        <div class="ai-usage__row"><span>缓存命中</span><b>{{ cacheHitRate === null ? '—' : `${cacheHitRate.toFixed(0)}%` }}</b></div>
        <div class="ai-usage__row"><span>未缓存输入</span><b>{{ fmtFull(totals.miss) }} tok</b></div>
        <div class="ai-usage__row"><span>缓存读取</span><b>{{ fmtFull(totals.cached) }} tok</b></div>
        <div class="ai-usage__row"><span>输出</span><b>{{ fmtFull(totals.completion) }} tok</b></div>
      </div>
    </button>

    <!-- ③ 上下文占用 → 构成明细 -->
    <button
      type="button"
      class="ai-usage__item ai-usage__item--context"
      :class="{ 'ai-usage__item--on': open === 'context' }"
      title="上下文占用：系统提示词 / 工具定义 / 对话消息"
      @click="toggle('context')"
    >
      <svg class="ai-usage__ring" width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-opacity="0.18" stroke-width="3.2" />
        <circle
          cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"
          :stroke-dasharray="`${(contextRate ?? 0) * 0.5655} 999`"
          transform="rotate(-90 12 12)"
        />
      </svg>
      <span>{{ contextRate === null ? '—' : `${contextRate.toFixed(0)}%` }}</span>
      <div v-if="open === 'context'" class="ai-usage__pop ai-usage__pop--context" @click.stop>
        <p class="ai-usage__pop-title">
          上下文已用 {{ contextRate === null ? '—' : `${contextRate.toFixed(0)}%` }}
          <span class="ai-usage__pop-side">{{ context ? `≈${fmtTokens(context.promptTokens)} / ${fmtTokens(context.windowTokens)}` : '' }}</span>
        </p>
        <div v-if="context" class="ai-usage__bar" aria-hidden="true">
          <span
            v-for="seg in contextSegments"
            :key="seg.key"
            class="ai-usage__bar-seg"
            :class="`ai-usage__bar-seg--${seg.cls}`"
            :style="{ width: `${seg.pct}%` }"
          />
        </div>
        <div v-for="seg in contextSegments" :key="seg.key" class="ai-usage__row">
          <span class="ai-usage__legend"><i :class="`ai-usage__dot-${seg.cls}`" />{{ seg.label }}</span>
          <b>≈{{ fmtTokens(seg.value) }} tok</b>
        </div>
        <p v-if="context?.estimated" class="ai-usage__note">上游未返回精确用量，以上为字符估算值。</p>
      </div>
    </button>
  </div>
</template>

<style scoped>
/*
 * 状态栏是输入区下方的细分隔行：默认低对比不抢戏，悬停/展开才提亮。
 * 浮窗窄屏时允许横向滚动，不换行、不挤压输入框。
 */
/*
 * 注意：这里不能用 overflow:auto 做横向滚动——CSS 会把另一轴也变成 auto，
 * 明细弹层（向上展开）会被整条状态栏裁掉，看起来像「点了没反应」。
 * 窄面板上让条目换行即可。
 */
.ai-usage {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.25rem;
  margin-top: 0.375rem;
  color: var(--iwiki-muted-fg, #94a3b8);
  font-size: 0.6875rem;
  line-height: 1.2;
}
.ai-usage__item {
  position: relative;
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.1875rem 0.4375rem;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: inherit;
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}
.ai-usage__item:hover,
.ai-usage__item--on {
  background: var(--iwiki-muted, #eef0f3);
  color: var(--iwiki-fg, #1f2937);
}
.ai-usage--live .ai-usage__item:first-child { color: var(--iwiki-primary, #3370ff); }
.ai-usage__muted { color: var(--iwiki-muted-fg, #94a3b8); }
.ai-usage__item:hover .ai-usage__muted,
.ai-usage__item--on .ai-usage__muted { color: inherit; opacity: 0.75; }
.ai-usage__ring { color: var(--iwiki-primary, #3370ff); }

/* 明细弹层：向上展开（状态栏贴着输入框底部，向下会顶出面板） */
.ai-usage__pop {
  position: absolute;
  bottom: calc(100% + 0.375rem);
  left: 0;
  z-index: 30;
  min-width: 13rem;
  padding: 0.5rem 0.625rem;
  border: 1px solid var(--iwiki-border-subtle, #e6e8ee);
  border-radius: var(--iwiki-radius, 10px);
  background: var(--iwiki-card, #fff);
  box-shadow: var(--iwiki-shadow-md, 0 8px 24px -8px rgb(15 23 42 / 18%));
  color: var(--iwiki-fg, #1f2937);
  text-align: left;
  cursor: default;
}
.ai-usage__item--context .ai-usage__pop { left: auto; right: 0; }
.ai-usage__pop--context { min-width: 15rem; }
.ai-usage__pop-title {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin: 0 0 0.375rem;
  color: var(--iwiki-fg, #1f2937);
  font-size: 0.75rem;
  font-weight: 600;
}
.ai-usage__pop-side { margin-left: auto; color: var(--iwiki-muted-fg, #94a3b8); font-weight: 400; }
.ai-usage__row {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.1875rem 0;
  color: var(--iwiki-muted-fg, #64748b);
  font-size: 0.6875rem;
}
.ai-usage__row b { margin-left: auto; color: var(--iwiki-fg, #1f2937); font-weight: 600; }
.ai-usage__legend { display: inline-flex; align-items: center; gap: 0.375rem; }
.ai-usage__legend i { width: 0.5rem; height: 0.5rem; border-radius: 2px; background: currentColor; }
.ai-usage__dot-sys { color: #94a3b8; }
.ai-usage__dot-tools { color: #a78bfa; }
.ai-usage__dot-dialogue { color: #3370ff; }
.ai-usage__bar {
  display: flex;
  height: 0.375rem;
  margin: 0.25rem 0 0.5rem;
  border-radius: 999px;
  overflow: hidden;
  background: var(--iwiki-muted, #eef0f3);
}
.ai-usage__bar-seg--sys { background: #94a3b8; }
.ai-usage__bar-seg--tools { background: #a78bfa; }
.ai-usage__bar-seg--dialogue { background: #3370ff; }
.ai-usage__note { margin: 0.375rem 0 0; color: var(--iwiki-muted-fg, #94a3b8); font-size: 0.625rem; }
</style>
