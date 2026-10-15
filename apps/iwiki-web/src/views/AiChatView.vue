<script setup lang="ts">
/**
 * 整页 AI 对话（/ai）：浮窗右上角「整页打开」进入这里。
 * 版式参照主流 AI 对话站（DeepSeek）：左侧会话列表 + 右侧对话区，
 * 对话区复用 AiChatPanel 的 page 模式（同一套消息渲染、工具卡片与流式逻辑）。
 */
import { computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import AiChatPanel from '@/components/AiChatPanel.vue';
import IWikiBrand from '@/components/IWikiBrand.vue';
import { useAiHomeChatStore, type AiChatSession } from '@/stores/ai-home-chat';
import { useWikiStore } from '@/stores/wiki';

const router = useRouter();
const chat = useAiHomeChatStore();
const wiki = useWikiStore();

/** 会话按最近更新排序（store 里已有 sessionList，这里再兜一层顺序保证） */
const sessions = computed(() => [...chat.sessionList].sort((a, b) => b.updatedAt - a.updatedAt));
const busy = computed(() => chat.messages.some((m) => m.streaming));

/** 会话按时间分组（对齐主流对话站的「今天 / 7 天内 / 更早」） */
type SessionGroup = { label: string; items: AiChatSession[] };
const sessionGroups = computed<SessionGroup[]>(() => {
  const now = new Date();
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const weekAgo = dayStart - 6 * 86400000;
  const groups: SessionGroup[] = [
    { label: '今天', items: [] },
    { label: '7 天内', items: [] },
    { label: '更早', items: [] },
  ];
  for (const session of sessions.value) {
    if (session.updatedAt >= dayStart) groups[0]!.items.push(session);
    else if (session.updatedAt >= weekAgo) groups[1]!.items.push(session);
    else groups[2]!.items.push(session);
  }
  return groups.filter((group) => group.items.length > 0);
});

function label(session: AiChatSession): string {
  return (session.title ?? '').trim() || '新对话';
}

/** 会话里有正在生成的回答（含别的标签页在跑的：streaming 由 agentRun 状态还原） */
function sessionRunning(session: AiChatSession): boolean {
  return session.messages.some((m) => m.streaming || m.agentRun?.status === 'running');
}

function newChat() {
  if (busy.value) return;
  chat.newSession();
}

function openSession(id: string) {
  if (id !== chat.activeSessionId) chat.switchSession(id);
}

function removeSession(id: string) {
  chat.deleteSession(id);
}

function backToWiki() {
  void router.push({ name: 'spaces' });
}

function goProfile() {
  void router.push({ name: 'profile' });
}

const meName = computed(() => (wiki.currentUser?.name ?? '').trim() || '我');
const meInitial = computed(() => meName.value.slice(0, 1).toUpperCase());

onMounted(() => {
  // 「挂载文档」选择器要用到空间/文档元数据：整页路由不在主布局里，自己拉一次
  void wiki.bootstrap();
});
</script>

<template>
  <div class="ai-page">
    <aside class="ai-page__side">
      <div class="ai-page__brand">
        <IWikiBrand />
        <button type="button" class="ai-page__back" title="返回知识库" @click="backToWiki">返回知识库</button>
      </div>

      <button type="button" class="ai-page__new" :disabled="busy" @click="newChat">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
        开启新对话
      </button>

      <nav class="ai-page__sessions" aria-label="历史对话">
        <p v-if="!sessions.length" class="ai-page__empty">还没有对话，问一句试试。</p>
        <template v-for="group in sessionGroups" :key="group.label">
          <p class="ai-page__group">{{ group.label }}</p>
          <div
            v-for="session in group.items"
            :key="session.id"
            class="ai-page__session"
            :class="{ 'ai-page__session--on': session.id === chat.activeSessionId }"
          >
          <button type="button" class="ai-page__session-main" :title="label(session)" @click="openSession(session.id)">
            <span class="ai-page__session-title">{{ label(session) }}</span>
          </button>
          <span v-if="sessionRunning(session)" class="ai-page__session-live" title="正在生成回答">
            <span class="ai-page__session-live-dot" aria-hidden="true" />
            生成中
          </span>
          <button
            type="button"
            class="ai-page__session-del"
            :aria-label="`删除会话：${label(session)}`"
            title="删除该会话"
            @click.stop="removeSession(session.id)"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
          </div>
        </template>
      </nav>

      <div class="ai-page__me">
        <span class="ai-page__me-avatar" aria-hidden="true">{{ meInitial }}</span>
        <span class="ai-page__me-name">{{ meName }}</span>
        <button type="button" class="ai-page__me-more" title="账号与设置" @click="goProfile">···</button>
      </div>
    </aside>

    <main class="ai-page__main">
      <!-- 背景装饰：通铺淡网格 + 两处线框立方体（透明度极低、位置固定、不压正文） -->
      <div class="ai-page__bg" aria-hidden="true">
        <div class="ai-page__bg-grid"></div>
        <svg class="ai-page__bg-art ai-page__bg-art--tr" viewBox="-230 -230 460 460" fill="none" aria-hidden="true">
          <g class="ai-page__bg-rings">
            <circle cx="0" cy="0" r="82" opacity="0.12" />
            <circle cx="0" cy="0" r="91" opacity="0.115" />
            <circle cx="0" cy="0" r="99" opacity="0.11" />
            <circle cx="0" cy="0" r="108" opacity="0.105" />
            <circle cx="0" cy="0" r="116" opacity="0.1" />
            <circle cx="0" cy="0" r="125" opacity="0.095" />
            <circle cx="0" cy="0" r="133" opacity="0.09" />
            <circle cx="0" cy="0" r="142" opacity="0.085" />
            <circle cx="0" cy="0" r="151" opacity="0.08" />
            <circle cx="0" cy="0" r="160" opacity="0.075" />
            <circle cx="0" cy="0" r="170" opacity="0.07" stroke-dasharray="2 4" />
            <circle cx="0" cy="0" r="180" opacity="0.065" />
            <circle cx="0" cy="0" r="190" opacity="0.06" stroke-dasharray="2 4" />
            <circle cx="0" cy="0" r="200" opacity="0.055" />
            <circle cx="0" cy="0" r="210" opacity="0.05" stroke-dasharray="2 5" />
            <circle cx="0" cy="0" r="220" opacity="0.045" />
          </g>
          <path class="ai-page__bg-cube" d="M0 -74 L64 -37 L64 37 L0 74 L-64 37 L-64 -37 Z M0 0 L-64 -37 M0 0 L64 -37 M0 0 L0 74" />
        </svg>
        <svg class="ai-page__bg-art ai-page__bg-art--bl" viewBox="-230 -230 460 460" fill="none" aria-hidden="true">
          <path class="ai-page__bg-cube" d="M0 -74 L64 -37 L64 37 L0 74 L-64 37 L-64 -37 Z M0 0 L-64 -37 M0 0 L64 -37 M0 0 L0 74" />
        </svg>
      </div>
      <AiChatPanel placement="page" />
    </main>
  </div>
</template>

<style scoped>
.ai-page {
  display: flex;
  height: 100dvh; /* dvh：iOS 地址栏伸缩时不留缝/不遮挡 */
  background: var(--iwiki-bg, #fff);
  color: var(--iwiki-fg);
}
.ai-page__side {
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
  width: 268px;
  flex: none;
  padding: 0.875rem 0.6875rem 0.625rem;
  border-right: 1px solid var(--iwiki-border-subtle, #ececf1);
  background: #fbfbfc;
}
.ai-page__brand {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.125rem 0.25rem 0.375rem;
}
/* 品牌组件按主站头部尺寸设计，这里缩到侧栏尺度 */
.ai-page__brand :deep(.iwiki-brand) { gap: 0.4375rem; }
.ai-page__brand :deep(.iwiki-brand__logo) { width: 1.5rem; height: 1.5rem; filter: none; }
.ai-page__brand :deep(.iwiki-brand__i) { font-size: 1.0625rem; }
.ai-page__brand :deep(.iwiki-brand__wiki) { font-size: 1rem; }
.ai-page__back {
  margin-left: auto;
  padding: 0.125rem 0.5rem;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--iwiki-muted-fg, #94a3b8);
  font: inherit;
  font-size: 0.75rem;
  cursor: pointer;
}
.ai-page__back:hover {
  background: var(--iwiki-card, #fff);
  color: var(--iwiki-fg);
}
.ai-page__new {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.375rem;
  width: 100%;
  padding: 0.5625rem 0.75rem;
  border: 1px solid var(--iwiki-border-subtle, #e6e8ee);
  border-radius: 999px;
  background: var(--iwiki-card, #fff);
  color: var(--iwiki-fg);
  font: inherit;
  font-size: 0.8125rem;
  font-weight: 500;
  cursor: pointer;
  box-shadow: 0 1px 2px rgb(15 23 42 / 4%);
  transition: border-color 0.15s ease, box-shadow 0.15s ease, color 0.15s ease;
}
.ai-page__new:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--iwiki-primary, #3370ff) 40%, transparent);
  color: var(--iwiki-primary, #3370ff);
  box-shadow: 0 4px 14px -8px rgb(51 112 255 / 45%);
}
.ai-page__new:disabled {
  opacity: 0.55;
  cursor: default;
}
.ai-page__sessions {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
}
.ai-page__group {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin: 0.875rem 0.5rem 0.3125rem;
  color: #9aa3b2;
  font-size: 0.6875rem;
  font-weight: 500;
  letter-spacing: 0.01em;
}
.ai-page__group::after {
  content: '';
  flex: 1 1 auto;
  height: 1px;
  background: #eef0f5;
}
.ai-page__empty {
  margin: 0.5rem 0.375rem;
  color: var(--iwiki-muted-fg, #94a3b8);
  font-size: 0.8125rem;
}
.ai-page__session {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  border-radius: 10px;
  transition: background 0.12s ease;
}
.ai-page__session:hover {
  background: #f1f3f7;
}
.ai-page__session--on {
  background: color-mix(in srgb, var(--iwiki-primary, #3370ff) 9%, #fff);
}
.ai-page__session--on .ai-page__session-title {
  color: var(--iwiki-primary, #3370ff);
  font-weight: 500;
}
.ai-page__session-main {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  padding: 0.5rem 0.625rem;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.ai-page__session-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.8125rem;
}

/* 底部用户行（对齐主流对话站侧栏） */
.ai-page__me {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.5rem 0.5rem 0.375rem;
  margin-top: 0.25rem;
  border-top: 1px solid #eef0f5;
}
.ai-page__me-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  flex: none;
  border-radius: 50%;
  background: linear-gradient(145deg, #eef3ff, #dbe6ff);
  color: var(--iwiki-primary, #3370ff);
  font-size: 0.75rem;
  font-weight: 600;
}
.ai-page__me-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.8125rem;
}
.ai-page__me-more {
  flex: none;
  padding: 0 0.25rem;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--iwiki-muted-fg, #94a3b8);
  font: inherit;
  letter-spacing: 0.05em;
  cursor: pointer;
}
.ai-page__me-more:hover {
  background: #eef0f5;
  color: var(--iwiki-fg);
}
/* 正在生成的会话：脉冲圆点 + 「生成中」 */
.ai-page__session-live {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  font-size: 0.6875rem;
  color: var(--iwiki-primary, #3370ff);
  white-space: nowrap;
}
.ai-page__session-live-dot {
  width: 0.375rem;
  height: 0.375rem;
  border-radius: 50%;
  background: currentColor;
  animation: iwiki-pulse 1.4s ease-in-out infinite;
}
.ai-page__session-del {
  flex: none;
  display: none;
  padding: 0.25rem;
  margin-right: 0.25rem;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--iwiki-muted-fg, #94a3b8);
  cursor: pointer;
}
.ai-page__session:hover .ai-page__session-del {
  display: inline-flex;
}
/* 触屏无 hover（720-900 触屏设备侧栏可见）：删除按钮常显 */
@media (hover: none) {
  .ai-page__session-del { display: inline-flex; }
}
.ai-page__session-del:hover {
  background: var(--iwiki-muted, #eef0f3);
  color: #c62828;
}
.ai-page__main {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
/* 装饰层在对话面板之下，且不吃事件 */
.ai-page__main :deep(.ai-panel) {
  position: relative;
  z-index: 1;
}
/* 整页白底 + 通铺网格：从顶栏到输入框是同一块背景，不随内容变化 */
.ai-page__bg {
  position: absolute;
  inset: 0;
  z-index: 0;
  overflow: hidden;
  pointer-events: none;
  background: var(--iwiki-card, #fff);
}
.ai-page__bg-grid {
  position: absolute;
  inset: 0;
  background-image:
    linear-gradient(to right, rgb(15 23 42 / 3.2%) 1px, transparent 1px),
    linear-gradient(to bottom, rgb(15 23 42 / 3.2%) 1px, transparent 1px);
  background-size: 72px 72px;
}
.ai-page__bg-art {
  position: absolute;
  color: var(--iwiki-primary, #3370ff);
}
/* 右上：同心圆环 + 线框立方体（圆心与立方体同心），只让最外几圈探出右边缘 */
.ai-page__bg-art--tr {
  top: 18px;
  right: -70px;
  width: 380px;
  height: 380px;
}
.ai-page__bg-rings circle {
  fill: none;
  stroke: currentColor;
  stroke-width: 1;
}
.ai-page__bg-cube {
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linejoin: round;
  opacity: 0.16;
}
/* 左下：同样大小的一个小立方体做呼应（不旋转，免得看着歪） */
.ai-page__bg-art--bl {
  bottom: 88px;
  left: 14px;
  width: 190px;
  height: 190px;
}
.ai-page__bg-art--bl .ai-page__bg-cube {
  opacity: 0.12;
}
/* 窗口不够宽时正文两侧没有余量，收掉图形只留网格 */
@media (max-width: 1320px) {
  .ai-page__bg-art { display: none; }
}
@media (max-width: 720px) {
  .ai-page__side {
    display: none;
  }
}
</style>
