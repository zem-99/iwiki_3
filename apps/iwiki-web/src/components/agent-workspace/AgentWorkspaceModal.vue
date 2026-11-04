<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { SlMarkdownView } from '@sse/ui';
import { AGENTS, agentById, SCENARIOS, SUPER_WELCOME, STATUS_LABEL } from './catalog';
import type { AgentId, Message, Resource } from './types';
import { useAgentDemo } from './useAgentDemo';
import AgentIcon from './AgentIcon.vue';
import AgentSidebar from './AgentSidebar.vue';
import AgentGraph from './AgentGraph.vue';
import AgentComposer from './AgentComposer.vue';
import AgentDetailPanel from './AgentDetailPanel.vue';
import AgentResultCard from './AgentResultCard.vue';
import AgentTaskTimeline from './AgentTaskTimeline.vue';
import './agent-workspace.css';

const emit = defineEmits<{ close: [] }>();
const { mode, selected, inspected, messages, timeline, tasks, busy, phase, superState, runMode, injectFailure, canSend, activeCount, doneCount, send, pick, reset, stop } = useAgentDemo();
const dialog = ref<HTMLElement>(); const scroll = ref<HTMLElement>(); const composer = ref<InstanceType<typeof AgentComposer>>();
const mobilePanel = ref(false); const preview = ref<Resource>(); const justReset = ref(false);
const currentAgent = computed(() => selected.value ? agentById(selected.value) : undefined);
const detailAgent = computed(() => (mode.value === 'single' ? currentAgent.value : inspected.value ? agentById(inspected.value) : undefined));
const welcome = computed(() => mode.value === 'multi' ? SUPER_WELCOME : currentAgent.value?.welcome ?? '选择一位专属 Agent，开始你的探索。每位伙伴专注一个领域，只为你当前的问题执行任务。');
const prompts = computed(() => mode.value === 'multi' ? SCENARIOS : currentAgent.value?.prompts.map(prompt => ({ prompt, title: prompt, tag: '专属提问', description: '只由当前 Agent 处理', icon: currentAgent.value!.icon })) ?? []);
function submit(query: string) { if (send(query)) { justReset.value = false; void nextTick(() => composer.value?.focus()); } }
function retry(message?: Message) { const target = message ?? [...messages.value].reverse().find(m => m.role === 'assistant' && m.failed); if (target?.query && !busy.value) { injectFailure.value = false; send(target.query, { mode: target.mode!, agent: target.agent }); } }
function selectSource(id: AgentId) { pick(id); mobilePanel.value = true; }
function newSession() { reset(); composer.value?.reset(); justReset.value = true; void nextTick(() => composer.value?.focus()); }
watch(() => [messages.value.length, messages.value.at(-1)?.text], async () => { await nextTick(); if (scroll.value) scroll.value.scrollTop = scroll.value.scrollHeight; });
const previousFocus = document.activeElement as HTMLElement | null;
const previousOverflow = document.body.style.overflow;
const app = document.getElementById('app'); const previousInert = app?.inert ?? false;
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (preview.value) preview.value = undefined; else emit('close'); }
  if (e.key === 'Tab' && dialog.value) {
    const scope = preview.value ? dialog.value.querySelector('.aw-preview') : dialog.value;
    const focusable = [...(scope?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], textarea:not(:disabled), input:not(:disabled), [tabindex="0"]') ?? [])].filter(el => el.getClientRects().length);
    const first = focusable[0]; const last = focusable.at(-1);
    if (e.shiftKey && (document.activeElement === first || !scope?.contains(document.activeElement))) { e.preventDefault(); last?.focus(); }
    if (!e.shiftKey && (document.activeElement === last || !scope?.contains(document.activeElement))) { e.preventDefault(); first?.focus(); }
  }
}
watch(preview, async value => { await nextTick(); if (value) dialog.value?.querySelector<HTMLButtonElement>('.aw-preview-close')?.focus(); else composer.value?.focus(); });
onMounted(() => { document.body.style.overflow = 'hidden'; if (app) app.inert = true; document.addEventListener('keydown', onKey, true); composer.value?.focus(); });
onBeforeUnmount(() => { document.body.style.overflow = previousOverflow; if (app) app.inert = previousInert; document.removeEventListener('keydown', onKey, true); previousFocus?.focus(); });
</script>

<template>
  <Teleport to="body">
    <div class="aw-backdrop" @click.self="emit('close')">
      <section ref="dialog" class="aw" role="dialog" aria-modal="true" aria-labelledby="aw-title">
        <header class="aw-header"><div class="aw-brand"><span class="aw-brand-symbol"><AgentIcon name="spark" :size="24" /></span><div><h2 id="aw-title">iWiki <span>智能协作工作台</span></h2><p>ONE QUESTION. CONNECTED INTELLIGENCE.</p></div><span class="aw-beta">DEMO</span></div>
          <div class="aw-mode-switch" aria-label="工作台模式"><button :class="{ active: mode === 'multi' }" :aria-pressed="mode === 'multi'" @click="mode = 'multi'"><AgentIcon name="network" :size="15" />多 Agent 协作</button><button :class="{ active: mode === 'single' }" :aria-pressed="mode === 'single'" @click="mode = 'single'"><AgentIcon name="bolt" :size="14" />单 Agent 模式</button></div>
          <div class="aw-header-actions"><button class="aw-icon-button aw-mobile-toggle" :aria-expanded="mobilePanel" aria-label="切换协作面板" @click="mobilePanel = !mobilePanel"><AgentIcon name="network" /></button><button class="aw-icon-button" title="清空当前会话并重新开始" aria-label="清空当前会话" @click="newSession"><AgentIcon name="reset" :size="18" /></button><span /><button class="aw-icon-button" aria-label="关闭工作台" @click="emit('close')"><AgentIcon name="close" /></button></div>
        </header>
        <div class="aw-body" :class="{ 'show-monitor': mobilePanel }">
          <AgentSidebar :mode="mode" :selected="selected" :inspected="inspected" :tasks="tasks" @select="pick" @super="inspected = undefined" />
          <main class="aw-chat">
            <div class="aw-chat-heading"><span><i class="aw-live-dot" :class="{ live: busy }" />{{ mode === 'multi' ? '与 iWiki 超级助手一起探索' : currentAgent ? `与${currentAgent.short} Agent 对话` : '选择你的专属伙伴' }}</span><small>{{ busy ? '执行中' : '本次会话' }}</small></div>
            <div ref="scroll" class="aw-chat-scroll">
              <div v-if="!messages.length" class="aw-welcome">
                <div class="aw-welcome-mark"><span /><AgentIcon :name="mode === 'single' && currentAgent ? currentAgent.icon : 'spark'" :size="38" /><span class="aw-welcome-orbit" /></div>
                <div class="aw-eyebrow">{{ mode === 'multi' ? 'MEET YOUR KNOWLEDGE TEAM' : 'YOUR DEDICATED SPECIALIST' }}</div>
                <h1>{{ mode === 'multi' ? '不止回答，' : currentAgent ? '专注一个领域，' : '选择一位伙伴，' }}<br><em>{{ mode === 'multi' ? '让知识协作起来。' : '走得更深一点。' }}</em></h1>
                <p>{{ welcome }}</p>
                <div v-if="mode === 'multi'" class="aw-team-dots"><span v-for="a in AGENTS" :key="a.id" :style="{ color: a.color, background: a.color + '16' }"><AgentIcon :name="a.icon" :size="15" /></span><small>1 位超级助手 · 4 个专业领域 · 为你协同</small></div>
                <div v-if="mode === 'single' && !currentAgent" class="aw-choose-grid"><button v-for="a in AGENTS" :key="a.id" :style="{ '--agent-color': a.color }" @click="pick(a.id)"><AgentIcon :name="a.icon" /><span>{{ a.short }}</span><AgentIcon name="arrow" :size="14" /></button></div>
                <div v-if="prompts.length" class="aw-scenarios"><div class="aw-scenarios-label">{{ mode === 'multi' ? '从这里开始一场探索' : '你可以这样问' }}<span>试试看 ↙</span></div><button v-for="(scenario, i) in prompts" :key="scenario.prompt" class="aw-scenario" :disabled="!canSend" @click="submit(scenario.prompt)"><span class="aw-scenario-index">0{{ i + 1 }}</span><span class="aw-scenario-content"><small>{{ scenario.tag }}</small><strong>{{ scenario.title }}</strong><span>{{ scenario.description }}</span></span><AgentIcon name="arrow" :size="17" /></button></div>
                <span v-if="justReset" class="aw-reset-note" role="status">已清空，开始一次新的探索。</span>
              </div>
              <div v-else class="aw-messages">
                <div class="aw-conversation-note">当前会话仅保留在内存中 · 关闭即清空</div>
                <article v-for="message in messages" :key="message.id" class="aw-message" :class="'aw-message-' + message.role">
                  <template v-if="message.role === 'user'"><div class="aw-user-bubble">{{ message.text }}</div><span class="aw-user-avatar">我</span></template>
                  <template v-else><span class="aw-reply-avatar"><AgentIcon :name="message.agent ? agentById(message.agent).icon : 'spark'" :size="18" /></span><div class="aw-reply"><div class="aw-message-label"><strong>{{ message.label }}</strong><span>{{ message.mode === 'single' ? '专属模式' : '智能协作' }}</span><small>模拟</small></div>
                    <div v-if="message.plan?.agents.length" class="aw-plan"><div><AgentIcon name="network" :size="15" /><strong>{{ message.plan.fallback ? '检索路径 · 跨领域接力' : `任务计划 · ${message.plan.agents.length} 位领域伙伴` }}</strong><small>{{ message.state === 'running' ? '进行中' : message.state === 'cancelled' ? '已中止' : '已完成' }}</small></div><ul><li v-for="id in message.plan.agents" :key="id"><span :style="{ background: agentById(id).color }" /><b>{{ agentById(id).short }}</b><p>{{ message.plan.tasks[id] }}</p></li></ul></div>
                    <div v-if="message.state === 'running' && !message.text" class="aw-thinking"><span><i /><i /><i /></span>{{ phase }}</div>
                    <div v-if="message.text" class="aw-answer" :class="{ 'is-streaming': message.state === 'running' }"><SlMarkdownView :content="message.text" /></div>
                    <div v-if="message.results.length && message.text" class="aw-results"><AgentResultCard v-for="result in message.results" :key="result.id" :result="result" @preview="preview = $event" @source="selectSource" /></div>
                    <div v-if="message.state === 'cancelled'" class="aw-cancelled">■ 任务已中止，未完成的执行已停止</div>
                    <div v-if="message.state === 'completed'" class="aw-answer-foot"><span><AgentIcon :name="message.failed ? 'info' : 'check'" :size="13" />{{ message.failed ? '部分任务失败' : '本次探索完成' }}</span><button v-if="message.failed" :disabled="busy" @click="retry(message)">重试任务 →</button><button v-else :disabled="busy" @click="composer?.focus()">继续追问 ↗</button></div>
                  </div></template>
                </article>
              </div>
            </div>
            <div v-if="busy" class="aw-run-strip" role="status"><span class="aw-live-dot live" /><span>{{ phase }}</span><small v-if="activeCount">{{ doneCount }}/{{ activeCount }}</small><small v-if="runMode !== mode">{{ runMode === 'multi' ? '多 Agent' : '单 Agent' }}任务执行中</small><button @click="stop">停止</button></div>
            <div v-if="messages.length && !busy" class="aw-followups"><button :disabled="!canSend" @click="submit(mode === 'single' && currentAgent ? currentAgent.prompts[0]! : '帮我找数据结构的历年真题。')">{{ mode === 'single' ? '试试专属提问' : '再找一份课程资料' }} ↗</button><button :disabled="!canSend" @click="submit(mode === 'single' && currentAgent ? currentAgent.prompts[1]! : '联系导师之前应该准备什么？')">{{ mode === 'single' ? '换一个典型问题' : '联系导师前怎么准备' }} ↗</button></div>
            <AgentComposer ref="composer" :busy="busy" :ready="mode === 'multi' || !!selected" :fail="injectFailure" :placeholder="mode === 'single' && !selected ? '请先选择一位专属 Agent…' : '告诉我你想探索什么，让知识为你连接…'" @send="submit" @stop="stop" @failure="injectFailure = $event" />
          </main>
          <aside class="aw-monitor" aria-label="协作可视化与执行详情">
            <div class="aw-monitor-title"><span>探索的每一步，都看得见</span><button class="aw-icon-button aw-mobile-toggle" aria-label="返回聊天" @click="mobilePanel = false"><AgentIcon name="close" :size="16" /></button><small>WORKSPACE / 01</small></div>
            <AgentGraph v-if="mode === 'multi'" :tasks="tasks" :selected="inspected" :super-state="superState" :busy="busy && runMode === 'multi'" @select="inspected = $event" />
            <div v-else class="aw-single-hero" :style="{ '--agent-color': currentAgent?.color || '#4589ff' }"><span class="aw-single-orbit" :class="{ running: currentAgent && tasks[currentAgent.id].status === 'searching' }" /><span class="aw-single-symbol"><AgentIcon :name="currentAgent?.icon || 'bolt'" :size="42" /></span><small>DEDICATED INTELLIGENCE</small><h3>{{ currentAgent?.name || '等待选择专属 Agent' }}</h3><p>{{ currentAgent ? STATUS_LABEL[tasks[currentAgent.id].status] + ' · 独立执行，不跨领域调度' : '选择一个领域，开启专注的对话。' }}</p></div>
            <AgentDetailPanel v-if="detailAgent" :key="detailAgent.id" :agent="detailAgent" :task="tasks[detailAgent.id]" :single="mode === 'single'" @prompt="submit" @retry="retry()" />
            <div v-else-if="mode === 'multi'" class="aw-orchestration-note"><AgentIcon name="spark" :size="18" /><div><strong>有分工，也有默契。</strong><p>点击星图中的节点，查看伙伴的能力与任务详情。</p></div></div>
            <AgentTaskTimeline :entries="timeline" :busy="busy" />
            <div class="aw-monitor-footer"><AgentIcon name="info" :size="13" />演示环境 · 不连接真实 Agent 服务</div>
          </aside>
        </div>
        <div v-if="preview" class="aw-preview-backdrop" @click.self="preview = undefined"><section class="aw-preview" role="dialog" aria-modal="true" aria-labelledby="aw-preview-title"><button class="aw-icon-button aw-preview-close" aria-label="关闭资料预览" @click="preview = undefined"><AgentIcon name="close" /></button><span class="aw-preview-badge">DEMO · 资料预览</span><h2 id="aw-preview-title">{{ preview.title }}</h2><p class="aw-preview-description">{{ preview.description }}</p><div class="aw-preview-body">{{ preview.body }}</div><div class="aw-preview-notice"><AgentIcon name="info" :size="17" />Demo 跳转占位：当前为前端模拟预览，没有真实文件或报名入口。</div><button class="aw-preview-source" @click="selectSource(preview.agent); preview = undefined">查看来源 Agent 的执行详情 →</button></section></div>
      </section>
    </div>
  </Teleport>
</template>
