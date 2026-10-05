export type ProjectsDetailKind = 'recruitment' | 'project' | 'competition' | 'activity';
export type EditableResourceKind = ProjectsDetailKind | 'team-post';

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
