export type ProjectsDetailKind = 'recruitment' | 'project' | 'competition' | 'activity';
export type EditableResourceKind = ProjectsDetailKind | 'team-post';
export type ProjectsHubSection = 'catalog' | 'activities' | 'teams' | 'professor-projects';

export const projectsHubEntries: Array<{ id: ProjectsHubSection; path: string; icon: string; title: string; description: string }> = [
  { id: 'catalog', path: '/research/projects/catalog', icon: '▤', title: '竞赛列表', description: '查看完整竞赛目录、级别、奖励与上一届举办时间。' },
  { id: 'activities', path: '/research/projects/activities', icon: '◷', title: '竞赛 / 活动', description: '浏览近期发布的竞赛、活动与讲座信息。' },
  { id: 'teams', path: '/research/projects/teams', icon: '⌘', title: '组队广场', description: '发布组队需求，寻找合适的合作伙伴。' },
  { id: 'professor-projects', path: '/research/projects/professor-projects', icon: '◇', title: '导师项目', description: '了解导师项目与当前招募机会。' },
];

export function documentLink(url: string | null | undefined): string | null {
  return typeof url === 'string' && url.startsWith('/space/') ? url : null;
}

export function teamSourceLabel(type: string): string {
  return ({ CATALOG_COMPETITION: '竞赛目录', ACTIVITY_POST: '竞赛 / 活动', competition: '竞赛组队', project: '项目组队', other: '自由组队' } as Record<string,string>)[type] ?? '其他组队';
}

export function groupedCatalogAwards<T extends { awards: Array<unknown> }>(group: T): Array<{ award: unknown; first: boolean; rowSpan: number }> {
  return group.awards.map((award, index) => ({ award, first: index === 0, rowSpan: group.awards.length }));
}

const detailSegments: Record<ProjectsDetailKind, string> = {
  recruitment: 'recruitments',
  project: 'projects',
  competition: 'competitions',
  activity: 'activities',
};

const labels: Record<string, string> = {
  active: '进行中',
  planned: '筹备中',
  completed: '已完成',
  published: '报名中',
  draft: '草稿',
  ended: '已结束',
  cancelled: '已取消',
  open: '招募中',
  closed: '已满员',
  withdrawn: '已撤回',
};

export function projectsDetailPath(kind: ProjectsDetailKind, id: string): string {
  return `/research/${detailSegments[kind]}/${encodeURIComponent(id)}`;
}

export function projectsStatusLabel(status: string): string {
  return labels[status] ?? status;
}

export function canShowEditAction(kind: EditableResourceKind, isAdmin: boolean, serverCanEdit = false): boolean {
  if (kind === 'recruitment' || kind === 'team-post') return serverCanEdit;
  return isAdmin;
}
