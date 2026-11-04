import type { ChatToolDefinition } from '../openai-chat.js';
import type { AgentToolResult, KbHit } from './tools.js';
import type { AgentId, DomainAgentId } from './domains.js';
import { AGENT_DEFINITIONS, DOMAIN_AGENT_IDS } from './domains.js';
import { db } from '../../db/init.js';
import { DEFAULT_ORG_ID } from '../../constants/organization.js';
import { getAccessiblePages, retrieveForQuestion } from '../ai-rag.js';
import { createCourseQueryService } from '../course-resources/query.js';
import { CourseHostAdapter } from '../course-resources/host-adapter.js';
import { listProfessors } from '../research-space/professors.js';
import { listDirections } from '../research-space/directions.js';
import { listProjects, listRecruitments, listTeamPosts } from '../research-space/projects-recruitments-team-posts.js';
import { listCompetitions, listActivities as listResearchActivities } from '../research-space/competitions-activities.js';
import { isResearchAdministrator } from '../research-space/projects-competitions-common.js';
import { listActivities, listSeries } from '../activities/service.js';
import { OrganizationService } from '../organization-work/service.js';
import { FormService } from '../forms/service.js';
import { getAgentPartyCohortStats, getAgentPartyProgress, getAgentPartyRecords } from './party-queries.js';

const MAX_QUERY = 500;
const PAGE = { page: 1, pageSize: 10, limit: 10, offset: 0 };

function queryOf(args: Record<string, unknown>, required = true) {
  const query = String(args.query ?? '').trim();
  if (required && !query) throw new Error('query 不能为空');
  if (query.length > MAX_QUERY) throw new Error(`query 不能超过 ${MAX_QUERY} 字符`);
  return query;
}

function limitOf(args: Record<string, unknown>) {
  const value = Number(args.limit ?? 8);
  return Number.isFinite(value) ? Math.min(20, Math.max(1, Math.floor(value))) : 8;
}

function result(summary: string, data: unknown, kbHits?: KbHit[]): AgentToolResult {
  return { ok: true, summary, data, ...(kbHits ? { kbHits } : {}) };
}

function querySchema(description: string, limit = true) {
  return {
    type: 'object',
    properties: {
      query: { type: 'string', description: '检索关键词或完整问题' },
      ...(limit ? { limit: { type: 'number', description: '每类结果最多返回条数，缺省 8，最大 20' } } : {}),
    },
    required: ['query'],
  };
}

function domainTool(name: string, description: string): ChatToolDefinition {
  return { type: 'function', function: { name, description, parameters: querySchema(description) } };
}

function optionalDomainTool(name: string, description: string): ChatToolDefinition {
  const tool = domainTool(name, description);
  delete (tool.function.parameters as { required?: string[] }).required;
  return tool;
}

export const DELEGATE_AGENT_TOOL = 'delegate_agent';

export function delegateToolDefinition(allowSuper: boolean): ChatToolDefinition {
  const agents = allowSuper ? ['super'] : [...DOMAIN_AGENT_IDS];
  return {
    type: 'function',
    function: {
      name: DELEGATE_AGENT_TOOL,
      description: allowSuper
        ? '本领域检索后仍无结果时，把原始问题交给首页 Super Agent 跨板块查找。不要用于已有充分答案的情况。'
        : '调用一个领域 Agent 完成只读检索或统计。多个领域相关时，在同一轮分别调用本工具以并行执行。task 必须包含用户的原始目标和必要上下文。',
      parameters: {
        type: 'object',
        properties: {
          agent: { type: 'string', enum: agents, description: '要调用的 Agent' },
          task: { type: 'string', description: '交给该 Agent 的完整任务与上下文' },
        },
        required: ['agent', 'task'],
      },
    },
  };
}

const TOOLS: Partial<Record<DomainAgentId, ChatToolDefinition[]>> = {
  courses: [domainTool('search_course_resources', '检索当前用户可见的课程、课件、真题和实验资料，返回真实课程与文档入口')],
  party: [
    optionalDomainTool('get_my_party_progress', '查询本人已审核学时、志愿时、待审数量和当前阶段量化差额'),
    optionalDomainTool('get_party_records', '查询本人或权限范围内成员的活动审核记录；普通成员仅本人，团支书仅本班。可用 query 过滤，targetUserId 仅限权限范围内成员'),
    optionalDomainTool('get_party_cohort_stats', '统计权限范围内入党积极分子的量化达标情况，可用 grade、classId 过滤并按年级和班级汇总'),
  ],
  competition: [
    domainTool('search_competition_and_teams', '检索竞赛、正在招募的组队帖和相关竞赛活动'),
    optionalDomainTool('get_my_team_applications', '查询当前用户发布的组队帖及其已关联报名问卷的真实提交数量；query 可选，不返回无权数据'),
  ],
  flows: [
    domainTool('search_activity_notifications', '检索活动通知、截止时间和同系列活动往届记录'),
    domainTool('search_domain_kb', '检索流程、规章制度和办事说明文档'),
  ],
  research: [
    domainTool('search_research_projects', '检索研究方向、导师、科研项目和导师招募'),
    domainTool('search_domain_kb', '检索科研方向、导师与项目相关文档正文'),
  ],
  growth: [domainTool('search_domain_kb', '检索学习、科研、竞赛、保研、实习等学生成长经验')],
  'student-work': [
    domainTool('search_student_work', '检索当前用户已获成员认证的学生组织策划、流程、注意事项和传承资料'),
    domainTool('search_domain_kb', '检索学生工作知识空间文档'),
  ],
};

export function domainToolDefinitions(agentId: AgentId): ChatToolDefinition[] {
  return agentId === 'super' ? [] : (TOOLS[agentId] ?? []);
}

function pageHref(pageId: string) {
  const row = db.prepare('SELECT space_id FROM pages WHERE id=? AND deleted_at IS NULL').get(pageId) as { space_id: string } | undefined;
  return row ? `/space/${encodeURIComponent(row.space_id)}/page/${encodeURIComponent(pageId)}` : null;
}

async function searchDomainKb(userId: string, agentId: DomainAgentId, args: Record<string, unknown>): Promise<AgentToolResult> {
  const query = queryOf(args);
  const limit = limitOf(args);
  const names = new Set(AGENT_DEFINITIONS[agentId].spaceNames);
  const spaces = db.prepare('SELECT id,name,parent_id FROM spaces').all() as Array<{ id: string; name: string; parent_id: string | null }>;
  const allowedSpaceIds = new Set<string>();
  const pending = spaces.filter((space) => names.has(space.name)).map((space) => space.id);
  for (let id = pending.pop(); id; id = pending.pop()) {
    if (allowedSpaceIds.has(id)) continue;
    allowedSpaceIds.add(id);
    for (const space of spaces) if (space.parent_id === id) pending.push(space.id);
  }
  // 流程规定分散在既有辅导员与制度文档中；结构化通知仍由专门工具限定。
  const accessible = getAccessiblePages(userId).filter((page) => agentId === 'flows' || allowedSpaceIds.has(page.spaceId));
  if (!accessible.length) return result('未找到可访问的领域文档', { items: [], query }, []);
  const retrieved = await retrieveForQuestion(userId, query, {
    scope: 'pages',
    pageIds: accessible.map((page) => page.id),
    searchQuery: query,
  });
  const kbHits: KbHit[] = retrieved.citations.slice(0, limit).map((hit) => ({
    pageId: hit.pageId,
    spaceId: hit.spaceId,
    title: hit.title,
    heading: hit.heading,
    score: hit.score,
    excerpt: hit.excerpt,
  }));
  return result(kbHits.length ? `找到 ${kbHits.length} 个相关文档片段` : '未找到相关文档', {
    query,
    items: kbHits.map((hit) => ({ ...hit, href: pageHref(hit.pageId) })),
  }, kbHits);
}

async function searchCourses(userId: string, args: Record<string, unknown>): Promise<AgentToolResult> {
  const query = queryOf(args);
  const limit = limitOf(args);
  const service = createCourseQueryService({ db, host: new CourseHostAdapter(() => '') });
  const courses: unknown[] = [];
  const resources: unknown[] = [];
  const libraries = db.prepare('SELECT id FROM course_libraries WHERE enabled=1').all() as Array<{ id: string }>;
  for (const library of libraries) {
    try {
      const found = await service.searchLibrary({ userId }, library.id, query);
      courses.push(...found.courses.map((course) => ({
        ...course,
        href: pageHref(course.indexPageId),
      })));
      resources.push(...found.resources.map((resource) => ({
        ...resource,
        href: pageHref(resource.pageId),
      })));
    } catch (error) {
      if (!['NOT_FOUND', 'FORBIDDEN'].includes((error as { code?: string }).code ?? '')) throw error;
    }
  }
  return result(`找到 ${courses.length} 门课程、${resources.length} 份资料`, {
    query,
    courses: courses.slice(0, limit),
    resources: resources.slice(0, limit),
  });
}

async function searchResearch(userId: string, args: Record<string, unknown>): Promise<AgentToolResult> {
  const query = queryOf(args);
  const pagination = { ...PAGE, limit: limitOf(args), pageSize: limitOf(args) };
  const [directions, professors, projects, recruitments] = await Promise.all([
    Promise.resolve().then(() => listDirections({ ...pagination, q: query }, false, db, userId)),
    Promise.resolve().then(() => listProfessors({ ...pagination, q: query }, userId, db)),
    Promise.resolve().then(() => listProjects({ pagination, q: query }, userId, db)),
    Promise.resolve().then(() => listRecruitments({ pagination, q: query }, userId, db)),
  ]);
  return result(`找到 ${directions.total} 个方向、${professors.total} 位导师、${projects.total} 个项目、${recruitments.total} 条招募`, {
    query,
    directions: directions.items.map((item) => ({ id: item.id, name: item.name, summary: item.summary, prerequisites: item.prerequisites, professors: item.professorPreview, href: item.href ?? '/research#/directions' })),
    professors: professors.items.map((item) => ({ id: item.id, name: item.name, title: item.title, profileSummary: item.profileSummary, directions: item.directions, opportunity: item.opportunity, href: item.document.href ?? '/research#/teachers' })),
    projects: projects.items.map((item) => ({ id: item.id, title: item.title, summary: item.summary, status: item.status, startsOn: item.startsOn, endsOn: item.endsOn, professors: item.professors, href: item.href })),
    recruitments: recruitments.items.map((item) => ({ id: item.id, title: item.title, summary: item.summary, requirements: item.requirements, neededRoles: item.neededRoles, deadlineAt: item.deadlineAt, professor: item.professor, href: item.href })),
  });
}

async function searchCompetition(userId: string, args: Record<string, unknown>): Promise<AgentToolResult> {
  const query = queryOf(args);
  const pagination = { ...PAGE, limit: limitOf(args), pageSize: limitOf(args) };
  const [competitions, teams, activities] = await Promise.all([
    Promise.resolve().then(() => listCompetitions({ pagination, q: query }, userId, db)),
    Promise.resolve().then(() => listTeamPosts({ pagination, q: query, status: 'open' }, userId, db)),
    Promise.resolve().then(() => listResearchActivities({ pagination, q: query, upcoming: true }, userId, db)),
  ]);
  const openTeams = teams.items.filter((item) => item.status === 'open');
  return result(`找到 ${competitions.total} 个竞赛、${openTeams.length} 条招募组队帖、${activities.total} 条活动`, {
    query,
    competitions: competitions.items.map((item) => ({ id: item.id, name: item.name, category: item.category, summary: item.summary, typicalSchedule: item.typicalSchedule, details: item.details, officialUrl: item.officialUrl, href: '/research#/competitions' })),
    teams: openTeams.map((item) => ({ id: item.id, title: item.title, summary: item.summary, status: item.status, neededRoles: item.neededRoles, initiatorName: item.initiatorName, expiresAt: item.expiresAt, href: '/research#/teams' })),
    activities: activities.items.map((item) => ({ id: item.id, title: item.title, summary: item.summary, startsAt: item.startsAt, endsAt: item.endsAt, status: item.status, href: item.documentUrl })),
  });
}

async function getTeamApplications(userId: string, args: Record<string, unknown>): Promise<AgentToolResult> {
  const query = queryOf(args, false);
  const admin = isResearchAdministrator(userId, db);
  const posts = db.prepare(`SELECT id,title,status,created_by FROM research_team_posts
    WHERE (?=1 OR created_by=?) AND (?='' OR title LIKE ? OR summary LIKE ?)
    ORDER BY updated_at DESC LIMIT 50`).all(admin ? 1 : 0, userId, query, `%${query}%`, `%${query}%`) as Array<{ id: string; title: string; status: string; created_by: string }>;
  const forms = new FormService(db);
  const items = [];
  for (const post of posts) {
    const linked = db.prepare(`SELECT id,title,status,share_token,owner_id FROM form_forms
      WHERE archived=0 AND business_id=? AND business_type IN ('team-post','research-team-post','team_post')
      ORDER BY updated_at DESC`).all(post.id) as Array<{ id: string; title: string; status: string; share_token: string; owner_id: string }>;
    if (!linked.length) {
      items.push({ ...post, configured: false, notice: '尚未配置关联报名问卷，无法统计申请数' });
      continue;
    }
    for (const form of linked) {
      try {
        forms.detail(form.id, userId);
        const stats = db.prepare('SELECT COUNT(*) AS count,MAX(created_at) AS latestAt FROM form_responses WHERE form_id=?').get(form.id) as { count: number; latestAt: string | null };
        items.push({
          ...post,
          configured: true,
          formId: form.id,
          formTitle: form.title,
          applicationCount: stats.count,
          latestApplicationAt: stats.latestAt,
          href: `/forms/${encodeURIComponent(form.id)}/data`,
          fillHref: form.status === 'collecting' ? `/forms/fill/${encodeURIComponent(form.share_token)}` : null,
        });
      } catch {
        items.push({ ...post, configured: true, accessible: false, notice: '你无权查看该关联问卷的报名数据' });
      }
    }
  }
  return result(`找到 ${items.length} 条组队报名配置`, { items, total: items.length });
}

async function searchFlows(userId: string, args: Record<string, unknown>): Promise<AgentToolResult> {
  const query = queryOf(args);
  const limit = limitOf(args);
  const now = new Date();
  const [activities, series] = await Promise.all([
    Promise.resolve().then(() => listActivities(db, { organizationId: DEFAULT_ORG_ID, userId, q: query, limit, now })),
    Promise.resolve().then(() => listSeries(db, { organizationId: DEFAULT_ORG_ID, userId, q: query, limit, now })),
  ]);
  const withDeadline = <T extends { startsAt: string | null; endsAt: string | null }>(item: T) => {
    const remainingMs = item.endsAt ? Date.parse(item.endsAt) - now.getTime() : null;
    return {
      ...item,
      remainingHours: remainingMs === null ? null : Math.floor(remainingMs / 3600000),
      remainingDays: remainingMs === null ? null : Math.ceil(remainingMs / 86400000),
      deadlineSoon: remainingMs !== null && remainingMs >= 0 && remainingMs <= 7 * 86400000,
    };
  };
  return result(`找到 ${activities.total} 条通知、${series.total} 组往届活动`, {
    query,
    activities: activities.items.map((item) => ({ ...withDeadline(item), href: `/flows/activities/${encodeURIComponent(item.id)}` })),
    series: series.items.map((item) => ({
      ...item,
      editions: item.editions.map((edition) => ({ ...withDeadline(edition), href: `/flows/activities/${encodeURIComponent(edition.id)}` })),
      href: `/flows/series/${encodeURIComponent(item.id)}`,
    })),
  });
}

async function searchStudentWork(userId: string, args: Record<string, unknown>): Promise<AgentToolResult> {
  const query = queryOf(args);
  const limit = limitOf(args);
  const service = new OrganizationService(db);
  service.requireAccess(userId);
  const keyword = query.toLowerCase();
  const items = service.items({}).filter((item) => `${item.title} ${item.body} ${item.section}`.toLowerCase().includes(keyword))
    .slice(0, limit)
    .map((item) => ({
      ...item,
      href: `/student-work?${new URLSearchParams({ section: item.section, itemId: item.id })}`,
    }));
  return result(`找到 ${items.length} 条学生工作资料`, { query, items, total: items.length });
}

export async function executeDomainTool(
  userId: string,
  agentId: DomainAgentId,
  name: string,
  args: Record<string, unknown>,
): Promise<AgentToolResult> {
  try {
    if (name === 'search_domain_kb') return await searchDomainKb(userId, agentId, args);
    if (agentId === 'courses' && name === 'search_course_resources') return await searchCourses(userId, args);
    if (agentId === 'party' && name === 'get_my_party_progress') return result('已查询本人培养进度', getAgentPartyProgress(userId));
    if (agentId === 'party' && name === 'get_party_records') return result('已查询活动审核记录', getAgentPartyRecords(userId, {
      targetUserId: typeof args.targetUserId === 'string' ? args.targetUserId : undefined,
      q: queryOf(args, false),
      limit: limitOf(args),
    }));
    if (agentId === 'party' && name === 'get_party_cohort_stats') return result('已统计权限范围内的培养情况', getAgentPartyCohortStats(userId, {
      grade: typeof args.grade === 'string' ? args.grade : undefined,
      classId: typeof args.classId === 'string' ? args.classId : undefined,
    }));
    if (agentId === 'competition' && name === 'search_competition_and_teams') return await searchCompetition(userId, args);
    if (agentId === 'competition' && name === 'get_my_team_applications') return await getTeamApplications(userId, args);
    if (agentId === 'flows' && name === 'search_activity_notifications') return await searchFlows(userId, args);
    if (agentId === 'research' && name === 'search_research_projects') return await searchResearch(userId, args);
    if (agentId === 'student-work' && name === 'search_student_work') return await searchStudentWork(userId, args);
    return { ok: false, summary: '该 Agent 不支持此工具', data: { error: 'unknown_tool' } };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, summary: message, data: { error: 'domain_tool_failed', message } };
  }
}
