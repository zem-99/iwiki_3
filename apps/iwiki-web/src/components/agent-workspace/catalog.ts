import type { Agent, AgentId, Resource, Status } from './types.js';
export const AGENTS: Agent[] = [
  { id: 'courses', name: '课程资料 Agent', short: '课程资料', en: 'COURSE RESOURCES', color: '#4589ff', icon: 'book', description: '把知识的起点，为你准备好', capabilities: ['课程 PPT', '历年真题', '复习资料', '教学资源'], welcome: '你好，我是课程资料 Agent！告诉我课程名称或学习目标，我会为你查找课程 PPT、历年真题、复习资料和教学资源。', prompts: ['帮我找数据结构的历年真题。', '有没有 Python 入门课程资料？'] },
  { id: 'research', name: '科研与项目 Agent', short: '科研与项目', en: 'RESEARCH & PROJECTS', color: '#a48aff', icon: 'atom', description: '从一个想法，走向第一次探索', capabilities: ['学院导师', '研究方向', '课题组信息', '科研项目', '科技竞赛', '组队与招募'], welcome: '你好，我是科研与项目 Agent！如果你想了解学院有哪些科研方向、有哪些导师和课题组，或者正在寻找适合自己的科研项目，可以告诉我你的兴趣，我会帮你查找相关资料。', prompts: ['想了解 AI 方向的导师和课题组。', '有什么适合新手的科技竞赛？'] },
  { id: 'growth', name: '学生成长经验 Agent', short: '学生成长经验', en: 'GROWTH & EXPERIENCE', color: '#22bda7', icon: 'sprout', description: '让走过的路，成为你的路标', capabilities: ['保研经验', '实习经验', '学习成长', '奖助学金', '办事流程', '活动与申报通知', '往届经验'], welcome: '你好，我是学生成长经验 Agent！从学习、保研和实习经验，到奖助学金、学院办事流程与活动通知，我会陪你找到下一步的方向。', prompts: ['联系导师之前应该准备什么？', '奖学金申报需要准备哪些材料？'] },
  { id: 'organization', name: '学生组织 Agent', short: '学生组织', en: 'STUDENT ORGANIZATIONS', color: '#eea14c', icon: 'people', description: '让组织协作，有经验可循', capabilities: ['学生组织知识', '活动策划', '组织工作流程', '工作经验传承', '党务知识', '积极分子培养记录'], welcome: '你好，我是学生组织 Agent！我可以帮你了解学生组织知识、策划活动、梳理组织工作流程、查找党务知识与培养记录相关业务。', prompts: ['帮我整理一份迎新活动策划清单。', '入党积极分子培养记录如何整理？'] },
];
export const agentById = (id: AgentId) => AGENTS.find(a => a.id === id)!;
export const STATUS_LABEL: Record<Status, string> = { idle: '待命', unused: '未调用', queued: '等待调度', searching: '检索中', returned: '已返回', empty: '未找到', failed: '执行失败', cancelled: '已中止' };
export const SUPER_WELCOME = '你好，我是 iWiki 超级助手！你可以直接告诉我想了解什么、查找什么，或者需要完成什么任务。我会协调不同领域的 Agent，为你查找信息、整合结果，并提供对应的操作入口。';
export const SCENARIOS = [
  { tag: '跨领域探索', title: '从零开始，走进 AI 科研', description: '研究方向 × 基础课程 × 成长经验', icon: 'atom', prompt: '我是大一的，最近想尝试做点 AI 相关的科研项目，也想参加一些比赛，但是不知道从哪里开始。你来帮我想想办法。' },
  { tag: '智能跨域检索', title: '反诈情景剧比赛什么时候举办？', description: '看看 Agent 如何接力找到通知', icon: 'search', prompt: '反诈情景剧比赛什么时候举办？' },
  { tag: '精准单域查询', title: '找到数据结构的历年真题', description: '只调度需要的 Agent，直达资料', icon: 'book', prompt: '帮我找数据结构的历年真题。' },
];
const r = (id: string, title: string, description: string, agent: AgentId, kind: string, body: string): Resource => ({ id, title, description, agent, kind, body });
export const RESOURCES = {
  research: [r('direction', '探索 AI：从方向到课题', '机器学习、计算机视觉与自然语言处理，找到感兴趣的问题。', 'research', '方向指南', '【模拟资料】先了解机器学习、视觉与语言方向的典型问题。选择一个小而具体的主题，阅读入门材料并复现简单实验。此处不代表学院真实研究方向或导师安排。'), r('team', '第一次项目：找一个同行者', '从小型开源项目开始，了解竞赛、项目与组队的准备路径。', 'research', '项目与组队', '【模拟资料】示例项目：图像分类入门、校园知识检索原型。组队前明确目标、分工与每周可投入时间。没有真实项目招募或报名链接。')],
  courses: [r('python', 'Python 与 AI 基础学习包', 'Python 基础、数据处理、机器学习的第一份学习清单。', 'courses', '课程资料', '【模拟资料】第 1 周：Python 语法与数组；第 2 周：数据预处理与可视化；第 3 周：完成一个分类实验。示例 PPT 和练习文件为展示占位，不提供真实下载。'), r('exam', '数据结构 · 历年真题索引', '按树、图、排序与查找整理的模拟真题目录。', 'courses', '历年真题', '【模拟资料】资料目录示例：树与二叉树、图的遍历、最短路径、排序与查找。可以先限时练习，再结合错题查阅课程 PPT。本 Demo 不包含真实试卷。')],
  growth: [r('experience', '学长学姐的第一次科研', '怎么联系导师、读论文、准备第一次组会。', 'growth', '成长经验', '【模拟资料】先用一页纸介绍你的兴趣、已学课程与做过的练习；联系导师时说明希望了解的问题和可投入时间；第一次交流带上具体问题。本文是虚构经验示例。'), r('notice', '反诈情景剧比赛 · 通知示例', '演示日期：12 月 12 日 14:00；演示地点：学生活动中心。', 'growth', '活动通知', '【纯演示通知，非官方信息】模拟活动时间：12 月 12 日 14:00；模拟地点：学生活动中心；模拟报名截止：12 月 5 日。日期、地点与报名安排均为虚构，不应作为实际活动依据。')],
  organization: [r('event', '一场活动，从策划到复盘', '目标、分工、时间节点与风险预案，一份可讨论的框架。', 'organization', '活动策划', '【模拟资料】策划清单：确定目标与参与对象 → 明确负责人和物料 → 确认场地与时间 → 制定应急预案 → 现场执行 → 复盘归档。此处为演示模板。'), r('party', '培养记录 · 整理清单', '按阶段整理学习、实践与谈话记录的演示模板。', 'organization', '党务知识', '【模拟资料】以实际组织要求为准。本占位清单仅展示记录分类：学习记录、实践记录、谈话记录与阶段总结，不构成正式填报要求。')],
};
