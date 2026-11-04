export type DomainAgentId = 'courses' | 'party' | 'competition' | 'flows' | 'research' | 'growth' | 'student-work';
export type AgentId = 'super' | DomainAgentId;

export interface AgentDefinition {
  id: AgentId;
  label: string;
  greeting: string;
}

export const DEFAULT_AGENTS: AgentDefinition[] = [
  { id: 'super', label: 'iWiki 超级助手', greeting: '你好，我是 iWiki 超级助手！你可以直接告诉我想了解什么、查找什么，或者需要完成什么任务。我会协调不同板块的 Agent，为你查找相关信息、整合结果，并提供对应的操作入口。' },
  { id: 'courses', label: '课程资料 Agent', greeting: '你好，我是课程资料 Agent！无论是课件、历年真题，还是某一周的具体教学资料，都可以问我。我会帮你定位到对应的课程和文件，让你快速预览或下载。' },
  { id: 'party', label: '党务 Agent', greeting: '你好，我是党务 Agent！我可以帮你查询培养进度、学时与志愿时长、活动审核状态，也可以引导你补录活动、查看相关记录。你可以直接告诉我想了解什么。' },
  { id: 'competition', label: '竞赛与组队 Agent', greeting: '你好，我是竞赛与组队 Agent！想了解最近有什么科技竞赛、寻找正在招募队友的队伍，或者查看自己的组队报名情况？都可以问我，我会帮你找到相关信息和操作入口。' },
  { id: 'flows', label: '流程与通知 Agent', greeting: '你好，我是流程与通知 Agent！无论是奖助学金等事务的办理流程、最近发布的活动通知，还是往届项目的时间与要求，我都可以帮你查找，让你少走弯路、不错过重要信息。' },
  { id: 'research', label: '科研与项目 Agent', greeting: '你好，我是科研与项目 Agent！如果你想了解学院有哪些科研方向、有哪些导师和课题组，或者正在寻找适合自己的科研项目，可以告诉我你的兴趣，我会帮你查找相关资料。' },
  { id: 'growth', label: '学生成长经验 Agent', greeting: '你好，我是学生成长经验 Agent！这里汇集了学长学姐分享的学习、科研、竞赛、保研和实习等经验。你可以告诉我当前遇到的困惑，我会帮你寻找值得参考的经验与建议。' },
  { id: 'student-work', label: '学生工作知识 Agent', greeting: '你好，我是学生工作知识 Agent！想了解学生组织如何运作、活动怎么策划、工作流程有哪些，或者寻找往届同学留下的工作经验？我可以帮你查找相关资料，为开展学生工作提供参考。' },
];

const SPACE_AGENTS: Array<[string[], AgentId]> = [
  [['课程教学资源库', '课程资料库'], 'courses'],
  [['科研与项目知识空间', '科研与项目'], 'research'],
  [['学生成长经验库'], 'growth'],
  [['学生工作知识空间', '学生工作 / 组织工作知识空间', '学生组织知识空间'], 'student-work'],
];

export function agentForRoute(path: string, hash = '', spaceName = ''): AgentId {
  if (path.startsWith('/party')) return 'party';
  if (path.startsWith('/flows')) return 'flows';
  if (path.startsWith('/growth')) return 'growth';
  if (path.startsWith('/student-work') || path.startsWith('/bluehub')) return 'student-work';
  if (path.startsWith('/research')) return /^#\/(teams|competitions)(?:\/|$|\?)/.test(hash) ? 'competition' : 'research';
  if (path.startsWith('/space/')) {
    for (const [names, agent] of SPACE_AGENTS) if (names.includes(spaceName)) return agent;
  }
  return 'super';
}

export function agentDefinition(id: AgentId | undefined, agents = DEFAULT_AGENTS) {
  return agents.find((agent) => agent.id === id) ?? agents[0]!;
}
