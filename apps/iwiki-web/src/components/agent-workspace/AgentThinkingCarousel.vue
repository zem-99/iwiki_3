<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { AGENTS, agentById } from './catalog';
import type { Plan } from './types';
import AgentIcon from './AgentIcon.vue';

const props = defineProps<{
  state: 'running' | 'completed' | 'cancelled';
  plan?: Plan;
}>();

// Presentation only: this carousel never dispatches tasks or changes runner state.
// Every question uses all four icons, independently of the selected execution plan.
const turn = ref(0);
const current = computed(() => AGENTS[turn.value % AGENTS.length]!);
const thinking = computed(() => props.state === 'running');
let timer: ReturnType<typeof setInterval> | undefined;
function clearTimer() {
  if (timer !== undefined) clearInterval(timer);
  timer = undefined;
}
watch(() => props.state, state => {
  clearTimer();
  if (state === 'running') {
    turn.value = 0;
    timer = setInterval(() => { turn.value += 1; }, 750);
  }
}, { immediate: true });
onBeforeUnmount(clearTimer);
</script>

<template>
  <section class="aw-thinking-carousel" :class="{ 'is-thinking': thinking }" :data-current-agent="current.id" :data-state="state" :style="{ '--thinking-color': current.color, '--thinking-turn': turn * 90 + 'deg', '--thinking-counterturn': -turn * 90 + 'deg' }" aria-label="四领域思考动画；实际执行按任务计划调度">
    <div class="aw-thinking-stage">
      <div class="aw-thinking-orbit" aria-hidden="true">
        <div class="aw-thinking-wheel">
          <span v-for="(agent, i) in AGENTS" :key="agent.id" class="aw-thinking-satellite" :class="{ active: agent.id === current.id && thinking }" :style="{ '--satellite-angle': i * 90 + 'deg', '--satellite-counterangle': -i * 90 + 'deg', '--satellite-color': agent.color }">
            <span><AgentIcon :name="agent.icon" :size="17" /></span>
          </span>
        </div>
        <span class="aw-thinking-core"><AgentIcon :name="state === 'completed' ? 'check' : state === 'cancelled' ? 'stop' : 'spark'" :size="18" /></span>
      </div>
      <div class="aw-thinking-copy">
        <span class="aw-thinking-eyebrow">{{ thinking ? 'THINKING TOGETHER' : state === 'cancelled' ? 'THINKING PAUSED' : 'THINKING COMPLETE' }}</span>
        <div class="aw-thinking-name-slot">
          <Transition name="aw-thinking-name" mode="out-in">
            <strong v-if="thinking" :key="current.id" class="aw-thinking-name">{{ current.name }}<span>思考中<span class="aw-thinking-ellipsis">…</span></span></strong>
            <strong v-else :key="state" class="aw-thinking-name">{{ state === 'cancelled' ? '思考已停止' : '多领域思考已完成' }}</strong>
          </Transition>
        </div>
        <div class="aw-thinking-domains" aria-hidden="true"><span v-for="agent in AGENTS" :key="agent.id" :class="{ active: thinking && agent.id === current.id }" :style="{ '--domain-color': agent.color }"><i />{{ agent.short }}</span></div>
      </div>
      <span class="aw-thinking-state"><i />{{ thinking ? '思考中' : state === 'cancelled' ? '已停止' : '已完成' }}</span>
    </div>
    <div class="aw-thinking-caption"><span>四领域思考演示</span><span>执行按需调度</span></div>
    <details v-if="plan?.agents.length" class="aw-thinking-tasks">
      <summary><span>实际{{ state === 'running' ? '调度' : '调用' }} <b>{{ plan.agents.length }}</b> 位 Agent</span><span class="aw-thinking-called">{{ plan.agents.map(id => agentById(id).short).join(' · ') }}</span><AgentIcon name="chevron" :size="12" /></summary>
      <ul><li v-for="id in plan.agents" :key="id"><i :style="{ background: agentById(id).color }" /><b>{{ agentById(id).short }}</b><p>{{ plan.tasks[id] }}</p></li></ul>
    </details>
    <div v-else class="aw-thinking-no-task">{{ plan ? '本次未调用业务 Agent' : '正在理解问题，准备按需分配任务' }}</div>
  </section>
</template>

<style scoped>
.aw-thinking-carousel{--thinking-color:#4589ff;border:1px solid #e2eaf8;border-radius:14px;background:linear-gradient(115deg,#f8fbff,#fff 78%);margin:2px 0 20px;overflow:hidden;color:#667e9f;transition:border-color .6s}
.aw-thinking-carousel.is-thinking{border-color:color-mix(in srgb,var(--thinking-color) 24%,#e7edf7)}
.aw-thinking-stage{display:flex;align-items:center;gap:19px;padding:19px 20px 13px;position:relative;min-height:116px}
.aw-thinking-orbit{width:94px;height:94px;flex:0 0 94px;position:relative;display:grid;place-items:center}
.aw-thinking-wheel{position:absolute;inset:0;transform:rotate(var(--thinking-turn));transition:transform .65s cubic-bezier(.34,.05,.2,1);border-radius:50%}
.aw-thinking-wheel:before{content:'';position:absolute;inset:12px;border:1px dashed #dce6f5;border-radius:50%}
.aw-thinking-wheel:after{content:'';position:absolute;inset:3px;border:1px solid #edf2fa;border-radius:50%}
.aw-thinking-satellite{position:absolute;left:50%;top:50%;width:29px;height:29px;display:grid;place-items:center;transform:translate(-50%,-50%) rotate(var(--satellite-angle)) translateY(-36px) rotate(var(--satellite-counterangle));z-index:1}
.aw-thinking-satellite>span{display:grid;place-items:center;width:100%;height:100%;transform:rotate(var(--thinking-counterturn));transition:transform .65s cubic-bezier(.34,.05,.2,1),box-shadow .4s,background .4s;border:1px solid color-mix(in srgb,var(--satellite-color) 17%,white);border-radius:9px;background:#fff;color:color-mix(in srgb,var(--satellite-color) 65%,#aab8cc);box-shadow:0 2px 7px #37578006}
.aw-thinking-satellite.active>span{border-color:color-mix(in srgb,var(--satellite-color) 48%,white);background:color-mix(in srgb,var(--satellite-color) 10%,white);color:var(--satellite-color);box-shadow:0 0 0 3px color-mix(in srgb,var(--satellite-color) 9%,transparent),0 3px 12px color-mix(in srgb,var(--satellite-color) 14%,transparent)}
.aw-thinking-core{width:30px;height:30px;display:grid;place-items:center;background:#f0f5fd;border:1px solid #e0eafb;border-radius:10px;color:#8ca5ca;z-index:1}
.is-thinking .aw-thinking-core{color:var(--thinking-color);transition:color .4s}
.is-thinking .aw-thinking-core svg{animation:aw-thinking-core-turn 3s linear infinite}
.aw-thinking-copy{flex:1;min-width:0}.aw-thinking-eyebrow{display:block;color:#a0b0c8;letter-spacing:1.8px;font-size:8px;margin-bottom:8px}
.aw-thinking-name-slot{min-height:27px;perspective:400px}.aw-thinking-name{display:flex;align-items:baseline;flex-wrap:wrap;gap:5px;font-size:14px;font-weight:600;color:var(--thinking-color);line-height:1.8}
.aw-thinking-name>span{font-size:12px;font-weight:400;color:#8499b8}.aw-thinking-ellipsis{display:inline-block;min-width:10px}
.aw-thinking-domains{display:flex;flex-wrap:wrap;gap:5px 11px;margin-top:7px}.aw-thinking-domains>span{display:flex;align-items:center;gap:4px;font-size:9px;color:#a1aec1;transition:color .35s}
.aw-thinking-domains i{height:3px;width:3px;background:#c6d1e1;border-radius:50%;transition:background .35s,box-shadow .35s}.aw-thinking-domains>span.active{color:var(--domain-color)}.aw-thinking-domains>span.active i{background:var(--domain-color);box-shadow:0 0 0 2px color-mix(in srgb,var(--domain-color) 9%,transparent)}
.aw-thinking-state{position:absolute;right:16px;top:14px;font-size:8px;color:#a3b2c8;display:flex;align-items:center;gap:4px}.aw-thinking-state i{height:4px;width:4px;border-radius:50%;background:#bdcadb}.is-thinking .aw-thinking-state i{background:var(--thinking-color);animation:aw-thinking-dot 1.4s ease infinite}
.aw-thinking-caption{display:flex;align-items:center;gap:9px;padding:0 20px 13px 133px;color:#acb9cd;font-size:8px}.aw-thinking-caption>span+span{border-left:1px solid #dfe7f4;padding-left:9px}
.aw-thinking-tasks{border-top:1px solid #eaf0f9;background:#ffffff80}.aw-thinking-tasks summary{display:flex;align-items:center;gap:8px;padding:11px 16px;cursor:pointer;list-style:none;font-size:10px;color:#8aa0bf}.aw-thinking-tasks summary::-webkit-details-marker{display:none}.aw-thinking-tasks summary>b,.aw-thinking-tasks summary b{font-weight:500;color:#6d8db9}.aw-thinking-called{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#9daec7;font-size:9px}.aw-thinking-tasks summary>svg{margin-left:auto;transition:transform .2s}.aw-thinking-tasks[open] summary>svg{transform:rotate(90deg)}
.aw-thinking-tasks ul{list-style:none;margin:0;padding:0 17px 13px}.aw-thinking-tasks li{display:grid;grid-template-columns:4px 85px 1fr;gap:7px;font-size:10px;padding:5px 0;align-items:start}.aw-thinking-tasks li>i{height:4px;width:4px;border-radius:50%;margin-top:5px}.aw-thinking-tasks li>b{font-weight:500;color:#8a9db8}.aw-thinking-tasks li>p{margin:0;color:#9aaac2;line-height:1.7}.aw-thinking-no-task{border-top:1px solid #eaf0f9;font-size:9px;color:#a1b2ca;padding:10px 17px}
.aw-thinking-name-enter-active,.aw-thinking-name-leave-active{transition:opacity .13s,transform .16s}.aw-thinking-name-enter-from{opacity:0;transform:translateY(7px) rotateX(-12deg)}.aw-thinking-name-leave-to{opacity:0;transform:translateY(-7px) rotateX(12deg)}
@keyframes aw-thinking-core-turn{to{transform:rotate(360deg)}}@keyframes aw-thinking-dot{50%{opacity:.3}}
@media(max-width:640px){.aw-thinking-stage{padding:22px 11px 8px;gap:10px;min-height:110px}.aw-thinking-orbit{width:78px;height:78px;flex-basis:78px}.aw-thinking-satellite{height:25px;width:25px;transform:translate(-50%,-50%) rotate(var(--satellite-angle)) translateY(-29px) rotate(var(--satellite-counterangle))}.aw-thinking-satellite svg{height:14px;width:14px}.aw-thinking-core{height:26px;width:26px}.aw-thinking-name{font-size:11px;gap:2px}.aw-thinking-name>span{font-size:10px}.aw-thinking-domains{gap:4px 7px;margin-top:5px}.aw-thinking-domains>span{font-size:7px}.aw-thinking-eyebrow{font-size:6px;letter-spacing:1px;margin-bottom:5px}.aw-thinking-state{top:8px;right:10px;font-size:7px}.aw-thinking-caption{padding:0 11px 11px 99px;font-size:7px;gap:5px}.aw-thinking-caption>span+span{padding-left:5px}.aw-thinking-tasks summary{padding:10px;font-size:9px;flex-wrap:wrap}.aw-thinking-called{font-size:8px;flex-basis:65%}.aw-thinking-tasks li{grid-template-columns:4px 1fr;font-size:9px}.aw-thinking-tasks li p{grid-column:2}.aw-thinking-no-task{padding:9px 11px;font-size:8px}}
@media(prefers-reduced-motion:reduce){.aw-thinking-carousel *,.aw-thinking-carousel *::before,.aw-thinking-carousel *::after{animation:none!important;transition:none!important}.aw-thinking-wheel{transform:none}.aw-thinking-satellite>span{transform:none}}
</style>
