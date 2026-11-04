import type { NavIcon } from './nav-icons';
import { isGrowthExperienceSpace } from './growth-experience';

export const HOME_PATH = '/home';
export type HomeSectionKey = 'research' | 'courses' | 'growth' | 'student-work';

export interface HomeSection {
  key: HomeSectionKey;
  title: string;
  description: string;
  spaceNames: readonly string[];
  icon: NavIcon;
}

export const HOME_SECTIONS: readonly HomeSection[] = [
  {
    key: 'research',
    title: '科研与项目',
    description: '教师、课题组与科研方向',
    spaceNames: ['科研与项目知识空间', '科研与项目'],
    icon: { paths: ['M9 3h6', 'M10 3v6l-5.2 8.5A2.3 2.3 0 0 0 6.8 21h10.4a2.3 2.3 0 0 0 2-3.5L14 9V3', 'M7 15h10'], circles: [{ cx: 10, cy: 18, r: .5 }, { cx: 13, cy: 12, r: .5 }] },
  },
  {
    key: 'courses',
    title: '课程教学资源库',
    description: '课件、实验资料与历年真题',
    spaceNames: ['课程教学资源库', '课程资料库'],
    icon: { paths: ['M12 5v16', 'M12 5C9 3 5 3 3 4v15c3-1 6-1 9 2 3-3 6-3 9-2V4c-2-1-6-1-9 1', 'M6 8h3', 'M15 8h3', 'M6 12h3', 'M15 12h3'] },
  },
  {
    key: 'growth',
    title: '学生成长经验库',
    description: '升学、就业与同学们的经验',
    spaceNames: ['学生成长经验库'],
    icon: { paths: ['M12 21v-8', 'M12 16C6 16 3 12 3 7c6 0 9 3 9 9', 'M12 13c0-6 3-10 9-10 0 6-3 10-9 10', 'M8 21h8'] },
  },
  {
    key: 'student-work',
    title: '学生工作知识空间',
    description: '活动策划、工作流程与组织传承',
    spaceNames: ['学生工作知识空间', '学生工作 / 组织工作知识空间', '学生组织知识空间'],
    icon: { paths: ['M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2', 'M5 7h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z', 'M3 12c5 3 13 3 18 0', 'M10 13v3h4v-3'] },
  },
];

interface HomeSpace {
  id: string;
  name: string;
  visibility: string;
  isPersonal?: boolean;
  isRoot?: boolean;
  parentId?: string | null;
}

/** Only use a unique public root already visible to the current user. Never guess between libraries. */
export function resolveHomeDestination(key: HomeSectionKey, visibleSpaces: readonly HomeSpace[]): string | null {
  if (key === 'research') return '/research';
  if (key === 'growth') return '/growth';
  if (key === 'student-work') return '/student-work';
  const section = HOME_SECTIONS.find((item) => item.key === key);
  if (!section) return null;
  const matches = visibleSpaces.filter((space) =>
    !space.isPersonal && space.visibility === 'public' &&
    (space.isRoot ?? !space.parentId) && section.spaceNames.includes(space.name)
  );
  return matches.length === 1 ? `/space/${encodeURIComponent(matches[0].id)}` : null;
}

/** 军理学习：模块级入口（无对应知识库空间），与四大板块同级展示在侧栏「知识板块」区 */
export const MILITARY_MODULE = {
  key: 'military' as const,
  title: '军理学习',
  description: '刷题练习、资料广场与知识空间',
  route: '/military',
  icon: {
    paths: ['M12 3l7 3v5c0 4.4-3 8.4-7 10-4-1.6-7-5.6-7-10V6l7-3z'],
  } as NavIcon,
};

/** 党务板块：模块级入口（党团组织/活动图谱/成员足迹/审批中心）。 */
export const PARTY_MODULE = {
  key: 'party' as const,
  title: '党务板块',
  description: '党团事务、活动图谱与培养进度',
  route: '/party',
  icon: {
    paths: ['M5 3v18', 'M5 4h13l-2.5 4L18 12H5'],
  } as NavIcon,
};

/** 竞赛与组队板块：模块级入口（竞赛活动/组队广场/我的）。 */
export const COMPETITION_MODULE = {
  key: 'competition' as const,
  title: '竞赛与组队',
  description: '赛事信息、活动通知与组队招募',
  route: '/competition',
  icon: {
    paths: ['M8 4h8v5a4 4 0 0 1-8 0Z', 'M8 5H5v2a3 3 0 0 0 3 3M16 5h3v2a3 3 0 0 1-3 3', 'M12 13v4', 'M9 21h6', 'M10 17h4'],
  } as NavIcon,
};

interface ModuleSpaceProbe {
  id: string;
  name: string;
  isPersonal?: boolean;
  isRoot?: boolean;
  parentId?: string | null;
}

/**
 * 该空间是否属于某个知识板块（而非用户自建的普通知识库）。
 * 用于知识库界面把「板块」与「普通功能」分区展示：板块空间从普通列表中排除。
 * 与 isGrowthExperienceSpace 保持兼容（后者优先认部署配置的空间 ID）。
 */
export function isModuleSpace(space: ModuleSpaceProbe): boolean {
  if (space.isPersonal) return false;
  if (isGrowthExperienceSpace(space as { id: string; name: string })) return true;
  const isRoot = space.isRoot ?? !space.parentId;
  if (!isRoot) return false;
  const name = space.name.trim();
  return HOME_SECTIONS.some((section) => section.spaceNames.includes(name));
}
