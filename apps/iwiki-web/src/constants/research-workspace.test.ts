import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Window, HTMLInputElement, HTMLSelectElement } from 'happy-dom';

const base = new URL('../../public/knowledge/research/', import.meta.url);
const tick = () => new Promise(resolve => setTimeout(resolve, 20));

const meeting = {
  id: 'meeting-10-12', topic: '智能服务小分队组会', group: { id: 'group-1', kind: 'research_group', name: '吴嘉婧课题组' },
  professor: { id: 'professor-wu', name: '吴嘉婧', title: '教授', avatarUrl: null }, subgroupName: '', weekday: 1,
  startTime: '15:00', endTime: '16:30', timezone: 'Asia/Shanghai', meetingMode: 'online', location: '钉钉',
  meetingCode: '992 762 574', joinUrl: 'https://meeting.dingtalk.com/j/WNY7dJRF5EW', joinNote: '', audienceNote: '',
  validFrom: '2026-10-12', validUntil: '2026-10-12', status: 'active', isPublic: true,
  createdByUserId: 'publisher-1', canEdit: true, version: 2,
};
const capabilities = {
  isResearchAdmin: true, canManageProfessors: true, canPublishMeeting: true,
  canPublishActivity: true, canPublishMentorProject: true, canPublishTeamPost: true,
};

const fire = (w: Window, target: unknown, type: 'click' | 'change') => {
  const event = type === 'click' ? new (w as any).MouseEvent(type, { bubbles: true }) : new (w as any).Event(type, { bubbles: true });
  (target as { dispatchEvent?: (event: unknown) => unknown } | null)?.dispatchEvent?.(event);
};

function fixture(hash = '', overrides: Record<string, (input: unknown) => unknown> = {}) {
  const w = new Window({ url: `https://iwiki.example/knowledge/research/index.html${hash}`, settings: { disableJavaScriptEvaluation: false, disableCSSFileLoading: true } });
  w.document.write(readFileSync(new URL('index.html', base), 'utf8').replace(/<script[^>]*>[\s\S]*?<\/script>/g, ''));
  w.HTMLElement.prototype.scrollIntoView = function () {};
  w.scrollTo = function () {};
  w.navigator.clipboard.writeText = async (value: string) => { (w as any).__copied = value; return undefined; };
  w.URL.createObjectURL = () => 'blob:research-ics';
  const requests: Array<{ method: string; input: unknown }> = [];
  const respond = (method: string, fallback: unknown) => async (input: unknown) => {
    requests.push({ method, input });
    const value = await (overrides[method]?.(input) ?? fallback);
    return value;
  };
  (w as any).iwikiResearch = {
    getCapabilities: respond('getCapabilities', capabilities),
    getConfiguration: respond('getConfiguration', { state: 'ready', missing: [] }),
    getMeetings: respond('getMeetings', { items: [meeting], total: 1, page: 1, pageSize: 50, totalPages: 1 }),
    getResearchGroups: respond('getResearchGroups', { items: [{ id: 'group-1', kind: 'research_group', name: '吴嘉婧课题组', description: '', status: 'active', professorIds: [], version: 1 }], total: 1, page: 1, pageSize: 100, totalPages: 1 }),
    getProfessors: respond('getProfessors', { items: [{ id: 'professor-wu', name: '吴嘉婧', title: '教授', avatarUrl: null, profileSummary: '', directions: [], hasActiveOpportunity: false, opportunity: null, contactSummary: '', homepageUrl: null, document: { state: 'ready', clickable: true, pageId: null, spaceId: null, href: null, canEdit: false } }], total: 1, page: 1, pageSize: 100, totalPages: 1 }),
    getProjects: respond('getProjects', { items: [], total: 0, page: 1, pageSize: 50, totalPages: 0 }),
    getProjectRecruitments: respond('getProjectRecruitments', { items: [], total: 0, page: 1, pageSize: 50, totalPages: 0 }),
    getCompetitionCatalog: respond('getCompetitionCatalog', { technology: [], nonTechnology: [], notices: { '科技类': [], '非科技类': [] } }),
    getCompetitionTimeline: respond('getCompetitionTimeline', []),
    getActivities: respond('getActivities', { items: [], total: 0, page: 1, pageSize: 50, totalPages: 0 }),
    getTeamPosts: respond('getTeamPosts', { items: [], total: 0, page: 1, pageSize: 50, totalPages: 0 }),
    getDirections: respond('getDirections', { items: [], total: 0, page: 1, pageSize: 100, totalPages: 0 }),
    getResearchAdmins: respond('getResearchAdmins', { admins: [] }),
    createMeeting: respond('createMeeting', meeting),
    updateMeeting: respond('updateMeeting', meeting),
    deactivateMeeting: respond('deactivateMeeting', meeting),
    createPublishedProjectRecruitment: respond('createPublishedProjectRecruitment', { project: {}, recruitment: {} }),
    endRecruitment: respond('endRecruitment', { id: 'rec-1' }),
    withdrawRecruitment: respond('withdrawRecruitment', { id: 'rec-1' }),
    createActivity: respond('createActivity', {}),
    updateActivity: respond('updateActivity', {}),
    withdrawActivity: respond('withdrawActivity', {}),
    createTeamPost: respond('createTeamPost', {}),
    updateTeamPost: respond('updateTeamPost', {}),
    searchPermissionUsers: respond('searchPermissionUsers', []),
    grantResearchRole: respond('grantResearchRole', {}),
    bindProfessorDocument: respond('bindProfessorDocument', { documentId: 'page-1' }),
    createProfessorDocument: respond('createProfessorDocument', { documentId: 'page-new' }),
    createDirection: respond('createDirection', {}),
    createResearchGroup: respond('createResearchGroup', {}),
  };
  for (const [method, handler] of Object.entries(overrides)) if (!(w as any).iwikiResearch[method]) (w as any).iwikiResearch[method] = respond(method, undefined);
  for (const file of ['data.js', 'official.js', 'catalogue.js', 'migration.js', 'directions.js', 'guides.js', 'reading.js', 'workspace.js', 'app.js']) {
    (w as any).eval(readFileSync(new URL(file, base), 'utf8'));
    if(file==='workspace.js') { const original=(w as any).ResearchWorkspace.downloadText; (w as any).ResearchWorkspace.downloadText=(filename: string, content: string) => { (w as any).__downloaded={filename,content}; return original(filename,content); }; }
  }
  return { w, requests };
}

test('workspace sidebar keeps reading/QA and adds six operation sections', async () => {
  const { w } = fixture('#/directions');
  try {
    await tick();
    const links = [...w.document.querySelectorAll('#module-navigation a')];
    assert.deepEqual(links.map(a => a.getAttribute('href')), [
      '#/teachers', '#/directions', '#/meetings', '#/groups', '#/projects',
      '#/competitions', '#/teams', '#/admin-settings',
    ]);
    assert.equal(links.at(-1)?.textContent?.includes('管理设置'), true);
    assert.ok(w.document.querySelector('[data-action="qa"]'));
    w.location.hash = '#/teachers'; await tick();
    assert.equal(w.document.querySelector('h1')?.textContent, '导师资料');
  } finally { await w.happyDOM.abort(); }
});

test('meetings filter, copy code, and export one in-range occurrence', async () => {
  const { w, requests } = fixture('#/meetings');
  try {
    await tick();
    assert.ok(w.document.querySelector('.research-meeting-row')?.textContent?.includes('2026-10-12 至 2026-10-12'));
    const copy = w.document.querySelector('[data-action="copy-meeting-code"]');
    fire(w, copy, 'click'); await tick();
    assert.equal((w as any).__copied, '992 762 574');
    const download = w.document.querySelector('[data-action="export-meeting-ics"]');
    assert.ok(download);
    fire(w, download, 'click'); await tick();
    const ics = (w as any).__downloaded?.content;
    assert.match(ics, /DTSTART;TZID=Asia\/Shanghai:20261012T150000/);
    assert.match(ics, /DTEND;TZID=Asia\/Shanghai:20261012T163000/);
    assert.doesNotMatch(ics, /RRULE:/);
    const group = w.document.querySelector('[data-meeting-filter="group"]') as HTMLSelectElement;
    group.value = 'group-1'; fire(w, group, 'change'); await tick();
    const weekday = w.document.querySelector('[data-meeting-filter="weekday"]') as HTMLSelectElement;
    weekday.value = '1'; fire(w, weekday, 'change'); await tick();
    const meetingCalls = requests.filter(r => r.method === 'getMeetings');
    assert.deepEqual(JSON.parse(JSON.stringify(meetingCalls.at(-1)?.input)), { groupId: 'group-1', weekday: 1, page: 1, pageSize: 50 });
    assert.equal(meetingCalls.length, 3);
  } finally { await w.happyDOM.abort(); }
});

test('meeting publish submit is protected against duplicate clicks and keeps values after failure', async () => {
  let release: (value?: unknown) => void = () => {};
  const gate = new Promise(resolve => { release = resolve; });
  const { w, requests } = fixture('#/meetings', {
    createMeeting: async () => { await gate; throw new Error('结束时间必须晚于开始时间'); },
  });
  try {
    await tick();
    fire(w, w.document.querySelector('[data-action="new-meeting"]'), 'click');
    const title = w.document.querySelector('#dialog-body [data-field="topic"]') as HTMLInputElement;
    const start = w.document.querySelector('#dialog-body [data-field="startTime"]') as HTMLInputElement;
    title.value = '失效表单不应清空';
    start.value = '17:00';
    const submit = w.document.querySelector('[data-action="submit-meeting"]') as unknown as HTMLButtonElement;
    fire(w, submit, 'click'); await tick();
    assert.equal(submit.disabled, true);
    fire(w, submit, 'click');
    release(); await tick();
    assert.equal(requests.filter(r => r.method === 'createMeeting').length, 1);
    assert.equal((title as HTMLInputElement).value, '失效表单不应清空');
    assert.equal((start as HTMLInputElement).value, '17:00');
    assert.equal(submit.disabled, false);
    assert.match(w.document.querySelector('[data-form-status]')?.textContent || '', /结束时间|失败/);
  } finally { await w.happyDOM.abort(); }
});

test('project recruitment creation retains form on failure and status is visible', async () => {
  const { w, requests } = fixture('#/projects', {
    createPublishedProjectRecruitment: async () => { throw new Error('请填写项目标题'); },
  });
  try {
    await tick();
    fire(w, w.document.querySelector('[data-action="new-project-recruitment"]'), 'click');
    const title = w.document.querySelector('#dialog-body [data-field="title"]') as HTMLInputElement;
    const summary = w.document.querySelector('#dialog-body [data-field="summary"]') as HTMLInputElement;
    title.value = '可信软件计划'; summary.value = '长期招募';
    fire(w, w.document.querySelector('[data-action="submit-project-recruitment"]'), 'click'); await tick();
    assert.equal(requests.filter(r => r.method === 'createPublishedProjectRecruitment').length, 1);
    assert.equal(title.value, '可信软件计划');
    assert.equal(summary.value, '长期招募');
    assert.match(w.document.querySelector('[data-form-status]')?.textContent || '', /请填写项目标题/);
  } finally { await w.happyDOM.abort(); }
});

test('route change cancels the previous workspace response and publishes only permitted controls', async () => {
  let resolveMeetings: (value: unknown) => void = () => {};
  const { w, requests } = fixture('#/meetings', {
    getMeetings: () => new Promise(resolve => { resolveMeetings = resolve; }),
    getCapabilities: async () => ({ ...capabilities, canPublishMeeting: false }),
  });
  try {
    await tick();
    assert.equal(w.document.querySelector('[data-action="new-meeting"]'), null);
    w.location.hash = '#/directions'; await tick();
    resolveMeetings({ items: [meeting], total: 1, page: 1, pageSize: 50, totalPages: 1 }); await tick();
    assert.equal(w.document.querySelector('.research-meeting-row'), null);
    assert.equal(requests.filter(r => r.method === 'getCapabilities').length, 1);
  } finally { await w.happyDOM.abort(); }
});

test('competition tabs switch content without losing their segmented state', async () => {
  const { w } = fixture('#/competitions');
  try {
    await tick();
    assert.ok(w.document.querySelector('[data-competition-tab="catalog"]')?.classList.contains('active'));
    assert.match(w.document.querySelector('#workspace-content')?.textContent || '', /目录暂未收录/);
    fire(w, w.document.querySelector('[data-competition-tab="timeline"]'), 'click'); await tick();
    assert.ok(w.document.querySelector('[data-competition-tab="timeline"]')?.classList.contains('active'));
    assert.match(w.document.querySelector('#workspace-content')?.textContent || '', /时间轴暂未收录/);
    fire(w, w.document.querySelector('[data-competition-tab="activities"]'), 'click'); await tick();
    assert.ok(w.document.querySelector('[data-competition-tab="activities"]')?.classList.contains('active'));
    assert.match(w.document.querySelector('#workspace-content')?.textContent || '', /当前没有已公布活动/);
  } finally { await w.happyDOM.abort(); }
});

test('admin controls stay visible only for authorized researchers and team publishing opens', async () => {
  const { w: hiddenWindow } = fixture('#/admin-settings', {
    getCapabilities: async () => ({ ...capabilities, isResearchAdmin: false, canPublishTeamPost: false }),
  });
  try {
    await tick();
    assert.equal(hiddenWindow.document.querySelector('[data-action="grant-role"]'), null);
    assert.equal(hiddenWindow.document.querySelector('[data-action="new-group"]'), null);
    hiddenWindow.location.hash = '#/teams'; await tick();
    assert.equal(hiddenWindow.document.querySelector('[data-action="new-team-post"]'), null);
  } finally { await hiddenWindow.happyDOM.abort(); }

  const { w: authorizedWindow } = fixture('#/admin-settings');
  try {
    await tick();
    assert.ok(authorizedWindow.document.querySelector('[data-action="search-roles"]'));
    assert.ok(authorizedWindow.document.querySelector('[data-action="grant-role"]'));
    assert.ok(authorizedWindow.document.querySelector('[data-action="new-group"]'));
    authorizedWindow.location.hash = '#/teams'; await tick();
    fire(authorizedWindow, authorizedWindow.document.querySelector('[data-action="new-team-post"]'), 'click');
    assert.equal(authorizedWindow.document.querySelector('#dialog-title')?.textContent, '发布组队');
    assert.ok(authorizedWindow.document.querySelector('[data-action="submit-team-post"]'));
  } finally { await authorizedWindow.happyDOM.abort(); }
});

test('calendar fails closed for invalid timezones and advances after today’s start time', async () => {
  const { w } = fixture('#/directions');
  try {
    const helper = (w as any).ResearchWorkspace;
    assert.equal(helper.meetingIcs({ ...meeting, timezone: 'Invalid/Zone' }, new Date('2026-10-12T06:00:00Z')), null);
    assert.equal(helper.meetingIcs(meeting, new Date('2026-10-12T07:01:00Z')), null);
    assert.equal(helper.meetingOccurrenceInRange({ ...meeting, validUntil: '2026-10-19' }, new Date('2026-10-12T07:01:00Z')), '2026-10-19');
  } finally { await w.happyDOM.abort(); }
});

test('cancelled save cannot close a newer dialog or put its error into another form', async () => {
  let rejectSave: (reason: Error) => void = () => {};
  const { w } = fixture('#/meetings', { createMeeting: () => new Promise((_, reject) => { rejectSave = reject; }) });
  try {
    await tick(); fire(w, w.document.querySelector('[data-action="new-meeting"]'), 'click');
    fire(w, w.document.querySelector('[data-action="submit-meeting"]'), 'click'); await tick();
    fire(w, w.document.querySelector('[data-action="close-dialog"]'), 'click');
    w.location.hash = '#/teams'; await tick();
    fire(w, w.document.querySelector('[data-action="new-team-post"]'), 'click');
    rejectSave(new Error('old meeting error')); await tick();
    assert.equal(w.document.querySelector('#dialog-title')?.textContent, '发布组队');
    assert.equal(w.document.querySelector('[data-form-status]')?.textContent, '');
    assert.equal(w.document.querySelector('#main-dialog')?.hasAttribute('open'), true);
  } finally { await w.happyDOM.abort(); }
});

test('ordinary readers see groups without edit controls; professor managers can maintain directions', async () => {
  const { w } = fixture('#/groups', { getCapabilities: async () => ({ ...capabilities, isResearchAdmin: false, canManageProfessors: false }) });
  try { await tick(); assert.equal(w.document.querySelector('[data-action="edit-group"]'), null); }
  finally { await w.happyDOM.abort(); }
  const manager = fixture('#/admin-settings', { getCapabilities: async () => ({ ...capabilities, isResearchAdmin: false }) });
  try { await tick(); assert.ok(manager.w.document.querySelector('[data-action="new-direction"]')); assert.ok(manager.w.document.querySelector('[data-action="new-professor"]')); }
  finally { await manager.w.happyDOM.abort(); }
});

test('source-backed professors and directions extend directories with exact identities and safe documents', async () => {
  const professor = { id: 'native-only-professor-1', name: '测试原生导师', title: '教授', profileSummary: '系统研究', directions: [], document: { pageId: 'page-native-only', clickable: true } };
  const direction = { id: 'imp_j-RHnY4RJKVWhLRIyK', name: '大模型与智能体', definition: '研究智能体', professorPreview: [], professorCount: 1, knowledgeRef: { target: { documentId: 'page-FjgyPQGX' } } };
  const { w } = fixture('#/teachers', {
    getProfessors: async () => ({ items: [professor, { ...professor, id: 'imp_WDObZKoRicFACmyaKx', name: '吴嘉婧' }], totalPages: 1 }),
    getDirections: async () => ({ items: [direction], totalPages: 1 }),
    getProfessor: async () => professor,
    getShowcasePage: async () => ({ kind: 'professor', name: '测试原生导师', title: '教授', profileIntroduction: '<script>attack()</script>', resumeSections: [{ title: '简历', body: '官网资料' }], directions: [], selectedPapers: [], otherPapers: [] }),
  });
  try {
    await tick();
    assert.equal(w.document.querySelectorAll('#research-directory-results > a').length, 41);
    assert.ok(w.document.querySelector('a[href="#/teacher/native-only-professor-1"]'));
    w.location.hash = '#/teacher/native-only-professor-1'; await tick(); await tick();
    assert.equal(w.document.querySelector('h1')?.textContent, '测试原生导师');
    assert.ok(w.document.querySelector('#document')?.textContent?.includes('<script>attack()</script>'));
    assert.equal(w.document.querySelector('#document script'), null);
    w.location.hash = '#/directions'; await tick();
    assert.equal(w.document.querySelectorAll('#research-directory-results > a').length, 25);
    assert.ok(w.document.querySelector('a[href="#/direction/llm-agents"]'));
  } finally { await w.happyDOM.abort(); }
});

test('project publishing loads professors and sends string roles; teams send labelled roles', async () => {
  const { w, requests } = fixture('#/projects');
  try {
    await tick(); fire(w, w.document.querySelector('[data-action="new-project-recruitment"]'), 'click'); await tick();
    const professor = w.document.querySelector('[data-field="professorId"]') as HTMLSelectElement;
    assert.equal(professor.value, 'professor-wu');
    (w.document.querySelector('[data-field="neededRoles"]') as HTMLInputElement).value = '开发，测试';
    fire(w, w.document.querySelector('[data-action="submit-project-recruitment"]'), 'click'); await tick();
    const payload = requests.find(r => r.method === 'createPublishedProjectRecruitment')?.input as any;
    assert.deepEqual(JSON.parse(JSON.stringify(payload.neededRoles)), ['开发', '测试']);
    assert.equal(payload.professorId, 'professor-wu');
    w.location.hash = '#/teams'; await tick(); fire(w, w.document.querySelector('[data-action="new-team-post"]'), 'click');
    (w.document.querySelector('[data-field="neededRoles"]') as HTMLInputElement).value = 'dev:开发，test:测试';
    fire(w, w.document.querySelector('[data-action="submit-team-post"]'), 'click'); await tick();
    assert.deepEqual(JSON.parse(JSON.stringify((requests.find(r => r.method === 'createTeamPost')?.input as any).neededRoles)), [{ key: 'dev', label: '开发', sortOrder: 0 }, { key: 'test', label: '测试', sortOrder: 1 }]);
  } finally { await w.happyDOM.abort(); }
});

test('unconfigured service explains missing readiness while static reading remains available', async () => {
  const { w } = fixture('#/meetings', { getConfiguration: async () => ({ state: 'unconfigured', missing: ['RESEARCH_PROFESSOR_SPACE_ID'] }) });
  try {
    await tick(); assert.match(w.document.querySelector('#research-module-status')?.textContent || '', /RESEARCH_PROFESSOR_SPACE_ID/);
    assert.equal(w.document.querySelector('[data-action="new-meeting"]'), null);
    w.location.hash = '#/teacher/wu'; await tick(); assert.equal(w.document.querySelector('h1')?.textContent, '吴嘉婧');
  } finally { await w.happyDOM.abort(); }
});

test('role query shows source users without assuming admin DTO roles', async () => {
  const { w } = fixture('#/admin-settings', { getResearchAdmins: async () => ({ admins: [{ userId: 'u1', name: '管理员', addedBy: null, createdAt: '2026-10-09' }] }), searchPermissionUsers: async () => [{ id: 'u2', name: '发布者', email: null, roles: ['content_publisher'] }] });
  try {
    await tick(); assert.match(w.document.querySelector('#workspace-content')?.textContent || '', /管理员/);
    (w.document.querySelector('[data-admin-search="roles"]') as HTMLInputElement).value = '发布';
    fire(w, w.document.querySelector('[data-action="search-roles"]'), 'click'); await tick();
    assert.match(w.document.querySelector('#permission-results')?.textContent || '', /发布者/);
    assert.ok(w.document.querySelector('[data-action="revoke-role"][data-user="u2"][data-role="content_publisher"]'));
  } finally { await w.happyDOM.abort(); }
});

test('native professor papers preserve Chinese titles and cited sources', async () => {
  const professor = { id: 'native-only-professor-1', name: '测试原生导师', title: '教授', document: { pageId: 'page-native-only' } };
  const { w } = fixture('#/teachers', {
    getProfessors: async () => ({ items: [professor], total: 1 }),
    getShowcasePage: async () => ({ kind: 'professor', name: professor.name, selectedPapers: [{ chineseTitle: '可信系统', originalTitle: 'Trusted Systems', sourceUrl: 'https://example.com/paper', summary: '论文摘要' }], otherPapers: [] }),
  });
  try {
    await tick(); w.location.hash = '#/teacher/native-only-professor-1'; await tick(); await tick();
    assert.match(w.document.querySelector('.paper-card h3')?.textContent || '', /可信系统/);
    assert.ok(w.document.querySelector('.paper-card a[href="https://example.com/paper"]'));
  } finally { await w.happyDOM.abort(); }
});

test('editing a meeting uses actual named signature and preserves expected version', async () => {
  const inputs: unknown[][] = [];
  const { w } = fixture('#/meetings', { getMeeting: async () => meeting, updateMeeting: async (...args) => { inputs.push(args); return meeting; } });
  try {
    // Invoke the real named client with positional arguments instead of the one-input fixture adapter.
    (w as any).iwikiResearch.getMeeting = async () => meeting;
    (w as any).iwikiResearch.updateMeeting = async (...args: unknown[]) => { inputs.push(args); return meeting; };
    await tick(); fire(w, w.document.querySelector('[data-action="edit-meeting"]'), 'click'); await tick();
    (w.document.querySelector('[data-field="joinNote"]') as HTMLInputElement).value = '请提前加入';
    fire(w, w.document.querySelector('[data-action="submit-meeting"]'), 'click'); await tick();
    assert.equal(inputs.length, 1); assert.equal(inputs[0][0], 'meeting-10-12');
    assert.equal((inputs[0][1] as any).expectedVersion, 2); assert.equal((inputs[0][1] as any).joinNote, '请提前加入');
  } finally { await w.happyDOM.abort(); }
});

test('local activity and team datetime inputs are serialized with an explicit timezone', async () => {
  const { w, requests } = fixture('#/competitions');
  try {
    await tick(); fire(w, w.document.querySelector('[data-action="new-activity"]'), 'click');
    (w.document.querySelector('[data-field="startsAt"]') as HTMLInputElement).value = '2026-10-12T15:00';
    fire(w, w.document.querySelector('[data-action="submit-activity"]'), 'click'); await tick();
    const payload = requests.find(r => r.method === 'createActivity')?.input as any;
    assert.equal(payload.startsAt, new Date('2026-10-12T15:00').toISOString());
    w.location.hash = '#/teams'; await tick(); fire(w, w.document.querySelector('[data-action="new-team-post"]'), 'click');
    (w.document.querySelector('[data-field="expiresAt"]') as HTMLInputElement).value = '2026-10-12T15:00';
    fire(w, w.document.querySelector('[data-action="submit-team-post"]'), 'click'); await tick();
    assert.equal((requests.find(r => r.method === 'createTeamPost')?.input as any).expiresAt, new Date('2026-10-12T15:00').toISOString());
  } finally { await w.happyDOM.abort(); }
});

test('research administrators can inspect all meetings through the dedicated admin method', async () => {
  const { w, requests } = fixture('#/meetings', { getAdminMeetings: async () => ({ items: [{ ...meeting, status: 'inactive' }], total: 1 }) });
  try {
    await tick();const view=w.document.querySelector('[data-meeting-filter="view"]') as HTMLSelectElement;
    assert.ok(view);view.value='admin';fire(w,view,'change');await tick();
    assert.equal(requests.filter(r=>r.method==='getAdminMeetings').length,1);
    assert.equal(w.document.querySelector('[data-action="disable-meeting"]'),null);
    assert.equal(w.document.querySelector('[data-action="export-meeting-ics"]'),null);
  } finally { await w.happyDOM.abort(); }
});

test('note-only admin edit omits visibility and leaves private meetings private; new meetings remain public', async () => {
  const privateMeeting = { ...meeting, isPublic: false, joinNote: '原有备注' };
  const updates: Array<{ id: string; payload: Record<string, unknown> }> = [];
  const { w, requests } = fixture('#/meetings', {
    getAdminMeetings: async () => ({ items: [privateMeeting], total: 1 }),
    getMeeting: async () => privateMeeting,
  });
  let saved = privateMeeting;
  (w as any).iwikiResearch.updateMeeting = async (id: string, payload: Record<string, unknown>) => {
    updates.push({ id, payload }); saved = { ...saved, ...payload }; return saved;
  };
  try {
    await tick();
    const view = w.document.querySelector('[data-meeting-filter="view"]') as HTMLSelectElement;
    view.value = 'admin'; fire(w, view, 'change'); await tick();
    fire(w, w.document.querySelector('[data-action="edit-meeting"]'), 'click'); await tick();
    (w.document.querySelector('[data-field="joinNote"]') as HTMLInputElement).value = '仅修改备注';
    fire(w, w.document.querySelector('[data-action="submit-meeting"]'), 'click'); await tick();
    assert.equal(updates.length, 1); assert.equal(updates[0].id, meeting.id);
    assert.equal(updates[0].payload.joinNote, '仅修改备注');
    assert.equal(Object.hasOwn(updates[0].payload, 'isPublic'), false);
    assert.equal(saved.isPublic, false);
    fire(w, w.document.querySelector('[data-action="new-meeting"]'), 'click');
    fire(w, w.document.querySelector('[data-action="submit-meeting"]'), 'click'); await tick();
    const created = requests.find(request => request.method === 'createMeeting')?.input as Record<string, unknown>;
    assert.equal(created.isPublic, true);
  } finally { await w.happyDOM.abort(); }
});

test('team readers see escaped contact information without author controls', async () => {
  const contact = 'QQ: 12345 <img src=x onerror=alert(1)> & 联系我';
  const { w } = fixture('#/teams', {
    getCapabilities: async () => ({ ...capabilities, isResearchAdmin: false, canManageProfessors: false }),
    getTeamPosts: async () => ({ items: [{ id: 'reader-team', title: '算法组队', summary: '招募开发同学', status: 'open', initiatorName: '同学', initiatorGrade: '大二', neededRoles: [{ key: 'dev', label: '开发' }], contact, canEdit: false, version: 1 }], total: 1 }),
  });
  try {
    await tick();
    const row = w.document.querySelector('[data-id="reader-team"]');
    assert.equal(row?.textContent?.includes(contact), true);
    assert.equal(row?.querySelector('[data-action="edit-team-post"]'), null);
    assert.equal(row?.querySelector('[data-action="close-team-post"]'), null);
    assert.equal(row?.querySelector('img[onerror], script'), null);
    assert.match(row?.innerHTML || '', /&lt;img src=x onerror=alert\(1\)&gt; &amp;/);
  } finally { await w.happyDOM.abort(); }
});

for (const kind of ['teacher', 'direction'] as const) {
  test(`native ${kind} supplement survives save, rerender and navigation with QA retained`, async () => {
    const route = kind === 'teacher' ? '#/teacher/native-only-professor-1' : '#/direction/llm-agents';
    const item = kind === 'teacher'
      ? { id: 'native-only-professor-1', name: '测试原生导师', title: '教授', document: { pageId: 'page-native-only' } }
      : { id: 'imp_j-RHnY4RJKVWhLRIyK', name: '大模型与智能体', knowledgeRef: { target: { documentId: 'page-FjgyPQGX' } } };
    const { w } = fixture(kind === 'teacher' ? '#/teachers' : route, {
      getProfessors: async () => ({ items: kind === 'teacher' ? [item] : [], total: kind === 'teacher' ? 1 : 0 }),
      getDirection: async () => item,
      getShowcasePage: async () => ({ kind: kind === 'teacher' ? 'professor' : 'direction', name: item.name, definition: '公开研究资料', profileIntroduction: '公开导师资料', selectedPapers: [], otherPapers: [] }),
    });
    try {
      await tick(); await tick();
      if (kind === 'teacher') {
        assert.ok(w.document.querySelector('a[href="#/teacher/native-only-professor-1"]'));
        w.location.hash = route; await tick(); await tick();
      }
      assert.equal(w.document.querySelector('h1')?.textContent, item.name);
      fire(w, w.document.querySelector('[data-action="edit"]'), 'click');
      const draft = `## 阅读记录\n${kind} 补充 <script>alert(1)</script>\n[[teacher:wu|吴嘉婧]]`;
      (w.document.querySelector('#markdown-editor') as unknown as { value: string }).value = draft;
      fire(w, w.document.querySelector('[data-action="save-editor"]'), 'click'); await tick(); await tick();
      assert.equal(w.document.querySelector('#supplement')?.textContent?.includes(`${kind} 补充 <script>alert(1)</script>`), true);
      assert.equal(w.document.querySelector('#supplement script'), null);
      assert.ok(w.document.querySelector('#supplement a[href="#/teacher/wu"]'));
      assert.ok(w.document.querySelector('[data-action="general-question"]'));
      assert.ok(w.document.querySelector('[data-action="qa"]'));
      w.location.hash = '#/directions'; await tick();
      w.location.hash = route; await tick(); await tick();
      assert.equal(w.document.querySelector('#supplement')?.textContent?.includes(`${kind} 补充`), true);
      fire(w, w.document.querySelector('[data-action="edit"]'), 'click');
      assert.equal((w.document.querySelector('#markdown-editor') as unknown as { value: string }).value, draft);
    } finally { await w.happyDOM.abort(); }
  });
}

test('completed native projects render with no recruitments and retain separate recruitment actions', async () => {
  const historicalProject = {
    id: 'smart-bed-history', title: '智能床项目', summary: '已完成的智能床研究', details: '历史成果', status: 'completed',
    professors: [{ id: 'huang-han', name: '黄翰', title: '教授', role: 'lead', avatarUrl: null }],
    startsOn: '2025-09-01', endsOn: '2026-01-31', pageId: 'smart-bed-page',
    documentUrl: '/space/research-space/page/smart-bed-page', href: '/research-space/projects/smart-bed-history',
    tags: [], roles: [], canEdit: false, version: 1,
  };
  const { w, requests } = fixture('#/projects', { getProjects: async () => ({ items: [historicalProject], total: 1 }) });
  try {
    await tick();
    const row = w.document.querySelector('[data-project-id="smart-bed-history"]');
    assert.ok(row);
    assert.equal(row?.textContent?.includes('智能床项目'), true);
    assert.match(row?.textContent || '', /已完成/);
    assert.equal(row?.textContent?.includes('黄翰'), true);
    assert.ok(row?.querySelector('a[href="/space/research-space/page/smart-bed-page"]'));
    assert.equal(row?.querySelector('[data-action="edit-project-recruitment"], [data-action="end-recruitment"], [data-action="withdraw-recruitment"]'), null);
    assert.equal(w.document.querySelector('[data-action="project-detail"]'), null);
    assert.deepEqual(JSON.parse(JSON.stringify(requests.find(r => r.method === 'getProjects')?.input)), { page: 1, pageSize: 50 });
    (w as any).iwikiResearch.getProjectRecruitments = async () => ({ items: [{ id: 'recruitment-1', title: '真实招募', summary: '另一个项目', status: 'published', professor: { name: '吴嘉婧' }, neededRoles: ['开发'], canEdit: true, version: 2 }], total: 1 });
    w.location.hash = '#/directions'; await tick(); w.location.hash = '#/projects'; await tick();
    assert.ok(w.document.querySelector('[data-project-id="smart-bed-history"]'));
    assert.ok(w.document.querySelector('[data-action="new-project-recruitment"]'));
    for (const action of ['project-detail', 'edit-project-recruitment', 'end-recruitment', 'withdraw-recruitment']) assert.ok(w.document.querySelector(`[data-action="${action}"][data-id="recruitment-1"]`));
    (w as any).iwikiResearch.getProjects = async () => ({ items: [{ ...historicalProject, documentUrl: 'javascript:alert(1)' }], total: 1 });
    w.location.hash = '#/directions'; await tick(); w.location.hash = '#/projects'; await tick();
    assert.equal(w.document.querySelector('[data-project-id="smart-bed-history"] a[href^="javascript:"]'), null);
  } finally { await w.happyDOM.abort(); }
});

test('recruitment deep links open the actual detail outside the first list page', async () => {
  const { w, requests } = fixture('#/projects?recruitment=rec-deep', { getRecruitment: async () => ({ id: 'rec-deep', title: '目标招募', professor: { name: '吴嘉婧' }, summary: '招募摘要', details: '具体要求' }) });
  try { await tick(); await tick(); assert.equal(w.document.querySelector('#dialog-title')?.textContent, '目标招募'); assert.match(w.document.querySelector('#dialog-body')?.textContent || '', /具体要求/); assert.equal(requests.find(r=>r.method==='getRecruitment')?.input, 'rec-deep'); } finally { await w.happyDOM.abort(); }
});
test('project deep links open a project outside the first list page', async () => {
  const { w, requests } = fixture('#/projects?project=project-deep', { getProject: async () => ({ id: 'project-deep', title: '目标项目', status: 'active', details: '项目具体说明', professors: [{ name: '黄翰' }] }) });
  try { await tick(); await tick(); assert.equal(w.document.querySelector('#dialog-title')?.textContent, '目标项目'); assert.match(w.document.querySelector('#dialog-body')?.textContent || '', /项目具体说明/); assert.equal(requests.find(r=>r.method==='getProject')?.input, 'project-deep'); } finally { await w.happyDOM.abort(); }
});
test('one failed project feed preserves other available results and reports the error', async () => {
  const { w } = fixture('#/projects', { getProjects: async () => { throw new Error('项目读取失败'); }, getProjectRecruitments: async () => ({ items: [{ id: 'available', title: '可用招募', summary: '', status: 'published', professor: { name: '吴嘉婧' }, neededRoles: [] }] }) });
  try { await tick(); assert.match(w.document.querySelector('#workspace-content')?.textContent || '', /可用招募/); assert.match(w.document.querySelector('#research-module-status')?.textContent || '', /项目读取失败/); } finally { await w.happyDOM.abort(); }
});
test('late deep link responses cannot open details after leaving the projects page', async () => {
  let resolveDetail!: (v: unknown) => void;
  const { w } = fixture('#/projects?recruitment=rec-slow', { getRecruitment: () => new Promise(resolve => { resolveDetail=resolve; }) });
  try { await tick(); w.location.hash='#/teams'; await tick(); resolveDetail({ title: '旧招募', professor: { name: '导师' } }); await tick(); assert.notEqual(w.document.querySelector('#dialog-title')?.textContent, '旧招募'); } finally { await w.happyDOM.abort(); }
});

test('failed recruitment and professor feeds preserve available historical projects', async () => {
  const { w } = fixture('#/projects', { getProjects: async () => ({ items: [{ id: 'available-project', title: '可用历史项目', status: 'completed', professors: [] }] }), getProjectRecruitments: async () => { throw new Error('招募读取失败'); }, getProfessors: async () => { throw new Error('导师读取失败'); } });
  try { await tick(); assert.ok(w.document.querySelector('[data-project-id="available-project"]')); assert.match(w.document.querySelector('#research-module-status')?.textContent || '', /招募读取失败/); assert.match(w.document.querySelector('#research-module-status')?.textContent || '', /导师读取失败/); } finally { await w.happyDOM.abort(); }
});
test('unavailable deep-linked details report failure while keeping the project list', async () => {
  const { w } = fixture('#/projects?project=removed', { getProjects: async () => ({ items: [{ id: 'available-project', title: '可用项目', status: 'active' }] }), getProject: async () => { throw new w.Error('项目不可访问'); } });
  try { await tick(); await tick(); assert.ok(w.document.querySelector('[data-project-id="available-project"]')); assert.match(w.document.querySelector('#research-module-status')?.textContent || '', /无法打开详情：项目不可访问/); } finally { await w.happyDOM.abort(); }
});
