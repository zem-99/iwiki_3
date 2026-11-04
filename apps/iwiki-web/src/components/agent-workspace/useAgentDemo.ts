import { computed, onBeforeUnmount, reactive, ref } from 'vue';
import { AGENTS, agentById } from './catalog';
import { startDemo } from './agent-demo-runner';
import type { AgentId, DemoEvent, Message, Mode, Task, TimelineEntry } from './types';
const freshTask = (): Task => ({ status: 'idle', task: '', progress: '等待你的第一个问题', count: 0, summary: '' });
export function useAgentDemo() {
  const mode = ref<Mode>('multi'); const selected = ref<AgentId>(); const inspected = ref<AgentId>();
  const messages = ref<Message[]>([]); const timeline = ref<TimelineEntry[]>([]);
  const tasks = reactive(Object.fromEntries(AGENTS.map(a => [a.id, freshTask()])) as Record<AgentId, Task>);
  const busy = ref(false); const phase = ref('等待你的探索'); const runMode = ref<Mode>('multi');
  const injectFailure = ref(false); const superState = ref('idle'); let serial = 0;
  let runner: ReturnType<typeof startDemo> | undefined;
  const canSend = computed(() => !busy.value && (mode.value === 'multi' || !!selected.value));
  const activeCount = computed(() => AGENTS.filter(a => !['idle', 'unused'].includes(tasks[a.id].status)).length);
  const doneCount = computed(() => AGENTS.filter(a => ['returned', 'empty', 'failed'].includes(tasks[a.id].status)).length);
  function send(query: string, retry?: { mode: Mode; agent?: AgentId }) {
    query = query.trim(); if (!query || busy.value || (!retry && !canSend.value)) return false;
    runner?.cancel(true); timeline.value = []; busy.value = true; superState.value = 'analyzing';
    for (const a of AGENTS) Object.assign(tasks[a.id], freshTask(), { status: 'unused' });
    const chosenMode = retry?.mode ?? mode.value; const chosenAgent = retry?.agent ?? selected.value;
    runMode.value = chosenMode;
    messages.value.push({ id: ++serial, role: 'user', text: query, label: '你', results: [] });
    const reply = reactive<Message>({ id: ++serial, role: 'assistant', text: '', label: chosenMode === 'multi' ? 'iWiki 超级助手' : agentById(chosenAgent!).name, results: [], state: 'running', query, mode: chosenMode, agent: chosenAgent });
    messages.value.push(reply);
    function event(e: DemoEvent) {
      if (e.type !== 'answer.delta') timeline.value.push({ id: ++serial, time: new Date().toLocaleTimeString('zh-CN', { hour12: false }), text: e.text, agent: 'agent' in e ? e.agent : undefined, type: e.type });
      if ('agent' in e) {
        const task = tasks[e.agent]; task.progress = e.text;
        if (e.type === 'task.dispatched') { task.status = 'queued'; task.task = e.text; }
        if (e.type === 'agent.started' || e.type === 'agent.progress') task.status = 'searching';
        if (e.type === 'agent.completed') { task.status = 'returned'; task.count = e.results.length; task.summary = e.results.map(r => r.title).join('；'); }
        if (e.type === 'agent.empty') { task.status = 'empty'; task.summary = e.text; }
        if (e.type === 'agent.failed') { task.status = 'failed'; reply.failed = true; }
      }
      switch (e.type) {
        case 'run.started': phase.value = '正在分析你的需求'; break;
        case 'plan.created': reply.plan = e.plan; phase.value = e.text; superState.value = 'dispatching'; break;
        case 'agent.started': phase.value = '领域 Agent 正在并行检索'; break;
        case 'agent.empty': phase.value = '正在跨知识空间继续探索'; break;
        case 'synthesis.started': reply.results = e.results; phase.value = '正在整合结果'; superState.value = 'synthesizing'; break;
        case 'answer.delta': reply.text += e.text; phase.value = '正在生成回答'; break;
        case 'run.completed': busy.value = false; reply.state = 'completed'; phase.value = reply.failed ? '部分任务失败，可重试' : '本次探索已完成'; superState.value = 'completed'; break;
        case 'run.cancelled': busy.value = false; reply.state = 'cancelled'; phase.value = '任务已中止'; superState.value = 'cancelled'; if (!reply.text) reply.text = '任务已中止。你可以调整问题，再开始一次探索。'; for (const a of AGENTS) if (['queued', 'searching'].includes(tasks[a.id].status)) tasks[a.id].status = 'cancelled'; break;
      }
    }
    runner = startDemo(query, event, { mode: chosenMode, agent: chosenAgent, failAgent: injectFailure.value ? (chosenMode === 'single' ? chosenAgent : 'courses') : undefined });
    injectFailure.value = false; return true;
  }
  function reset() { runner?.cancel(true); busy.value = false; messages.value = []; timeline.value = []; phase.value = '等待你的探索'; superState.value = 'idle'; injectFailure.value = false; for (const a of AGENTS) Object.assign(tasks[a.id], freshTask()); }
  function pick(id: AgentId) { inspected.value = id; if (mode.value === 'single') selected.value = id; }
  onBeforeUnmount(() => { runner?.cancel(true); });
  return { mode, selected, inspected, messages, timeline, tasks, busy, phase, superState, runMode, injectFailure, canSend, activeCount, doneCount, send, pick, reset, stop: () => runner?.cancel() };
}
