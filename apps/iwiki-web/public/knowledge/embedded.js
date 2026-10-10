/* Vetted document and discussion messages cross the sandbox; credentials stay in the host. */
(() => {
  if (!window.parent || window.parent === window) return;
  const research = location.pathname.includes('/research/');
  const growth = /\/(?:postgraduate|career)\//.test(location.pathname);
  const pattern = research
    ? /^#\/(?:(?:directions|teachers|meetings|groups|competitions|teams|admin-settings)|projects(?:\?(?:project|recruitment)=[a-zA-Z0-9_.%~-]+)?|(?:direction|teacher|paper|course)\/[a-zA-Z0-9_.%~-]+(?:\?comment=[a-zA-Z0-9_.%~-]+)?)$/
    : /^#[a-zA-Z][a-zA-Z0-9_-]*$/;
  const hash = () => pattern.test(location.hash) && location.hash.length <= 500
    ? location.hash : research ? '#/directions' : '#top';
  const publish = type => parent.postMessage({ type, hash: hash() }, location.origin);

  // The sandbox has an opaque origin: preserve demo interactions in memory,
  // while keeping the host's authentication and browser storage inaccessible.
  const records = new Map();
  Object.defineProperty(window, 'localStorage', { value: {
    getItem: key => records.get(String(key)) ?? null,
    setItem: (key, value) => records.set(String(key), String(value)),
    removeItem: key => records.delete(String(key)),
    clear: () => records.clear(),
  } });

  const pending = new Map();
  let sequence = 0;
  function request(action, extra = {}, type = 'iwiki-discussion-request') {
    return new Promise((resolve, reject) => {
      const requestId = `discussion-${++sequence}`;
      const timer = setTimeout(() => { pending.delete(requestId); reject(new Error('请求超时，请重试')); }, 20000);
      pending.set(requestId, { resolve, reject, timer });
      parent.postMessage({ type, requestId, action, ...extra }, location.origin);
    });
  }
  window.iwikiDiscussion = {
    list: () => request('list'), create: input => request('create', {input}),
    resolve: (id, resolved) => request('resolve', {id, resolved}),
    openQa: () => parent.postMessage({type:'iwiki-discussion-request',requestId:`discussion-${++sequence}`,action:'qa'},location.origin),
  };
  const researchMethods = [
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
];
  if (research) {
    window.iwikiResearch = Object.fromEntries(researchMethods.map(method => [
      method,
      (...args) => request('research-rpc', { method, args }, 'iwiki-research-request'),
    ]));
    // Existing static documents and tests still use the original module adapter.
    window.iwikiResearch.loadModule = module => request('research-module', { module });
  }
  window.addEventListener('hashchange' , () => publish('iwiki-topic-hash'));
  window.addEventListener('message', event => {
    if (event.source !== parent || event.origin !== location.origin) return;
    const data = event.data;
    if(['iwiki-discussion-response','iwiki-research-response'].includes(data?.type)) {
      const entry = pending.get(data.requestId);
      if(!entry) return;
      clearTimeout(entry.timer); pending.delete(data.requestId);
      if(data.error) entry.reject(new Error(String(data.error))); else entry.resolve(data.result);
      return;
    }
    if (data?.type !== 'iwiki-topic-navigate'  || typeof data.hash !== 'string' || data.hash.length > 500 || !pattern.test(data.hash)) return;
    if (location.hash !== data.hash) location.hash = data.hash;
  });
  document.addEventListener('click', event => {
    if (!event.target.closest?.('[data-action="share"], #copy-link')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    publish('iwiki-topic-share');
  }, true);
  function addGrowthNavigation() {
    if (!growth || document.querySelector('[data-growth-navigation]')) return;
    const outline = document.querySelector('aside.outline');
    if (!outline) return;
    const nav = document.createElement('div');
    nav.setAttribute('role', 'navigation');
    nav.dataset.growthNavigation = '';
    nav.setAttribute('aria-label', '成长经验功能区');
    const prefix = location.pathname.split('/knowledge/')[0];
    for (const [tab, label] of [['guides', '成长经验'], ['featured', '精华帖子']]) {
      const link = document.createElement('a');
      link.dataset.growthTab = tab;
      link.href = `${prefix}/growth${tab === 'featured' ? '?tab=featured' : ''}`;
      link.textContent = label;
      if (tab === 'guides') link.setAttribute('aria-current', 'page');
      link.addEventListener('click', event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        parent.postMessage({ type: 'iwiki-growth-navigate', tab }, location.origin);
      });
      nav.append(link);
    }
    outline.prepend(nav);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addGrowthNavigation, { once: true });
  else addGrowthNavigation();
  const style = document.createElement('style');
  style.textContent = `.brand{display:none!important}
    [data-growth-navigation]{display:grid;gap:4px;margin:0 0 20px;padding-bottom:16px;border-bottom:1px solid #e4e9f0}
    [data-growth-navigation] a{display:block;margin:0;padding:10px 12px;border:0;border-radius:6px;color:#61718a;font-size:14px;text-decoration:none}
    [data-growth-navigation] a[aria-current]{background:#eaf1ff;color:#3567d5;font-weight:600}
    [data-growth-navigation] a:focus-visible{outline:2px solid #3567d5;outline-offset:2px}`;
  document.head.append(style);
  publish('iwiki-topic-hash');
})();
