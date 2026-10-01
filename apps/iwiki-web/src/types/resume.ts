/**
 * 简历数据结构：对齐 Auto_Typst_Resume_Template 的组织方式。
 *
 * 模板里是 resume_section / resume_item / resume_desc 三种指令，这里一一对应：
 *   - item   → resume_item(机构, 学位, 专业, 时间)
 *   - desc   → resume_desc(标签, 内容)，渲染成「标签：内容」的条目
 *   - bullet → 自由条目（如 Publications 里的论文条目）
 * 分区顺序、分区名都由用户决定，不再写死「教育 / 实习 / 项目 / 技能」四块。
 */

import type { ResumeIconKey } from '@/assets/resume-icons';

export type ResumeTemplate = 'single' | 'double' | 'academic';
export type ResumeContactKind = 'home' | 'email' | 'phone' | 'github' | 'linkedin' | 'weixin' | 'link';

export interface ResumeContact {
  id: string;
  kind: ResumeContactKind;
  /** 展示文本 */
  text: string;
  /** 可点击地址；留空则只显示文本 */
  href?: string;
}

export type ResumeItemType = 'item' | 'desc' | 'bullet';

export interface ResumeEntry {
  id: string;
  type: ResumeItemType;
  /** item=机构/项目名；desc=标签；bullet 未用 */
  title?: string;
  /** item=学位/角色（右对齐） */
  subtitle?: string;
  /** item=专业/方向（左列第二行） */
  detail?: string;
  /** item=时间（右对齐） */
  period?: string;
  /** desc=内容；bullet=整条内容 */
  text?: string;
}

export interface ResumeSection {
  id: string;
  title: string;
  items: ResumeEntry[];
}

export interface ResumeConfig {
  version: 2;
  template: ResumeTemplate;
  /** photoUrl：抬头右上角照片；留空则不显示 */
  profile: { name: string; photoUrl?: string };
  contacts: ResumeContact[];
  sections: ResumeSection[];
}

export const CONTACT_KINDS: { kind: ResumeContactKind; label: string }[] = [
  { kind: 'home', label: '个人主页' },
  { kind: 'email', label: '邮箱' },
  { kind: 'phone', label: '电话' },
  { kind: 'github', label: 'GitHub' },
  { kind: 'linkedin', label: '领英' },
  { kind: 'weixin', label: '微信' },
  { kind: 'link', label: '其他链接' },
];

/** 联系方式类型 → 图标（Font Awesome 那套 + 通用链接） */
export const CONTACT_ICON_KEY: Record<ResumeContactKind, ResumeIconKey> = {
  home: 'home',
  email: 'envelope',
  phone: 'phone',
  github: 'github',
  linkedin: 'linkedin',
  weixin: 'weixin',
  link: 'link',
};

export function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function emptyResume(): ResumeConfig {
  return {
    version: 2,
    template: 'single',
    profile: { name: '' },
    contacts: [],
    sections: [
      { id: newId('sec'), title: 'Education', items: [emptyEntry('item')] },
    ],
  };
}

export function emptyEntry(type: ResumeItemType): ResumeEntry {
  return { id: newId('item'), type, title: '', subtitle: '', detail: '', period: '', text: '' };
}

/** 旧版（教育/实习/项目/技能四块）转成新结构，避免已建简历的内容丢失 */
function migrateV1(raw: Record<string, unknown>): ResumeConfig {
  const profile = (raw.profile && typeof raw.profile === 'object' ? raw.profile : {}) as Record<string, unknown>;
  const contacts: ResumeContact[] = [];
  const push = (kind: ResumeContactKind, value: unknown) => {
    const text = typeof value === 'string' ? value.trim() : '';
    if (text) contacts.push({ id: newId('c'), kind, text });
  };
  push('email', profile.email);
  push('phone', profile.phone);
  push('home', profile.website);
  push('link', profile.location);

  const toEntries = (value: unknown, type: ResumeItemType): ResumeEntry[] =>
    Array.isArray(value)
      ? (value as Record<string, unknown>[])
          .map((entry) => ({
            id: newId('item'),
            type,
            title: String(entry.title ?? ''),
            subtitle: String(entry.subtitle ?? ''),
            detail: '',
            period: String(entry.period ?? ''),
            text: String(entry.description ?? ''),
          }))
          .filter((entry) => entry.title || entry.text)
      : [];

  const sections: ResumeSection[] = [
    { id: newId('sec'), title: 'Education', items: toEntries(raw.education, 'item') },
    { id: newId('sec'), title: 'Experience', items: toEntries(raw.experience, 'item') },
    { id: newId('sec'), title: 'Selected Projects', items: toEntries(raw.projects, 'item') },
  ].filter((section) => section.items.length);

  const skills = Array.isArray(raw.skills) ? (raw.skills as Record<string, unknown>[]) : [];
  if (skills.length) {
    sections.push({
      id: newId('sec'),
      title: 'Skills and Interests',
      items: skills.map((skill) => ({
        id: newId('item'),
        type: 'desc' as const,
        title: String(skill.name ?? ''),
        text: Array.isArray(skill.items) ? (skill.items as unknown[]).map(String).join('、') : '',
      })),
    });
  }
  if (!sections.length) sections.push({ id: newId('sec'), title: 'Education', items: [emptyEntry('item')] });

  const template = raw.template === 'double' || raw.template === 'academic' ? raw.template : 'single';
  return {
    version: 2,
    template,
    profile: {
      name: String(profile.name ?? ''),
      ...(profile.photoUrl ? { photoUrl: String(profile.photoUrl) } : {}),
    },
    contacts,
    sections,
  };
}

/** 解析任意来源的配置：非法结构回退为空模板，不静默丢内容 */
export function parseResumeConfig(raw: Record<string, unknown> | undefined): ResumeConfig {
  const value = raw ?? {};
  if (value.version !== 2) return migrateV1(value);

  const contacts = Array.isArray(value.contacts)
    ? (value.contacts as Record<string, unknown>[]).slice(0, 12).map((contact) => ({
        id: String(contact.id ?? newId('c')),
        kind: (CONTACT_KINDS.some((item) => item.kind === contact.kind) ? contact.kind : 'link') as ResumeContactKind,
        text: String(contact.text ?? '').slice(0, 120),
        href: contact.href ? String(contact.href).slice(0, 300) : undefined,
      }))
    : [];

  const sections = Array.isArray(value.sections)
    ? (value.sections as Record<string, unknown>[]).slice(0, 20).map((section) => ({
        id: String(section.id ?? newId('sec')),
        title: String(section.title ?? '').slice(0, 80),
        items: Array.isArray(section.items)
          ? (section.items as Record<string, unknown>[]).slice(0, 60).map((entry) => ({
              id: String(entry.id ?? newId('item')),
              type: (entry.type === 'desc' || entry.type === 'bullet' ? entry.type : 'item') as ResumeItemType,
              title: String(entry.title ?? '').slice(0, 200),
              subtitle: String(entry.subtitle ?? '').slice(0, 200),
              detail: String(entry.detail ?? '').slice(0, 200),
              period: String(entry.period ?? '').slice(0, 80),
              text: String(entry.text ?? '').slice(0, 2000),
            }))
          : [],
      }))
    : [];

  return {
    version: 2,
    template: value.template === 'double' || value.template === 'academic' ? value.template : 'single',
    profile: {
      name: String(
        (value.profile && typeof value.profile === 'object'
          ? (value.profile as Record<string, unknown>).name
          : '') ?? ''
      ).slice(0, 80),
      ...(value.profile && typeof value.profile === 'object' && (value.profile as Record<string, unknown>).photoUrl
        ? { photoUrl: String((value.profile as Record<string, unknown>).photoUrl).slice(0, 500) }
        : {}),
    },
    contacts,
    sections: sections.length ? sections : emptyResume().sections,
  };
}
