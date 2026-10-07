import type { RouteLocationRaw } from 'vue-router';
import type { WikiPage } from '@/stores/wiki';
import { isGrowthExperienceSpace, type ExperienceGuideKey } from '@/constants/growth-experience';

export type GrowthTab = 'guides' | 'featured';
export const GROWTH_DOCUMENTS = {
  postgraduate: { name: 'postgraduate' },
  career: { name: 'career' },
} as const;

export function growthHomeLocation(space: unknown = '', tab: unknown = 'guides'): RouteLocationRaw {
  const query: Record<string, string> = {};
  if (typeof space === 'string' && space.trim() && space.length <= 200) query.space = space;
  if (tab === 'featured') query.tab = 'featured';
  return { name: 'growth', query };
}

/** Keep saved knowledge-library URLs working without retaining a second growth home. */
export function redirectLegacyGrowth(to: { name?: unknown; params: Record<string, unknown>; query: Record<string, unknown> }): RouteLocationRaw | undefined {
  if (to.name === 'growth-experience') return growthHomeLocation(to.params.spaceId, to.query.tab);
  if (to.name === 'spaces' && to.query.view === 'growth-experience') return growthHomeLocation(to.query.space, to.query.tab);
}

/** Only the two growth documents can request a module switch across the sandbox. */
export function growthFrameLocation(topic: string, data: unknown, space: unknown): RouteLocationRaw | undefined {
  if (topic !== 'postgraduate' && topic !== 'career') return;
  if (!data || typeof data !== 'object') return;
  const input = data as { type?: unknown; tab?: unknown };
  if (input.type !== 'iwiki-growth-navigate' || (input.tab !== 'guides' && input.tab !== 'featured')) return;
  return growthHomeLocation(space, input.tab);
}

export function growthGuideLocation(key: ExperienceGuideKey, pages: readonly WikiPage[]): RouteLocationRaw | undefined {
  if (key === 'postgraduate' || key === 'career') return GROWTH_DOCUMENTS[key];
  const page = pages.find(p => p.pageConfig?.experienceGuideKey === key);
  return page ? { name: 'page', params: { spaceId: page.spaceId, pageId: page.id } } : undefined;
}

interface GrowthRepository {
  ensureInitialized(): Promise<unknown>;
  getRootSharedSpaces(): { id: string; name: string }[];
  loadSpaceTree(id: string, options: { force: boolean }): Promise<boolean>;
  getPagesBySpaceRecursive(id: string): WikiPage[];
  canViewPage(page: WikiPage): boolean;
}

/** Merge only permitted roots; failed loads must never expose previously cached documents. */
export async function loadGrowthExperience(wiki: GrowthRepository, requestedSpace: unknown = ''): Promise<{ pages: WikiPage[]; error: string }> {
  await wiki.ensureInitialized();
  let roots = wiki.getRootSharedSpaces().filter(isGrowthExperienceSpace);
  if (requestedSpace !== '' && requestedSpace != null) {
    if (typeof requestedSpace !== 'string' || !roots.some(s => s.id === requestedSpace)) {
      return { pages: [], error: '该成长经验库不存在或暂时无权访问。' };
    }
    roots = roots.filter(s => s.id === requestedSpace);
  }
  const results = await Promise.allSettled(roots.map(async root => {
    if (!await wiki.loadSpaceTree(root.id, { force: true })) throw new Error('目录加载失败');
    return wiki.getPagesBySpaceRecursive(root.id).filter(page => wiki.canViewPage(page));
  }));
  const pages = new Map<string, WikiPage>();
  for (const result of results) if (result.status === 'fulfilled') {
    for (const page of result.value) pages.set(page.id, page);
  }
  return { pages: [...pages.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    error: results.some(result => result.status === 'rejected') ? '部分成长经验文档加载失败，请重试。' : '' };
}
