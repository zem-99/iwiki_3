import { computed, ref } from 'vue';
import type { RouteLocationRaw, Router } from 'vue-router';

export type ResearchDocumentKind = 'professor' | 'direction' | 'paper' | 'project' | 'activity';
export type ResearchDocumentContext = {
  kind: ResearchDocumentKind;
  activityType?: 'competition' | 'activity';
};

const STORAGE_KEY = 'iwiki:research-route-history';
const MAX_KNOWN_ROUTES = 40;
const researchDocumentContext = ref<ResearchDocumentContext | null>(null);

function normalizedLocation(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return '';
  try {
    const url = new URL(value, typeof window === 'undefined' ? 'http://iwiki.local' : window.location.origin);
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return value;
  }
}

function readKnownRoutes(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export function markResearchRoute(routePath: string) {
  if (typeof window === 'undefined') return;
  const candidates = [normalizedLocation(routePath), normalizedLocation(window.location.href)].filter(Boolean);
  const known = readKnownRoutes();
  for (const candidate of candidates) {
    const index = known.indexOf(candidate);
    if (index >= 0) known.splice(index, 1);
    known.push(candidate);
  }
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(known.slice(-MAX_KNOWN_ROUTES)));
  } catch {
    // A blocked sessionStorage must never disable the visible fallback navigation.
  }
}

export function isKnownResearchRoute(routePath: unknown): boolean {
  const normalized = normalizedLocation(routePath);
  if (!normalized) return false;
  if (normalized === '/research' || normalized.startsWith('/research/')) return true;
  return readKnownRoutes().includes(normalized);
}

export function setResearchDocumentContext(context: ResearchDocumentContext | null) {
  researchDocumentContext.value = context;
}

export function useResearchDocumentContext() {
  return computed(() => researchDocumentContext.value);
}

export function researchDocumentFallback(context: ResearchDocumentContext | null): RouteLocationRaw {
  if (context?.kind === 'professor') return { name: 'research-professors' };
  if (context?.kind === 'direction' || context?.kind === 'paper') return { name: 'research-directions' };
  if (context?.kind === 'project') return { name: 'research-professor-projects' };
  if (context?.kind === 'activity' && context.activityType === 'competition') return { name: 'research-competition-catalog' };
  if (context?.kind === 'activity') return { name: 'research-activity-posts' };
  return { name: 'research-professors' };
}

export function researchRouteFallback(routeName: string): RouteLocationRaw {
  if (routeName === 'research-recruitment-detail' || routeName === 'research-project-detail') {
    return { name: 'research-professor-projects' };
  }
  if (routeName === 'research-competition-detail') return { name: 'research-competition-catalog' };
  if (routeName === 'research-activity-detail') return { name: 'research-activity-posts' };
  if (routeName === 'research-professor-projects' || routeName === 'research-competition-catalog' || routeName === 'research-activity-posts' || routeName === 'research-team-plaza') {
    return { name: 'research-projects' };
  }
  if (routeName === 'research-directions' || routeName === 'research-meetings' || routeName === 'research-projects' || routeName === 'research-admin-permissions') {
    return { name: 'research-professors' };
  }
  return { path: '/research' };
}

export async function goBackWithinResearch(router: Router, fallback: RouteLocationRaw) {
  const previous = typeof window === 'undefined' ? null : window.history.state?.back;
  if (isKnownResearchRoute(previous) && normalizedLocation(previous) !== normalizedLocation(router.currentRoute.value.fullPath)) {
    router.back();
    return;
  }
  await router.push(fallback);
}
