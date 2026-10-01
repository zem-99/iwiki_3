<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, type CodeWikiItem, type CodeWikiProgressStep } from '@/services/api';
import { useWikiStore } from '@/stores/wiki';
import { computeCodeWikiDisplayProgress } from '@/utils/code-wiki-progress';

const STATUS_LABEL: Record<string, string> = {
  pending: '排队中',
  cloning: '获取源码中',
  analyzing: '分析中',
  writing: '撰写中',
  indexing: '索引中',
  updating: '更新中',
  ready: '已完成',
  failed: '失败',
};

type StepStatus = CodeWikiProgressStep['status'];

type FlowNode = {
  id: string;
  label: string;
  status: StepStatus;
  detail?: string;
  kids?: FlowNode[];
};

type FlowPhase = {
  id: string;
  title: string;
  subtitle: string;
  kind: 'linear' | 'fork';
  nodes: FlowNode[];
};

const route = useRoute();
const router = useRouter();
const wikiStore = useWikiStore();
const wiki = ref<CodeWikiItem | null>(null);
const spaceId = ref('');
const error = ref('');
const retrying = ref(false);
const opening = ref(false);
const cancelling = ref(false);
let timer: ReturnType<typeof setInterval> | null = null;

const id = computed(() => route.params.id as string);
const done = computed(() => wiki.value?.status === 'ready' || wiki.value?.status === 'failed');
const statusLabel = computed(() =>
  wiki.value ? STATUS_LABEL[wiki.value.status] || wiki.value.status : ''
);
const queue = computed(() => wiki.value?.queue ?? null);
const canCancelQueue = computed(() => Boolean(queue.value?.canCancel));
const queueHint = computed(() => {
  const q = queue.value;
  if (!q) return '';
  if (q.jobStatus === 'queued' && q.position != null) {
    if (q.position === 1) return '排队中：当前第 1 位，即将开始';
    return `排队中：当前第 ${q.position} 位（前面还有 ${q.ahead} 个任务）`;
  }
  if (q.jobStatus === 'running') return '已开始生成，无法再取消排队';
  return '';
});
const steps = computed<CodeWikiProgressStep[]>(() => wiki.value?.progressDetail?.steps || []);
const projectType = computed(() => wiki.value?.progressDetail?.projectType || null);
const hasApi = computed(() => wiki.value?.progressDetail?.hasApi);
const modelId = computed(
  () => wiki.value?.progressDetail?.modelId || wiki.value?.modelId || null
);

const stepMap = computed(() => {
  const map = new Map<string, CodeWikiProgressStep>();
  for (const s of steps.value) map.set(s.id, s);
  return map;
});

function pick(stepId: string): FlowNode {
  const s = stepMap.value.get(stepId);
  return {
    id: stepId,
    label: s?.label || stepId,
    status: s?.status || 'pending',
    detail: s?.detail,
  };
}

const phases = computed<FlowPhase[]>(() => {
  const writeKids = steps.value
    .filter((s) => s.id.startsWith('write:'))
    .map((s) => ({
      id: s.id,
      label: s.label,
      status: s.status,
      detail: s.detail,
    }));

  return [
    {
      id: 'prep',
      title: '准备',
      subtitle: '下载源码 · 扫描 · 文档初探 · 定型',
      kind: 'linear',
      nodes: [pick('clone'), pick('scan'), pick('survey'), pick('classify')],
    },
    {
      id: 'explore',
      title: '深度探索',
      subtitle: '功能 · 架构 · 实现 · API',
      kind: 'fork',
      nodes: [
        pick('features'),
        { ...pick('architecture'), kids: [pick('impl')] },
        pick('api'),
      ],
    },
    {
      id: 'review',
      title: '评审',
      subtitle: 'Reviewer 覆盖度 · 缺口补探',
      kind: 'linear',
      nodes: [pick('review')],
    },
    {
      id: 'ship',
      title: '产出',
      subtitle: '规划 · 撰写 · 成文评审 · 发布',
      kind: 'linear',
      nodes: [
        pick('plan'),
        { ...pick('write'), kids: writeKids.length ? writeKids : undefined },
        pick('doc_review'),
        pick('publish'),
      ],
    },
  ];
});

const displayProgress = computed(() =>
  computeCodeWikiDisplayProgress({
    status: wiki.value?.status,
    storedProgress: wiki.value?.progress,
    progressDetail: wiki.value?.progressDetail,
  })
);

const activeStep = computed(() => steps.value.find((s) => s.status === 'running') || null);

function phaseTone(phase: FlowPhase) {
  if (phase.nodes.some((n) => n.status === 'failed' || n.kids?.some((k) => k.status === 'failed'))) {
    return 'cw-phase--failed';
  }
  if (phase.nodes.some((n) => n.status === 'running' || n.kids?.some((k) => k.status === 'running'))) {
    return 'cw-phase--active';
  }
  if (phase.nodes.every((n) => n.status === 'done' || n.status === 'skipped')) {
    return 'cw-phase--done';
  }
  return 'cw-phase--idle';
}

async function load() {
  try {
    const res = await api.getCodeWiki(id.value);
    wiki.value = res.wiki;
    spaceId.value = res.spaceId;
    error.value = '';
    if (done.value && timer) {
      clearInterval(timer);
      timer = null;
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败';
  }
}

async function openWiki() {
  if (!wiki.value?.rootPageId) return;
  opening.value = true;
  try {
    // 生成刚完成时本地 bootstrap 缓存还没有新页面，先刷新再跳转
    try {
      await wikiStore.bootstrap();
    } catch {
      await wikiStore.ensurePage(wiki.value.rootPageId);
    }
    await router.push({
      name: 'page',
      params: {
        spaceId: wiki.value.wikiSpaceId || wiki.value.spaceId || spaceId.value,
        pageId: wiki.value.rootPageId,
      },
    });
  } finally {
    opening.value = false;
  }
}

async function retry() {
  retrying.value = true;
  error.value = '';
  try {
    const res = await api.retryCodeWiki(id.value, wiki.value?.modelId || undefined);
    wiki.value = res.wiki;
    if (!timer) timer = setInterval(load, 2000);
  } catch (e) {
    error.value = e instanceof Error ? e.message : '重试失败';
  } finally {
    retrying.value = false;
  }
}

async function cancelQueue() {
  if (!canCancelQueue.value) return;
  if (!confirm('确定取消排队吗？尚未开始的生成将被取消。')) return;
  cancelling.value = true;
  error.value = '';
  try {
    const res = await api.cancelCodeWikiQueue(id.value);
    if (res.kind === 'deleted') {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      await router.push({ name: 'profile' });
      return;
    }
    wiki.value = res.wiki || null;
    if (done.value && timer) {
      clearInterval(timer);
      timer = null;
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '取消失败';
    await load();
  } finally {
    cancelling.value = false;
  }
}

onMounted(async () => {
  await load();
  if (!done.value) timer = setInterval(load, 2000);
});

onBeforeUnmount(() => {
  if (timer) clearInterval(timer);
});
</script>

<template>
  <div class="cw-page iwiki-animate-in">
    <div class="cw-page__inner">
      <header class="cw-head">
        <button type="button" class="cw-head__back" @click="router.push({ name: 'profile' })">
          ← 个人主页
        </button>
        <div>
          <h1 class="cw-head__title">CodeWiki 生成流水线</h1>
          <p class="cw-head__hint">任务在后端异步执行；关闭本页不影响生成</p>
        </div>
      </header>

      <p v-if="error" class="cw-error">{{ error }}</p>

      <section v-if="wiki" class="cw-panel">
        <div class="cw-panel__top">
          <div class="cw-repo">
            <div class="cw-repo__name">{{ wiki.repoName || '仓库' }}</div>
            <div class="cw-repo__url">{{ wiki.repoUrl }}</div>
            <div class="cw-repo__tags">
              <span v-if="projectType" class="cw-tag">{{ projectType }}</span>
              <span v-if="modelId" class="cw-tag cw-tag--muted">{{ modelId }}</span>
              <span v-if="hasApi === true" class="cw-tag cw-tag--muted">含 HTTP API</span>
              <span v-else-if="hasApi === false" class="cw-tag cw-tag--muted">无 HTTP API</span>
            </div>
          </div>
          <span class="cw-badge" :data-status="wiki.status">{{ statusLabel }}</span>
        </div>

        <div class="cw-meter">
          <div class="cw-meter__row">
            <span class="cw-meter__label">
              <template v-if="queueHint">{{ queueHint }}</template>
              <template v-else-if="activeStep">正在：{{ activeStep.label }}</template>
              <template v-else>{{ wiki.stageMessage || '处理中…' }}</template>
            </span>
            <span class="cw-meter__pct">{{ displayProgress }}%</span>
          </div>
          <div class="cw-meter__track">
            <div
              class="cw-meter__fill"
              :class="{ 'cw-meter__fill--pulse': !done && wiki.status !== 'failed' }"
              :style="{ width: `${displayProgress}%` }"
            />
          </div>
          <p v-if="!queueHint && activeStep?.detail" class="cw-meter__detail">{{ activeStep.detail }}</p>
          <p v-else-if="queueHint && canCancelQueue" class="cw-meter__detail">
            尚未轮到执行时可取消；开始生成后不可取消排队。
          </p>
        </div>

        <div v-if="steps.length" class="cw-pipeline" aria-label="生成流程图">
          <div
            v-for="(phase, pi) in phases"
            :key="phase.id"
            class="cw-phase"
            :class="[phaseTone(phase), { 'cw-phase--last': pi === phases.length - 1 }]"
          >
            <div class="cw-phase__rail" aria-hidden="true">
              <span class="cw-phase__pipe cw-phase__pipe--top" :class="{ 'is-hidden': pi === 0 }" />
              <span class="cw-phase__beacon" />
              <span class="cw-phase__pipe cw-phase__pipe--bot" :class="{ 'is-hidden': pi === phases.length - 1 }" />
            </div>

            <div class="cw-phase__body">
              <header class="cw-phase__head">
                <div class="cw-phase__titles">
                  <span class="cw-phase__index">0{{ pi + 1 }}</span>
                  <h2 class="cw-phase__title">{{ phase.title }}</h2>
                </div>
                <p class="cw-phase__sub">{{ phase.subtitle }}</p>
              </header>

              <ul class="cw-steps" :class="{ 'cw-steps--fork': phase.kind === 'fork' }">
                <li
                  v-for="node in phase.nodes"
                  :key="node.id"
                  class="cw-step"
                  :data-status="node.status"
                >
                  <div class="cw-step__main">
                    <span class="cw-mark" :data-status="node.status" aria-hidden="true">
                      <span v-if="node.status === 'running'" class="cw-spin" />
                      <svg
                        v-else-if="node.status === 'done'"
                        class="cw-ico"
                        viewBox="0 0 16 16"
                      >
                        <path
                          d="M3.5 8.2 6.6 11.2 12.5 4.8"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="2"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                        />
                      </svg>
                      <span v-else-if="node.status === 'failed'" class="cw-glyph">×</span>
                      <span v-else-if="node.status === 'skipped'" class="cw-glyph">–</span>
                      <span v-else class="cw-glyph cw-glyph--dot" />
                    </span>
                    <div class="cw-step__text">
                      <div class="cw-step__label">{{ node.label }}</div>
                      <div v-if="node.detail" class="cw-step__detail">{{ node.detail }}</div>
                    </div>
                  </div>

                  <ul v-if="node.kids?.length" class="cw-kids">
                    <li
                      v-for="(kid, ki) in node.kids"
                      :key="kid.id"
                      class="cw-kid"
                      :data-status="kid.status"
                      :class="{ 'cw-kid--last': ki === node.kids!.length - 1 }"
                    >
                      <span class="cw-kid__tree" aria-hidden="true" />
                      <span class="cw-mark cw-mark--sm" :data-status="kid.status">
                        <span v-if="kid.status === 'running'" class="cw-spin cw-spin--sm" />
                        <svg
                          v-else-if="kid.status === 'done'"
                          class="cw-ico"
                          viewBox="0 0 16 16"
                        >
                          <path
                            d="M3.5 8.2 6.6 11.2 12.5 4.8"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="2.2"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                          />
                        </svg>
                        <span v-else-if="kid.status === 'failed'" class="cw-glyph">×</span>
                        <span v-else class="cw-glyph cw-glyph--dot" />
                      </span>
                      <div class="cw-kid__text">
                        <div class="cw-kid__label">{{ kid.label }}</div>
                        <div v-if="kid.detail" class="cw-kid__detail">{{ kid.detail }}</div>
                      </div>
                    </li>
                  </ul>
                </li>
              </ul>
            </div>
          </div>
        </div>

        <p v-if="wiki.errorMessage" class="cw-fail">{{ wiki.errorMessage }}</p>

        <div class="cw-actions">
          <SlButton
            v-if="wiki.status === 'ready' && wiki.rootPageId"
            :loading="opening"
            @click="openWiki"
          >
            打开 Wiki
          </SlButton>
          <SlButton v-if="wiki.status === 'failed'" :loading="retrying" @click="retry">
            重试生成
          </SlButton>
          <SlButton
            v-if="canCancelQueue"
            variant="secondary"
            :loading="cancelling"
            @click="cancelQueue"
          >
            取消排队
          </SlButton>
          <SlButton variant="secondary" @click="router.push({ name: 'profile' })">
            返回个人主页
          </SlButton>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.cw-page {
  --cw-rail: 2.25rem;
  --cw-line: var(--iwiki-border);
  --cw-line-on: var(--iwiki-primary-border);
  --cw-ink: var(--iwiki-fg);
  --cw-muted: var(--iwiki-fg-secondary);
  min-height: calc(100vh - var(--iwiki-header-h, 3.25rem));
  padding: 1.25rem 1rem 2.75rem;
  background:
    radial-gradient(ellipse 70% 45% at 0% 0%, rgba(59, 130, 246, 0.07), transparent 55%),
    radial-gradient(ellipse 50% 35% at 100% 5%, rgba(16, 185, 129, 0.05), transparent 50%),
    var(--iwiki-bg);
}
.cw-page__inner {
  max-width: 46rem;
  margin: 0 auto;
}

.cw-head {
  display: flex;
  align-items: flex-start;
  gap: 0.85rem;
  margin-bottom: 1rem;
}
.cw-head__back {
  border: 0;
  background: transparent;
  color: var(--cw-muted);
  cursor: pointer;
  font-size: 0.875rem;
  padding: 0.35rem 0;
  flex-shrink: 0;
}
.cw-head__back:hover {
  color: var(--iwiki-primary);
}
.cw-head__title {
  margin: 0;
  font-size: 1.25rem;
  font-weight: 700;
  letter-spacing: -0.02em;
}
.cw-head__hint {
  margin: 0.25rem 0 0;
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
}
.cw-error {
  color: var(--iwiki-danger);
  font-size: 0.875rem;
}

.cw-panel {
  background: var(--iwiki-card);
  border: 1px solid var(--iwiki-border);
  border-radius: 1.05rem;
  box-shadow: var(--iwiki-shadow-md);
  padding: 1.35rem 1.4rem 1.55rem;
}

.cw-panel__top {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  margin-bottom: 1.15rem;
}
.cw-repo__name {
  font-weight: 700;
  font-size: 1.05rem;
  letter-spacing: -0.01em;
}
.cw-repo__url {
  margin-top: 0.25rem;
  font-size: 0.75rem;
  color: var(--cw-muted);
  word-break: break-all;
  font-family: var(--iwiki-mono, ui-monospace, monospace);
}
.cw-repo__tags {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
  margin-top: 0.55rem;
}
.cw-tag {
  font-size: 0.6875rem;
  padding: 0.15rem 0.5rem;
  border-radius: 999px;
  background: var(--iwiki-primary-soft);
  color: var(--iwiki-primary-hover);
  font-weight: 500;
}
.cw-tag--muted {
  background: var(--iwiki-muted);
  color: var(--cw-muted);
}
.cw-badge {
  align-self: flex-start;
  padding: 0.3rem 0.7rem;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 600;
  background: var(--iwiki-primary-soft);
  color: var(--iwiki-primary-hover);
  white-space: nowrap;
}
.cw-badge[data-status='ready'] {
  background: var(--iwiki-primary-soft);
  color: var(--iwiki-success);
}
.cw-badge[data-status='failed'] {
  background: var(--iwiki-muted);
  color: var(--iwiki-danger);
}

.cw-meter {
  margin-bottom: 1.5rem;
  padding: 0.9rem 1rem;
  border-radius: 0.8rem;
  background: linear-gradient(180deg, var(--iwiki-muted), var(--iwiki-muted));
  border: 1px solid var(--iwiki-border-subtle);
}
.cw-meter__row {
  display: flex;
  justify-content: space-between;
  gap: 0.75rem;
  align-items: baseline;
  margin-bottom: 0.5rem;
}
.cw-meter__label {
  font-size: 0.8125rem;
  color: var(--cw-muted);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cw-meter__pct {
  font-size: 1.2rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.03em;
}
.cw-meter__track {
  height: 0.5rem;
  border-radius: 999px;
  background: var(--iwiki-border);
  overflow: hidden;
}
.cw-meter__fill {
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, var(--iwiki-primary), var(--iwiki-primary) 55%, var(--iwiki-primary-hover));
  transition: width 0.7s var(--iwiki-ease, cubic-bezier(0.4, 0, 0.2, 1));
  position: relative;
}
.cw-meter__fill--pulse::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.45), transparent);
  animation: cw-shimmer 1.6s ease-in-out infinite;
}
.cw-meter__detail {
  margin: 0.55rem 0 0;
  font-size: 0.75rem;
  color: var(--cw-muted);
  line-height: 1.45;
}
@keyframes cw-shimmer {
  from { transform: translateX(-100%); }
  to { transform: translateX(100%); }
}

/* —— 三段式流水线 —— */
.cw-pipeline {
  display: flex;
  flex-direction: column;
  gap: 0;
}

.cw-phase {
  display: grid;
  grid-template-columns: var(--cw-rail) minmax(0, 1fr);
  column-gap: 0.85rem;
  position: relative;
}

.cw-phase__rail {
  display: flex;
  flex-direction: column;
  align-items: center;
  min-height: 100%;
}
.cw-phase__pipe {
  width: 2px;
  flex: 1;
  min-height: 0.75rem;
  background: var(--cw-line);
}
.cw-phase__pipe.is-hidden {
  visibility: hidden;
}
.cw-phase--done .cw-phase__pipe,
.cw-phase--active .cw-phase__pipe--top {
  background: var(--cw-line-on);
}
.cw-phase--active .cw-phase__pipe--bot {
  background: linear-gradient(180deg, var(--cw-line-on), var(--cw-line));
}

.cw-phase__beacon {
  width: 0.7rem;
  height: 0.7rem;
  border-radius: 50%;
  background: #fff;
  border: 2px solid var(--iwiki-border-strong);
  flex-shrink: 0;
  z-index: 1;
  box-shadow: 0 0 0 4px #fff;
}
.cw-phase--active .cw-phase__beacon {
  border-color: var(--iwiki-primary);
  background: var(--iwiki-primary);
  box-shadow: 0 0 0 4px #fff, 0 0 0 7px var(--iwiki-ring);
  animation: cw-beacon 1.8s ease-in-out infinite;
}
.cw-phase--done .cw-phase__beacon {
  border-color: var(--iwiki-success);
  background: var(--iwiki-success);
}
.cw-phase--failed .cw-phase__beacon {
  border-color: #ef4444;
  background: #ef4444;
}
@keyframes cw-beacon {
  0%, 100% { box-shadow: 0 0 0 4px #fff, 0 0 0 7px rgba(59, 130, 246, 0.16); }
  50% { box-shadow: 0 0 0 4px #fff, 0 0 0 10px rgba(59, 130, 246, 0.08); }
}

.cw-phase__body {
  min-width: 0;
  padding-bottom: 1.35rem;
}
.cw-phase--last .cw-phase__body {
  padding-bottom: 0.25rem;
}

.cw-phase__head {
  margin-bottom: 0.7rem;
  padding-top: 0.05rem;
}
.cw-phase__titles {
  display: flex;
  align-items: baseline;
  gap: 0.55rem;
}
.cw-phase__index {
  font-size: 0.6875rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: var(--iwiki-muted-fg);
  font-variant-numeric: tabular-nums;
}
.cw-phase--active .cw-phase__index {
  color: var(--iwiki-primary-hover);
}
.cw-phase--done .cw-phase__index {
  color: #059669;
}
.cw-phase__title {
  margin: 0;
  font-size: 0.9375rem;
  font-weight: 700;
  letter-spacing: -0.015em;
  color: var(--cw-ink);
}
.cw-phase__sub {
  margin: 0.2rem 0 0;
  font-size: 0.72rem;
  color: var(--iwiki-muted-fg);
}

.cw-steps {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
}
.cw-steps--fork {
  padding: 0.75rem;
  border-radius: 0.85rem;
  background: linear-gradient(165deg, #f8fbff 0%, #f4f7fb 100%);
  border: 1px solid #e4ebf4;
  gap: 0.65rem;
}

.cw-step {
  min-width: 0;
}
.cw-step__main {
  display: flex;
  align-items: flex-start;
  gap: 0.65rem;
  padding: 0.7rem 0.8rem;
  border-radius: 0.7rem;
  background: #fff;
  border: 1px solid var(--iwiki-border-subtle);
  transition:
    border-color 0.2s ease,
    background 0.2s ease,
    box-shadow 0.2s ease;
}
.cw-step[data-status='running'] .cw-step__main {
  background: #f0f7ff;
  border-color: #bfdbfe;
  box-shadow: 0 6px 18px rgba(59, 130, 246, 0.08);
}
.cw-step[data-status='done'] .cw-step__main {
  background: #f7fdf9;
  border-color: #d1fae5;
}
.cw-step[data-status='failed'] .cw-step__main {
  background: #fff5f5;
  border-color: #fecaca;
}
.cw-step[data-status='pending'] .cw-step__main {
  opacity: 0.78;
}
.cw-step[data-status='skipped'] .cw-step__main {
  opacity: 0.58;
}

.cw-step__text {
  min-width: 0;
  flex: 1;
  padding-top: 0.05rem;
}
.cw-step__label {
  font-size: 0.875rem;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--cw-ink);
  line-height: 1.35;
}
.cw-step__detail {
  margin-top: 0.2rem;
  font-size: 0.75rem;
  color: var(--cw-muted);
  line-height: 1.5;
}

.cw-mark {
  width: 1.35rem;
  height: 1.35rem;
  border-radius: 50%;
  flex-shrink: 0;
  display: grid;
  place-items: center;
  margin-top: 0.05rem;
  background: #fff;
  border: 2px solid var(--iwiki-border-strong);
  color: var(--iwiki-muted-fg);
}
.cw-mark--sm {
  width: 1rem;
  height: 1rem;
  border-width: 1.5px;
  margin-top: 0.1rem;
}
.cw-mark[data-status='done'] {
  background: #059669;
  border-color: #059669;
  color: #fff;
}
.cw-mark[data-status='running'] {
  border-color: var(--iwiki-primary);
  background: #eff6ff;
  color: var(--iwiki-primary-hover);
  box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.12);
}
.cw-mark[data-status='failed'] {
  background: var(--iwiki-muted);
  border-color: #ef4444;
  color: #dc2626;
}
.cw-mark[data-status='skipped'] {
  background: var(--iwiki-muted);
  border-color: var(--iwiki-muted-fg);
}
.cw-mark[data-status='pending'] {
  border-style: dashed;
}

.cw-spin {
  width: 0.65rem;
  height: 0.65rem;
  border: 2px solid rgba(37, 99, 235, 0.22);
  border-top-color: var(--iwiki-primary-hover);
  border-radius: 50%;
  animation: cw-rotate 0.75s linear infinite;
}
.cw-spin--sm {
  width: 0.48rem;
  height: 0.48rem;
  border-width: 1.5px;
}
@keyframes cw-rotate {
  to { transform: rotate(360deg); }
}

.cw-ico {
  width: 0.7rem;
  height: 0.7rem;
}
.cw-mark--sm .cw-ico {
  width: 0.55rem;
  height: 0.55rem;
}
.cw-glyph {
  font-size: 0.75rem;
  font-weight: 700;
  line-height: 1;
}
.cw-glyph--dot {
  width: 0.28rem;
  height: 0.28rem;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.55;
}

/* 子节点：用 padding + border 画树，避免绝对定位重叠 */
.cw-kids {
  list-style: none;
  margin: 0.45rem 0 0 0.55rem;
  padding: 0 0 0 0.95rem;
  border-left: 2px solid var(--iwiki-border);
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}
.cw-kid {
  display: grid;
  grid-template-columns: 1rem 1rem minmax(0, 1fr);
  column-gap: 0.45rem;
  align-items: flex-start;
  position: relative;
  padding: 0.35rem 0.55rem 0.35rem 0;
  border-radius: 0.5rem;
}
.cw-kid[data-status='running'] {
  background: rgba(239, 246, 255, 0.7);
}
.cw-kid__tree {
  display: block;
  height: 0.55rem;
  margin-top: 0.45rem;
  margin-left: -0.95rem;
  border-bottom: 2px solid var(--iwiki-border);
  border-left: 0;
  width: 0.85rem;
  border-radius: 0 0 0 0;
}
.cw-kid__text {
  min-width: 0;
  padding-top: 0.05rem;
}
.cw-kid__label {
  font-size: 0.78rem;
  font-weight: 560;
  color: var(--cw-ink);
  line-height: 1.35;
}
.cw-kid__detail {
  margin-top: 0.12rem;
  font-size: 0.7rem;
  color: var(--cw-muted);
  line-height: 1.45;
}
.cw-kid[data-status='running'] .cw-kid__label {
  color: var(--iwiki-primary-hover);
}
.cw-kid[data-status='done'] .cw-kid__label {
  color: var(--iwiki-success);
}
.cw-kid[data-status='pending'] {
  opacity: 0.7;
}

.cw-fail {
  margin: 1.1rem 0 0;
  padding: 0.75rem 0.9rem;
  border-radius: 0.65rem;
  background: var(--iwiki-muted);
  color: var(--iwiki-danger);
  font-size: 0.8125rem;
  line-height: 1.5;
}
.cw-actions {
  display: flex;
  gap: 0.625rem;
  margin-top: 1.3rem;
  flex-wrap: wrap;
}

@media (max-width: 540px) {
  .cw-panel {
    padding: 1rem;
  }
  .cw-panel__top {
    flex-direction: column;
  }
  .cw-steps--fork {
    padding: 0.6rem;
  }
  .cw-kids {
    margin-left: 0.25rem;
  }
}
</style>
