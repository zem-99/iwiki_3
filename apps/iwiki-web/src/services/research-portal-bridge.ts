import type { ResearchSpaceApi } from './research-space-api';

/** Every entry is a concrete researchSpaceApi function; no dynamic command strings. */
const PORTAL_METHODS = [
  'getCapabilities', 'getConfiguration', 'getShowcasePage',
  'getProfessors', 'getProfessor', 'createProfessor', 'updateProfessor',
  'searchProfessorBindingUsers', 'setProfessorUserBinding', 'replaceProfessorDirections',
  'initializeProfessorManualBody', 'getProfessorDocument', 'bindProfessorDocument', 'createProfessorDocument',
  'getDirections', 'getDirection', 'getDirectionProfessors', 'createDirection', 'updateDirection',
  'getMeetings', 'getAdminMeetings', 'getMeeting', 'createMeeting', 'updateMeeting', 'deactivateMeeting',
  'getResearchGroups', 'getResearchGroup', 'createResearchGroup', 'updateResearchGroup', 'deactivateResearchGroup',
  'getCompetitionCatalog', 'getCompetitionTimeline', 'getCompetitions', 'getCompetition',
  'createCompetition', 'updateCompetition',
  'getActivities', 'getActivity', 'createActivity', 'updateActivity', 'withdrawActivity', 'restoreActivity',
  'getProjects', 'getProject', 'getRecruitments', 'getProjectRecruitments', 'getRecruitment',
  'createRecruitment', 'createPublishedProjectRecruitment', 'updatePublishedProjectRecruitment',
  'updateRecruitment', 'transitionRecruitment', 'publishRecruitment', 'endRecruitment', 'withdrawRecruitment',
  'getTeamPosts', 'getTeamPost', 'createTeamPost', 'updateTeamPost',
  'searchPermissionUsers', 'grantResearchRole', 'revokeResearchRole', 'getResearchAdmins',
] as const;

export type ResearchPortalMethod = typeof PORTAL_METHODS[number];
type PortalApi = Pick<ResearchSpaceApi, ResearchPortalMethod>;
type PortalMessageTarget = {
  postMessage(...args: unknown[]): void;
};

const METHOD_SET = new Set<string>(PORTAL_METHODS);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Bound structured JSON only: nested role arrays are valid, executable/prototype values are not. */
function hasSafeInput(value: unknown, depth = 0, budget = { nodes: 0, chars: 0 }): boolean {
  if (++budget.nodes > 10000 || depth > 6) return false;
  if (value === null || value === undefined || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string') return (budget.chars += value.length) <= 250000;
  if (typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.length <= 1000 && value.every(child => hasSafeInput(child, depth + 1, budget));
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  return Object.entries(value).every(([key, child]) =>
    !FORBIDDEN_KEYS.has(key) && (budget.chars += key.length) <= 250000 && hasSafeInput(child, depth + 1, budget));
}

export function researchPortalMethods(): string[] { return [...PORTAL_METHODS]; }

export function createResearchPortalBridge(
  api: PortalApi,
  postMessage: (target: PortalMessageTarget, message: unknown) => void,
) {
  return async (event: { source?: PortalMessageTarget | null; data?: unknown }): Promise<void> => {
    const data = event.data as { type?: unknown; requestId?: unknown; method?: unknown; args?: unknown; input?: unknown } | null;
    if (!data || data.type !== 'iwiki-research-request') return;
    const target = event.source;
    if (typeof target?.postMessage !== 'function') return;
    const requestId = typeof data.requestId === 'string' && data.requestId.length <= 80 ? data.requestId : null;
    try {
      if (!requestId) throw new Error('无效科研请求编号');
      if (typeof data.method !== 'string' || !METHOD_SET.has(data.method)) throw new Error('未知科研操作');
      const args = data.args === undefined ? (data.input === undefined ? [] : [data.input]) : data.args;
      if (!Array.isArray(args) || args.length > 3 || !hasSafeInput(args)) throw new Error('科研操作参数格式不正确或超过限制');
      const method = api[data.method as ResearchPortalMethod] as (...args: unknown[]) => unknown;
      if (typeof method !== 'function') throw new Error('科研服务未就绪');
      const result = await method(...args);
      postMessage(target, { type: 'iwiki-research-response', requestId, result });
    } catch (error) {
      postMessage(target, { type: 'iwiki-research-response', requestId,
        error: error instanceof Error ? error.message : '操作失败，请重试' });
    }
  };
}
