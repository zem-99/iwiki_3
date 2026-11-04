<script setup lang="ts">
import { AGENTS, STATUS_LABEL } from './catalog';
import type { AgentId, Mode, Task } from './types';
import AgentIcon from './AgentIcon.vue';
defineProps<{ mode: Mode; selected?: AgentId; inspected?: AgentId; tasks: Record<AgentId, Task> }>();
defineEmits<{ select: [id: AgentId]; super: [] }>();
</script>
<template>
  <aside class="aw-sidebar" aria-label="Agent 导航">
    <div class="aw-sidebar-heading">你的智能协作团队<span>01 + 04</span></div>
    <button v-if="mode === 'multi'" class="aw-super-card" :class="{ selected: !inspected }" @click="$emit('super')"><span class="aw-avatar aw-avatar-super"><AgentIcon name="spark" /></span><span><strong>iwiki Multi-agent体系</strong><small>理解 · 拆解 · 协调</small></span></button>
    <p class="aw-sidebar-caption">{{ mode === 'multi' ? '领域伙伴 / SPECIALISTS' : '先选择一位专属 Agent' }}</p>
    <button v-for="a in AGENTS" :key="a.id" class="aw-agent-card" :class="{ selected: (mode === 'single' ? selected : inspected) === a.id }" :style="{ '--agent-color': a.color }" :aria-pressed="(mode === 'single' ? selected : inspected) === a.id" @click="$emit('select', a.id)">
      <span class="aw-agent-card-top"><span class="aw-avatar"><AgentIcon :name="a.icon" /></span><strong>{{ a.short }}agent</strong><span class="aw-card-arrow"><AgentIcon name="chevron" :size="13" /></span></span>
      <span class="aw-agent-description">{{ a.description }}</span>
      <span class="aw-agent-status" :class="'is-' + tasks[a.id].status"><i />{{ STATUS_LABEL[tasks[a.id].status] }}</span>
    </button>
    <div class="aw-sidebar-note"><AgentIcon name="network" :size="28" /><strong>{{ mode === 'multi' ? '一个问题，多种视角。' : '一个领域，专注探索。' }}</strong><p>{{ mode === 'multi' ? '由超级助手协调专业分工，让知识连接起来。' : '只有选中的 Agent 执行，保持清晰的业务边界。' }}</p></div>
    <div class="aw-demo-pill"><span />交互演示 · 模拟数据</div>
  </aside>
</template>

<style scoped>
.aw-super-card{gap:8px}
.aw-super-card>span:nth-child(2){min-width:0;flex:1}
.aw-super-card strong{font-size:12px;font-weight:700;line-height:1.55;white-space:normal;color:#293d5e}
.aw-agent-card-top{gap:6px;position:relative;padding-right:5px}
.aw-agent-card-top strong{min-width:0;font-size:12.5px;font-weight:700;line-height:1.55;color:#293d5e;white-space:nowrap}
.aw-card-arrow{flex-shrink:0;position:absolute;right:-4px;top:50%;transform:translateY(-50%)}
@media(max-width:900px){.aw-super-card strong{font-size:11px}.aw-agent-card-top strong{font-size:11px;white-space:normal}}
@media(max-width:640px){.aw-super-card{min-width:85px}.aw-super-card strong{font-size:9px;max-width:85px}.aw-agent-card{min-width:87px}.aw-agent-card-top strong{font-size:9px;white-space:normal;overflow-wrap:anywhere}.aw-agent-card-top{gap:4px}}
</style>
