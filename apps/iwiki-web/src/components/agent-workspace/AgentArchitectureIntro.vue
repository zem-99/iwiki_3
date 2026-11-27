<script setup lang="ts">
import AgentIcon from './AgentIcon.vue';
const stages = [
  { code: '01', name: 'Super Agent', detail: '意图解析 · 任务拆解', icon: 'spark' },
  { code: '02', name: '4 Domain Agents', detail: '领域路由 · 按需调度', icon: 'network' },
  { code: '03', name: 'Parallel Retrieval', detail: '并行检索 · 跨域接力', icon: 'search' },
  { code: '04', name: 'Synthesis', detail: '结果融合 · 流式输出', icon: 'bolt' },
];
</script>

<template>
  <div class="aw-architecture-intro">
    <div class="aw-architecture-eyebrow"><span />MULTI-AGENT ORCHESTRATION<span class="aw-architecture-version">01 + 04</span></div>
    <h1 class="aw-architecture-title">iWiki Multi-agent，<br><em>让多智能体协同推演。</em></h1>
    <p class="aw-architecture-description">一个 <strong>Super Agent</strong> 统筹编排，四个领域 <strong>Agent</strong> 专业分工。通过<strong>任务拆解、领域路由、并行检索与结果融合</strong>，把复杂问题转化为可追踪的协作路径。</p>
    <div class="aw-architecture-pipeline" aria-label="多 Agent 协作架构：主调度解析与拆解，四领域按需调度，并行与跨域检索，融合结果并流式输出">
      <div v-for="(stage, index) in stages" :key="stage.code" class="aw-architecture-step">
        <div class="aw-architecture-step-head"><span>{{ stage.code }}</span><AgentIcon :name="stage.icon" :size="13" /><i v-if="index < stages.length - 1" aria-hidden="true">→</i></div>
        <strong>{{ stage.name }}</strong><small>{{ stage.detail }}</small>
      </div>
    </div>
    <div class="aw-architecture-foot"><span><i />事件驱动编排</span><span>执行过程可视化</span><small>INTERACTIVE DEMO</small></div>
  </div>
</template>

<style scoped>
.aw-architecture-eyebrow{display:flex;align-items:center;gap:7px;font:9px var(--iwiki-mono,monospace);letter-spacing:1.3px;color:#859ab9;margin-bottom:12px;white-space:nowrap}
.aw-architecture-eyebrow>span:first-child{height:4px;width:4px;border-radius:1px;background:#4b85f6;box-shadow:0 0 0 3px #4b85f610}
.aw-architecture-version{font-size:8px;letter-spacing:.5px;padding:2px 5px;border:1px solid #dee8f8;border-radius:4px;margin-left:auto;color:#7a99c5}
.aw-architecture-title{font-family:var(--iwiki-font-display);font-size:30px;line-height:1.45;letter-spacing:-1px;font-weight:700;color:#263858}
.aw-architecture-title em{font-family:var(--iwiki-font);font-style:normal;color:#4375db;font-weight:600}
.aw-architecture-description{font-size:12px;color:#8597b1;line-height:1.95;margin:13px 0 16px}
.aw-architecture-description strong{font-weight:500;color:#5b79a4}
.aw-architecture-pipeline{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));background:linear-gradient(110deg,#f4f8ff,#fbfcff);border:1px solid #e4ecf9;border-radius:10px;padding:12px 0 11px}
.aw-architecture-step{position:relative;padding:0 12px;min-width:0;border-right:1px solid #e4ecf8}
.aw-architecture-step:last-child{border:0}
.aw-architecture-step-head{display:flex;align-items:center;gap:6px;margin-bottom:6px;color:#6d94d0}
.aw-architecture-step-head>span{font:8px var(--iwiki-mono,monospace);color:#9db3d3}
.aw-architecture-step-head i{font-style:normal;color:#aabedc;font-size:11px;margin-left:auto}
.aw-architecture-step>strong{display:block;font:600 9px var(--iwiki-font-display);color:#52739f;white-space:nowrap}
.aw-architecture-step>small{display:block;font-size:8px;color:#8da3c2;margin-top:4px;white-space:nowrap}
.aw-architecture-foot{display:flex;align-items:center;gap:12px;margin-top:8px;font-size:8px;color:#92a6c5}
.aw-architecture-foot>span{display:flex;align-items:center;gap:4px}
.aw-architecture-foot i{height:3px;width:3px;background:#7ea4d5;border-radius:50%}
.aw-architecture-foot small{margin-left:auto;font:7px var(--iwiki-mono,monospace);letter-spacing:.7px;color:#b0bfd2}
@media(max-width:900px){.aw-architecture-title{font-size:27px}.aw-architecture-step{padding:0 9px}.aw-architecture-step>strong{font-size:8px}.aw-architecture-step>small{font-size:7px}.aw-architecture-eyebrow{font-size:8px;letter-spacing:.9px}}
@media(max-width:640px){.aw-architecture-title{font-size:25px;letter-spacing:-.7px}.aw-architecture-description{font-size:11px;line-height:1.9}.aw-architecture-eyebrow{font-size:7px;letter-spacing:.5px;gap:5px}.aw-architecture-version{font-size:7px}.aw-architecture-pipeline{grid-template-columns:repeat(2,minmax(0,1fr));gap:13px 0;padding:12px 0}.aw-architecture-step:nth-child(2){border:0}.aw-architecture-step>strong{font-size:9px}.aw-architecture-step>small{font-size:8px}.aw-architecture-foot{font-size:7px;gap:8px}.aw-architecture-foot small{font-size:6px;letter-spacing:0}}
</style>
