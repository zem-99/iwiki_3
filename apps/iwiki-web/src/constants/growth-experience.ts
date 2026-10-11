export type ExperienceGuideKey = 'study' | 'postgraduate' | 'career' | 'campus';

export interface ExperienceGuideDefinition {
  key: ExperienceGuideKey;
  title: string;
  description: string;
  topics: string[];
  tone: 'blue' | 'green' | 'orange' | 'violet';
  icon: 'study' | 'document' | 'career' | 'growth';
  /** 暂时隐藏前台入口（收录与已发布内容不受影响） */
  hidden?: boolean;
}

export const EXPERIENCE_GUIDES: readonly ExperienceGuideDefinition[] = [
  {
    key: 'study',
    title: '学习经验',
    description: '学习方法、项目协作与复习安排',
    topics: ['学习方法', '课程复习', '项目协作'],
    tone: 'blue',
    icon: 'study',
    hidden: true,
  },
  {
    key: 'postgraduate',
    title: '保研分享',
    description: '从前期准备到申请材料与去向确认',
    topics: ['前期准备', '申请材料', '面试与选择'],
    tone: 'green',
    icon: 'document',
  },
  {
    key: 'career',
    title: '就业启示',
    description: '实习、简历、面试与职业选择',
    topics: ['实习', '简历', '求职与面试'],
    tone: 'orange',
    icon: 'career',
  },
  {
    key: 'campus',
    title: '校园成长',
    description: '校园生活、办事经验与个人成长',
    topics: ['校园生活', '办事指南', '大学规划'],
    tone: 'violet',
    icon: 'growth',
    hidden: true,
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
