import { api } from '@/services/api';
import { organizationApi } from '@/services/organization-work/api';
import { HOME_SECTIONS, resolveHomeDestination, type HomeSectionKey } from '@/constants/home-sections';
import { RESEARCH_HOME_INDEX } from '@/constants/research-home-index';
import type { WikiSpace } from '@/stores/wiki';
import type { QaQuestion } from '@/types/qa';

export interface PortalRow { id: string; title: string; to: string; kind: string; date: string }
export interface PortalEntry { label: string; to: string | null }
export interface PortalFeed { rows: PortalRow[]; error: string; notice?: string }
export const portalPageLink = (spaceId: string, pageId: string) => `/space/${encodeURIComponent(spaceId)}/page/${encodeURIComponent(pageId)}`;
export const emptyPortalFeed = (): PortalFeed => ({ rows: [], error: '' });

export function portalEntries(key: HomeSectionKey, courseGrades: Partial<Record<string, string>>): PortalEntry[] {
  if (key === 'research') return [
    { label: '研究方向', to: '/research#/directions' }, { label: '导师', to: '/research#/teachers' },
    { label: '组会橱窗', to: '/research#/meetings' }, { label: '竞赛组队', to: null },
  ];
  if (key === 'courses') return ['大一', '大二', '大三'].map(label => ({ label, to: courseGrades[label] ? `/space/${encodeURIComponent(courseGrades[label]!)}` : null }));
  if (key === 'growth') return [
    { label: '集市精华帖子', to: null }, { label: '保研精选', to: '/growth/postgraduate' },
    { label: '实习工作精选', to: '/growth/career' },
  ];
  return [
    { label: '组织介绍', to: null }, { label: '活动策划', to: '/student-work?section=plans' },
    { label: '工作流程', to: '/student-work?section=methods' }, { label: '换届交接', to: null },
  ];
}

/** Read metadata through existing permission-filtered endpoints. One failed module never hides the others. */
export async function loadPortalFeeds(spaces: readonly WikiSpace[]) {
  const feeds: Record<HomeSectionKey, PortalFeed> = {
    research: { rows: RESEARCH_HOME_INDEX.map(r => ({ ...r, to: `/research#/direction/${r.id}`, kind: '方向', date: '' })), error: '' },
    courses: emptyPortalFeed(), growth: emptyPortalFeed(), 'student-work': emptyPortalFeed(),
  };
  let courseGrades: Partial<Record<string, string>> = {};
  let questions: QaQuestion[] = [];
  let questionError = '';
  const rootFor = (key: HomeSectionKey) => {
    const definition = HOME_SECTIONS.find(s => s.key === key)!;
    const matches = spaces.filter(s => !s.isPersonal && s.visibility === 'public' && (s.isRoot ?? !s.parentId) && definition.spaceNames.includes(s.name));
    return matches.length === 1 ? matches[0] : undefined;
  };
  const documents = async (key: 'courses' | 'growth') => {
    const root = rootFor(key);
    if (!root) return;
    const response = await api.listSpaceDocuments(root.id, { sort: 'updated', published: 'published', limit: 8 });
    feeds[key].rows = response.documents.filter(p => p.published).slice(0, 8).map(p => ({
      id: p.id, title: p.title || '无标题文档', to: portalPageLink(p.spaceId, p.id), kind: key === 'courses' ? '资料' : '经验', date: p.updatedAt,
    }));
  };
  const jobs = [
    documents('courses').catch(() => { feeds.courses.error = '课程资料暂时无法加载'; }),
    documents('growth').catch(() => { feeds.growth.error = '成长经验暂时无法加载'; }),
    (async () => {
      const destination = resolveHomeDestination('courses', spaces);
      if (!destination) return;
      const root = rootFor('courses')!;
      const context = await api.getCourseContext(root.id);
      if (context.library?.enabled && context.library.rootSpaceId === root.id) courseGrades = context.library.gradeSpaceIds;
    })().catch(() => { /* Tags stay unavailable if the library is not configured. */ }),
    (async () => {
      const access = await organizationApi.access();
      if (!access.allowed) { feeds['student-work'].notice = '完成成员认证后可查看组织内容'; return; }
      const lists = await Promise.allSettled(['plans', 'methods'].map(section => organizationApi.items({ section: section as 'plans' | 'methods' })));
      feeds['student-work'].rows = lists.flatMap(result => result.status === 'fulfilled' ? result.value : []).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 8).map(item => ({
        id: item.id, title: item.title, to: `/student-work?${new URLSearchParams({ section: item.section, itemId: item.id })}`, kind: item.section === 'plans' ? '策划' : '流程', date: item.updatedAt,
      }));
      if (lists.some(result => result.status === 'rejected')) feeds['student-work'].error = '部分学生组织内容暂时无法加载';
    })().catch(() => { feeds['student-work'].error = '学生组织内容暂时无法加载'; }),
    (async () => { questions = (await api.getQaQuestions({ limit: 4, offset: 0 })).questions; })().catch(() => { questionError = '知识问答暂时无法加载'; }),
  ];
  await Promise.all(jobs);
  // Topic pages exist independently of a growth library; these are navigation entries, without invented dates.
  if (!feeds.growth.rows.length && !feeds.growth.error) feeds.growth.rows = [
    { id: 'postgraduate', title: '保研：从准备到去向选择', to: '/growth/postgraduate', kind: '升学', date: '' },
    { id: 'career', title: '实习与求职经验', to: '/growth/career', kind: '求职', date: '' },
  ];
  const maintenance = Object.values(feeds).flatMap(feed => feed.rows).filter(row => row.date).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 4);
  return { feeds, courseGrades, questions, questionError, maintenance };
}
