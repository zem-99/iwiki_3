export type ExperienceGuideKey = 'study' | 'postgraduate' | 'career' | 'campus';

export interface ExperienceGuideDefinition {
  key: ExperienceGuideKey;
  title: string;
  description: string;
  topics: string[];
  /** 单色线性图标（24 viewBox path），用于专题目录行 */
  icon: { paths: readonly string[] };
}

export const EXPERIENCE_GUIDES: readonly ExperienceGuideDefinition[] = [
  {
    key: 'study',
    title: '学习经验',
    description: '学习方法、项目协作与复习安排',
    topics: ['学习方法', '课程复习', '项目协作'],
    icon: { paths: ['m3 8 9-5 9 5-9 5-9-5Zm4 3.2V16c2.8 2.2 7.2 2.2 10 0v-4.8M21 9v6'] },
  },
  {
    key: 'postgraduate',
    title: '保研分享',
    description: '从前期准备到申请材料与去向确认',
    topics: ['前期准备', '申请材料', '面试与选择'],
    icon: { paths: ['M5 3h14a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z', 'M9 8h6M9 12h6M9 16h4'] },
  },
  {
    key: 'career',
    title: '就业启示',
    description: '实习、简历、面试与职业选择',
    topics: ['实习', '简历', '求职与面试'],
    icon: { paths: ['M3 7h18a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z', 'M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M2 12h20M10 12v2h4v-2'] },
  },
  {
    key: 'campus',
    title: '校园成长',
    description: '校园生活、办事经验与个人成长',
    topics: ['校园生活', '办事指南', '大学规划'],
    icon: { paths: ['M12 21v-9M12 16c-5 0-8-3-8-8 5 0 8 3 8 8Zm0-4c0-5 3-8 8-8 0 5-3 8-8 8Z'] },
  },
] as const;

export const EXPERIENCE_GUIDE_CONFIG_KEY = 'experienceGuideKey';
export const EXPERIENCE_FEATURED_CONFIG_KEY = 'experienceFeatured';
export const EXPERIENCE_TOPIC_CONFIG_KEY = 'experienceTopic';
export const EXPERIENCE_SOURCE_URL_CONFIG_KEY = 'experienceSourceUrl';
export const EXPERIENCE_SOURCE_AUTHOR_CONFIG_KEY = 'experienceSourceAuthor';
export const EXPERIENCE_SOURCE_YEAR_CONFIG_KEY = 'experienceSourceYear';

const DEFAULT_EXPERIENCE_SPACE_NAMES = new Set(['成长经验', '成长经验库', '学生成长经验库']);

/** 优先使用部署配置的稳定空间 ID；未配置时识别约定的模块名称。 */
export function isGrowthExperienceSpace(space: { id: string; name: string } | undefined): boolean {
  if (!space) return false;
  const configuredId = import.meta.env?.VITE_GROWTH_EXPERIENCE_SPACE_ID?.trim();
  if (configuredId) return space.id === configuredId;
  return DEFAULT_EXPERIENCE_SPACE_NAMES.has(space.name.trim());
}
