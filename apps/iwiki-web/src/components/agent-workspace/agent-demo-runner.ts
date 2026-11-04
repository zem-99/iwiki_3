import { agentById, RESOURCES } from './catalog.js';
import type { AgentId, DemoClock, DemoEvent, Mode, Plan } from './types.js';

export function makePlan(query: string, mode: Mode, selected?: AgentId): Plan {
  const fraud = /反诈|情景剧/.test(query);
  const ai = /AI|人工智能|机器学习|科研入门|科研项目|科研.*比赛/i.test(query);
  const domains: AgentId[] = [];
  if (/课程|PPT|真题|复习|数据结构|Python|教学|试卷/i.test(query)) domains.push('courses');
  if (/科研|导师|课题|研究|项目|竞赛|比赛|组队|招募/.test(query)) domains.push('research');
  if (/保研|实习|经验|成长|奖|流程|通知|申报|截止|办事|联系导师/.test(query)) domains.push('growth');
  if (/组织|策划|党务|入党|积极分子|培养记录|迎新|传承/.test(query)) domains.push('organization');
  let agents: AgentId[] = fraud ? ['research', 'growth'] : ai ? ['research', 'courses', 'growth'] : [...new Set(domains)];
  const outOfScope = mode === 'single' && (!selected || (agents.length > 0 && !agents.includes(selected)));
  if (mode === 'single') agents = selected && !outOfScope ? [selected] : [];
  const tasks: Plan['tasks'] = {
    research: fraud ? '在科技竞赛资料中查找反诈情景剧比赛' : '查找 AI 研究方向、导师入口与科研项目及组队机会',
    courses: /真题|试卷/.test(query) ? '按课程名称检索数据结构历年真题与复习资料' : '检索 Python、数据结构与 AI 基础课程资源',
    growth: fraud ? '跨知识空间查找活动通知与举办时间' : /奖|申报/.test(query) ? '查找奖助学金申报经验与流程说明' : '检索成长经验、往届通知与入门实践建议',
    organization: /党|培养/.test(query) ? '整理党务知识与积极分子培养记录示例' : '整理活动策划、组织工作流程与经验传承资料',
  };
  const results = agents.flatMap(id => {
    if (fraud) return id === 'growth' ? [RESOURCES.growth[1]!] : [];
    if (id === 'courses') return [RESOURCES.courses[/真题|试卷/.test(query) ? 1 : 0]!];
    if (id === 'growth') return [RESOURCES.growth[0]!];
    if (id === 'organization') return [RESOURCES.organization[/党|培养/.test(query) ? 1 : 0]!];
    return RESOURCES.research;
  });
  let title = ai ? '你的 AI 科研入门路线' : fraud ? '一次跨知识空间的通知检索' : agents.length === 1 ? `${agentById(agents[0]!).short} · 检索结果` : '把线索，连接成下一步';
  let answer: string;
  if (outOfScope) {
    title = '这个问题，适合交给更多伙伴';
    answer = `## ${title}\n\n这个问题超出了当前专属 Agent 的职责。建议切换到 **多 Agent 协作**，由 iWiki 超级助手安排合适的领域。\n\n本次没有调用其他 Agent。你也可以选择左侧对应的专属 Agent 后重新发送。`;
  } else if (!agents.length) {
    answer = '## 让我们先找到方向\n\n你可以告诉我课程名称、科研兴趣、成长困惑或组织工作需求。也可以点击下方的演示问题，看看不同 Agent 如何协作。\n\n**这次还没有调度业务 Agent**，补充一点线索就可以继续。';
  } else if (fraud && mode === 'multi') {
    answer = `## ${title}\n\n科研与项目 Agent 在科技竞赛资料中**没有直接找到**对应信息，因此我继续协调学生成长经验 Agent，在活动通知中找到了模拟记录。\n\n### 演示通知中的活动安排\n- 举办时间：**12 月 12 日 14:00**\n- 活动地点：学生活动中心\n- 报名截止：12 月 5 日\n\n**以上日期与地点全部为虚构演示信息，并非学院官方通知。** 点击下方通知卡片查看演示预览。`;
  } else if (ai && mode === 'multi') {
    answer = `## ${title}\n\n我协调了**科研与项目、课程资料、学生成长经验**三个 Agent，从研究方向、基础课程和学长学姐经验三个方面，整理了一条循序渐进的路线。\n\n### 01 · 先找到一个感兴趣的问题\n了解 AI 研究方向，选择视觉、语言或机器学习中的一个小问题，再带着兴趣去了解导师与课题组。\n\n### 02 · 用两周补上基础\n从 Python、数据结构和数据处理开始。每学一个知识点，就用一个小练习检验理解。\n\n### 03 · 让第一个项目足够小\n复现一个基础模型，写清楚目标、数据与结果，再寻找项目伙伴和适合新手的竞赛。\n\n### 04 · 借鉴走过这条路的人\n先整理一页自我介绍与问题清单，再联系导师。把每周的学习记录留下，逐渐积累自己的作品。\n\n**下一步建议：** 先选一个你最感兴趣的方向，我可以继续帮你拆解第一周的安排。\n\n*以下资料均为模拟数据，仅用于展示交互。*`;
  } else {
    const name = agents.map(id => agentById(id).short).join('、');
    const content = agents.includes('courses') ? '先从资料索引开始，按知识点查看课程资源；完成一组练习后整理错题，再回到对应 PPT 查缺补漏。' : agents.includes('organization') ? '建议按“明确目标 → 安排分工 → 确认时间节点 → 执行与记录 → 复盘归档”的顺序推进。涉及正式组织业务时，以实际工作要求为准。' : agents.includes('growth') ? '先明确目标和时间安排，再参考往届经验整理准备清单。经验是参考，实际申报和通知要求请以正式信息为准。' : '先选择研究方向，再了解相关导师与课题组。用一个小型实践验证兴趣，再考虑科研项目、科技竞赛或组队机会。';
    answer = `## ${title}\n\n已由 **${name} Agent** 完成本次模拟检索。\n\n### 可以这样开始\n${content}\n\n### 推荐线索\n${results.map(r => `- **${r.title}**：${r.description}`).join('\n')}\n\n你可以查看下方资料预览，或继续告诉我更具体的目标。\n\n*本回答及资料均为模拟示例，不代表真实检索结果。*`;
  }
  return { agents, title, answer, results, fallback: fraud && mode === 'multi', tasks };
}

// The UI only consumes typed events. A future SSE transport can implement this same boundary.
// No network, storage, random routing, or shared mutable session state.
export function startDemo(query: string, emit: (event: DemoEvent) => void, options: { mode: Mode; agent?: AgentId; failAgent?: AgentId; clock?: DemoClock }) {
  const clock = options.clock ?? { setTimeout: (fn: () => void, delay: number) => globalThis.setTimeout(fn, delay), clearTimeout: (id: unknown) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>) };
  const timers = new Set<unknown>(); let ended = false;
  const plan = makePlan(query, options.mode, options.agent);
  const schedule = (at: number, event: DemoEvent) => {
    const id = clock.setTimeout(() => { timers.delete(id); if (!ended) { emit(event); if (event.type === 'run.completed') ended = true; } }, at);
    timers.add(id);
  };
  schedule(0, { type: 'run.started', text: '接收用户需求，正在分析问题涉及的知识领域' });
  schedule(750, { type: 'plan.created', plan, text: plan.agents.length ? `完成任务拆解，${plan.fallback ? '先从科技竞赛资料开始检索' : `安排 ${plan.agents.length} 个领域 Agent`}` : '当前不调度业务 Agent，先澄清问题或职责范围' });
  let finish = 1600;
  plan.agents.forEach((agent, index) => {
    const start = plan.fallback && index === 1 ? 4400 : 1300 + index * 120;
    const end = start + 2600 + index * 550;
    finish = Math.max(finish, end + 800);
    schedule(start, { type: 'task.dispatched', agent, text: plan.tasks[agent]! });
    schedule(start + 300, { type: 'agent.started', agent, text: '已接收任务，正在检索演示知识空间' });
    schedule(start + 1100, { type: 'agent.progress', agent, text: '正在核对相关资料，整理可用线索' });
    if (options.failAgent === agent) schedule(end, { type: 'agent.failed', agent, text: '模拟检索服务暂时不可用，可点击重试恢复' });
    else if (plan.fallback && agent === 'research') schedule(end, { type: 'agent.empty', agent, text: '科技竞赛资料中未找到；继续向成长经验 Agent 查询活动通知' });
    else {
      const results = plan.results.filter(r => r.agent === agent);
      schedule(end, { type: 'agent.completed', agent, results, text: `返回 ${results.length} 条演示资料，已整理结果摘要` });
    }
  });
  const results = plan.results.filter(r => r.agent !== options.failAgent);
  const answer = options.failAgent && plan.agents.includes(options.failAgent)
    ? `## 部分任务需要重试\n\n**${agentById(options.failAgent).name}** 的模拟检索暂时失败。${results.length ? `其余 Agent 已返回 ${results.length} 条演示资料，见下方卡片。` : '本次没有可用资料，不会生成成功的检索结果。'}\n\n点击 **重试任务** 可重新执行。这是可恢复的前端失败演示。`
    : plan.answer;
  schedule(finish, { type: 'synthesis.started', text: '整合已返回的资料，去重并生成结构化回答', results });
  const chunks = answer.match(/[\s\S]{1,9}/g) ?? [];
  chunks.forEach((text, i) => schedule(finish + 500 + i * 25, { type: 'answer.delta', text }));
  schedule(finish + 550 + chunks.length * 25, { type: 'run.completed', text: '回答生成完成，可以继续追问' });
  return { plan, cancel(silent = false) { if (ended) return; ended = true; timers.forEach(id => clock.clearTimeout(id)); timers.clear(); if (!silent) emit({ type: 'run.cancelled', text: '任务已中止，模拟执行已停止' }); } };
}
