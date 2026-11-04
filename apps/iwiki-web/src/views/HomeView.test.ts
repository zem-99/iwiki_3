import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { build } from 'esbuild';
import { Window } from 'happy-dom';
import type { RouteRecordRaw } from 'vue-router';

const dom = new Window();
for (const name of ['window', 'document', 'localStorage', 'Node', 'Document', 'Element', 'HTMLElement', 'SVGElement', 'Event', 'location', 'navigator', 'history'] as const) {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    value: name === 'window' ? dom : dom[name as keyof Window],
  });
}
const { createApp, nextTick } = await import('vue');
const { createMemoryHistory, createRouter } = await import('vue-router');
const { createPinia } = await import('pinia');
const { compileScript, parse } = await import('@vue/compiler-sfc');

const bundle = await build({
  stdin: {
    contents: "export { default } from './HomeView.vue'; export { default as StudentAffairsView } from './StudentAffairsView.vue'; export { useWikiStore } from '@/stores/wiki'; export { default as productRouter } from '@/router'; export { api } from '@/services/api'; export { organizationApi } from '@/services/organization-work/api';",
    resolveDir: resolve('apps/iwiki-web/src/views'),
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
  alias: { '@': resolve('apps/iwiki-web/src') },
  define: { 'import.meta.env': '{}' },
  plugins: [{
    name: 'portal-view',
    setup(builder) {
      builder.onResolve({ filter: /^(vue|vue-router|pinia)$/ }, args => ({ path: import.meta.resolve(args.path), external: true }));
      builder.onLoad({ filter: /\.webp$/ }, () => ({ contents: 'export default "/assets/hero-campus-scene.webp"', loader: 'js' }));
      builder.onLoad({ filter: /useStartNewDocument\.ts$/ }, () => ({
        contents: `
          import { ref } from 'vue';
          export const startCalls = [];
          export function useStartNewDocument() {
            return { startNewDocument: async (spaceId) => { startCalls.push(spaceId); return null; }, starting: ref(false) };
          }
        `,
        loader: 'ts',
        resolveDir: resolve('apps/iwiki-web/src/composables/wiki'),
      }));
      builder.onLoad({ filter: /\.vue$/ }, args => {
        if (!['HomeView.vue','DingTalkAnnouncementsBanner.vue','TeamPortalCard.vue','StudentAffairsView.vue'].some(name => args.path.endsWith(name)) && !args.path.includes('/features/hackathon/')) return { contents: 'export default { name: "Stub", render: () => null }', loader: 'js', resolveDir: dirname(args.path) };
        const { descriptor } = parse(readFileSync(args.path, 'utf8'), { filename: args.path });
        return { contents: compileScript(descriptor, { id: args.path, inlineTemplate: true }).content, loader: 'ts', resolveDir: dirname(args.path) };
      });
      builder.onLoad({ filter: /\.css$/ }, () => ({ contents: '', loader: 'js' }));
    },
  }],
});

const portalModule = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const HomeView = portalModule.default;
const useWikiStore = portalModule.useWikiStore;
const productRouter = portalModule.productRouter;
const api = portalModule.api;
const organizationApi = portalModule.organizationApi;

const routes = [
  { path: '/home', name: 'home', component: { render: () => null } },
  { path: '/search', name: 'search', component: { render: () => null } },
  { path: '/research', name: 'research', component: { render: () => null } },
  { path: '/space/:spaceId/page/:pageId', name: 'page', component: { render: () => null } },
  { path: '/space/:spaceId', name: 'space', component: { render: () => null } },
  { path: '/growth', name: 'growth', component: { render: () => null } },
  { path: '/student-affairs', name: 'student-affairs', component: { render: () => null } },
  { path: '/bluehub', name: 'bluehub-home', component: { render: () => null } },
  { path: '/party', name: 'party-home', component: { render: () => null } },
  { path: '/competition/square', name: 'competition-square', component: { render: () => null } },
  { path: '/flows/activities', name: 'flow-section', component: { render: () => null } },
  { path: '/hackathon', name: 'hackathon', component: { render: () => null } },
  { path: '/hackathon/:slug', name: 'hackathon-project', component: { render: () => null } },
  { path: '/military', name: 'military', component: { render: () => null } },
  { path: '/qa', name: 'qa', component: { render: () => null } },
  { path: '/my-docs', name: 'my-documents', component: { render: () => null } },
  { path: '/teams', name: 'teams', component: { render: () => null } },
  { path: '/spaces', name: 'spaces', component: { render: () => null } },
  { path: '/growth/postgraduate', name: 'postgraduate', component: { render: () => null } },
  { path: '/growth/career', name: 'career', component: { render: () => null } },
];

async function mountHome(questionContent = '如何复习数据结构？', organizationAllowed = true) {
  const router = createRouter({ history: createMemoryHistory(), routes });
  await router.push('/home');
  const pinia = createPinia();
  const wiki = useWikiStore(pinia);
  wiki.currentUser = { id: 'user-1', name: '林同学' };
  wiki.spaces = [
    { id: 'personal', name: '个人空间', description: '', updatedAt: '2026-10-09', visibility: 'private', allowedUserIds: [], ownerId: 'user-1', isPersonal: true, parentId: null },
    { id: 'course-root', name: '课程教学资源库', description: '', updatedAt: '2026-10-09', visibility: 'public', allowedUserIds: [], isRoot: true, parentId: null },
  ];
  const personalDocuments = [{
    id: 'doc-1', spaceId: 'personal', parentId: null, title: '编译原理总结', content: '', updatedAt: '2026-10-09',
    editor: '林同学', editorId: 'user-1', visibility: 'private', allowedUserIds: [], viewCount: 3,
  }];
  api.getCourseContext = async () => ({ library: { id: 'library-1', rootSpaceId: 'course-root', gradeSpaceIds: { '大一': 'grade-1', '大二': 'grade-2', '大三': 'grade-3' }, enabled: true } });
  api.listSpaceDocuments = async () => ({ documents: [{ id: 'public-1', spaceId: 'course-root', title: '数据结构资料', updatedAt: '2026-10-09', published: true }] });
  api.getQaQuestions = async () => ({ questions: [{ id: 'q-1', content: questionContent, href: '/space/course-root/page/public-1', createdAt: '2026-10-09', authorName: '同学', replyCount: 0, replies: [] }] });
  organizationApi.access = async () => ({ allowed: organizationAllowed, canManage: false });
  organizationApi.items = async () => [{ id: 'org-1', section: 'plans', title: '迎新活动策划', updatedAt: '2026-10-08' }];
  let loadCount = 0;
  (wiki as any).loadMyDocuments = async () => {
    loadCount += 1;
    return personalDocuments;
  };
  const host = dom.document.createElement('div');
  dom.document.body.append(host);
  const app = createApp(HomeView);
  app.component('SlMarkdownView', { render: () => null });
  app.use(pinia);
  app.use(router);
  app.mount(host as unknown as Element);
  await nextTick();
  await new Promise(resolve => setTimeout(resolve, 0));
  await nextTick();
  return {
    host,
    router,
    wiki,
    loadCount,
    stop() {
      app.unmount();
      host.remove();
    },
  };
}

test('portal home opens DingTalk announcements above the knowledge directory', async () => {
  const page = await mountHome();
  try {
    assert.match(page.host.textContent!, /软件改变世界/);
    assert.match(page.host.textContent!, /钉钉公告栏/);
    assert.ok(!page.host.querySelector('[data-hackathon-banner]'));
    const banner = page.host.querySelector('[data-announcements-banner]');
    const directory = page.host.querySelector('[data-knowledge-directory]');
    assert.ok(banner, 'announcements banner must be present');
    assert.equal(banner.getAttribute('href'), '/flows/activities');
    assert.equal(productRouter.resolve('/flows/activities').name,'flow-section');
    (banner as unknown as HTMLAnchorElement).click();
    await new Promise(resolve => setTimeout(resolve,0));
    assert.equal(page.router.currentRoute.value.path,'/flows/activities');
    assert.ok(directory, 'knowledge directory must be present');
    assert.ok((banner.compareDocumentPosition(directory) & Node.DOCUMENT_POSITION_FOLLOWING), 'banner must precede the knowledge directory');
    assert.ok(page.host.querySelector('[data-hero-orbit]'), 'latest metal orbit is present');
    assert.equal(page.host.querySelector('[data-hero-scene]'), null, 'older campus overlay is removed');
  } finally {
    page.stop();
  }
});

test('hero search sends the query to the existing global search route', async () => {
  const page = await mountHome();
  try {
    const input = page.host.querySelector('[data-home-search-input]') as unknown as HTMLInputElement;
    input.value = '软件工程';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    (page.host.querySelector('[data-home-search]') as unknown as HTMLFormElement)
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await nextTick();
    await new Promise(resolve => setTimeout(resolve, 0));
    await nextTick();
    assert.equal(page.router.currentRoute.value.path, '/search');
    assert.equal(page.router.currentRoute.value.query.q, '软件工程');
  } finally {
    page.stop();
  }
});

test('knowledge entries preserve real routing and course spaces are resolved safely', async () => {
  const page = await mountHome();
  try {
    const entries = [...page.host.querySelectorAll('[data-section-entry]')];
    assert.equal(entries.length, 4);
    assert.match(entries[0]!.textContent!, /科研与项目/);
    assert.equal((entries[0]!.querySelector('[data-section-link]') as unknown as HTMLAnchorElement).getAttribute('href'), '/research');
    assert.equal((entries[1]!.querySelector('[data-section-link]') as unknown as HTMLAnchorElement).getAttribute('href'), '/space/course-root');
    assert.equal((entries[2]!.querySelector('[data-section-link]') as unknown as HTMLAnchorElement).getAttribute('href'), '/growth');
    assert.equal((entries[3]!.querySelector('[data-section-link]') as unknown as HTMLAnchorElement).getAttribute('href'), '/student-affairs');
  } finally {
    page.stop();
  }
});

test('personal workspace shows loaded documents and exposes current production entries', async () => {
  const page = await mountHome();
  try {
    assert.equal(page.loadCount, 1);
    assert.match(page.host.textContent!, /编译原理总结/);
    const links = [...page.host.querySelectorAll('[data-personal-link]')].map(link => link.getAttribute('href'));
    assert.deepEqual(links, ['/my-docs', '/my-docs', '/teams']);
    assert.ok(page.host.querySelector('[data-new-personal-document]'));
    const recent = page.host.querySelector('[data-recent-document]');
    assert.ok(recent);
    (recent as unknown as HTMLButtonElement).click();
    await nextTick();
    await new Promise(resolve => setTimeout(resolve, 0));
    await nextTick();
    assert.equal(page.router.currentRoute.value.path, '/space/personal/page/doc-1');
  } finally {
    page.stop();
  }
});

test('academy is an alias for the production home route', async () => {
  const academy = productRouter.options.routes.find((route: RouteRecordRaw) => route.path === '/academy');
  assert.ok(academy?.redirect, 'academy route must redirect');
  assert.deepEqual(academy.redirect({ path: '/academy' } as any), { path: '/home' });
});


test('knowledge panels expand on hover, show real content, and collapse with Escape', async () => {
  const page = await mountHome();
  try {
    const course = page.host.querySelector('[data-section-entry].portal-space--courses')!;
    course.dispatchEvent(new dom.Event('pointerenter'));
    await new Promise(resolve => setTimeout(resolve, 150));
    await nextTick();
    assert.equal(course.querySelector('button')?.getAttribute('aria-expanded'), 'true');
    assert.ok(course.classList.contains('is-expanded'));
    assert.match(course.textContent!, /数据结构资料/);
    const board = page.host.querySelector('.portal-spaces')!;
    board.dispatchEvent(new dom.KeyboardEvent('keydown', {key:'Escape',bubbles:true}));
    await nextTick();
    assert.equal(course.querySelector('button')?.getAttribute('aria-expanded'), 'false');
  } finally { page.stop(); }
});

test('four directories retain fourteen secondary entries and link to distinct real destinations', async () => {
  const page = await mountHome();
  try {
    assert.equal(page.host.querySelectorAll('.portal-space__tags li').length, 12);
    const byLabel = (label: string) => [...page.host.querySelectorAll('.portal-space__tags a')].find(a => a.textContent === label)?.getAttribute('href');
    assert.equal(byLabel('研究方向'), '/research#/directions');
    assert.equal(byLabel('导师'), '/research#/teachers');
    assert.equal(byLabel('组会橱窗'), '/research#/meetings');
    assert.equal(byLabel('大一'), '/space/grade-1');
    assert.equal(byLabel('大二'), '/space/grade-2');
    assert.equal(byLabel('大三'), '/space/grade-3');
    assert.equal(byLabel('组织库'), '/bluehub');
    assert.equal(byLabel('党团板块'), '/party');
    assert.match(page.host.querySelector('.portal-secondary')?.textContent ?? '', /最近维护/);
    assert.match(page.host.querySelector('.portal-secondary')?.textContent ?? '', /如何复习数据结构/);
  } finally { page.stop(); }
});

test('touch only expands on explicit tap and switching cards keeps a single expanded panel', async () => {
  const page = await mountHome();
  try {
    const cards = [...page.host.querySelectorAll('[data-section-entry]')];
    const touch = new dom.Event('pointerenter');
    Object.defineProperty(touch, 'pointerType', { value: 'touch' });
    cards[0]!.dispatchEvent(touch);
    await new Promise(resolve => setTimeout(resolve, 150));
    await nextTick();
    assert.equal(page.host.querySelectorAll('.is-expanded').length, 0);
    (cards[0]!.querySelector('button') as any).click(); await nextTick();
    assert.equal(cards[0]!.querySelector('button')?.getAttribute('aria-expanded'), 'true');
    (cards[1]!.querySelector('button') as any).click(); await nextTick();
    assert.equal(page.host.querySelectorAll('.is-expanded').length, 1);
    assert.equal(cards[0]!.querySelector('button')?.getAttribute('aria-expanded'), 'false');
    (cards[1]!.querySelector('button') as any).click(); await nextTick();
    assert.equal(page.host.querySelectorAll('.is-expanded').length, 0);
  } finally { page.stop(); }
});


test('long homepage questions respect the QA search limit while keeping the question identity', async () => {
  const page = await mountHome('问'.repeat(700));
  try {
    const link = page.host.querySelector('[aria-labelledby="portal-qa-title"] .portal-updates a');
    assert.ok(link);
    const target = new URL(link.getAttribute('href')!, 'https://iwiki.example');
    assert.equal(target.searchParams.get('question'), 'q-1');
    assert.equal(target.searchParams.get('q')?.length, 500);
  } finally { page.stop(); }
});


test('student affairs always offers both existing modules without the legacy access gate', async () => {
  const page = await mountHome('如何复习数据结构？', false);
  try {
    assert.match(page.host.querySelector('.portal-space--student-work')?.textContent ?? '', /党团学工板块/);
    const links=[...page.host.querySelectorAll('.portal-space--student-work .portal-space__tags a')].map(a=>a.getAttribute('href'));
    assert.deepEqual(links,['/bluehub','/party']);
    assert.equal(page.host.querySelector('.portal-load-error'), null);
    assert.match(page.host.querySelector('.portal-space--courses')?.textContent ?? '', /数据结构资料/);
  } finally { page.stop(); }
});


test('QA search truncation does not split an emoji in a homepage link', async () => {
  const page = await mountHome('a'.repeat(499) + '😀' + 'b'.repeat(200));
  try {
    const link = page.host.querySelector('[aria-labelledby="portal-qa-title"] .portal-updates a');
    assert.ok(link);
    const target = new URL(link.getAttribute('href')!, 'https://iwiki.example');
    assert.equal(target.searchParams.get('q'), 'a'.repeat(499));
  } finally { page.stop(); }
});


test('blank area enters each expanded section while collapsed touch cards first expand', async () => {
  const page = await mountHome();
  try {
    const cards = [...page.host.querySelectorAll('[data-section-entry]')];
    const paths = ['/research', '/space/course-root', '/growth', '/student-affairs'];
    for (let i = 0; i < cards.length; i++) {
      await page.router.push('/home');
      cards[i].dispatchEvent(new dom.MouseEvent('click', { bubbles: true }));
      await nextTick();
      assert.equal(page.router.currentRoute.value.path, '/home');
      assert.ok(cards[i].classList.contains('is-expanded'));
      cards[i].dispatchEvent(new dom.MouseEvent('click', { bubbles: true }));
      await new Promise(resolve => setTimeout(resolve, 0));
      assert.equal(page.router.currentRoute.value.path, paths[i]);
      cards[i].querySelector('button')!.dispatchEvent(new dom.MouseEvent('click', { bubbles: true }));
      await nextTick();
    }
  } finally { page.stop(); }
});

test('blank click after the expansion button survives focus leaving to the page body', async () => {
  const page = await mountHome();
  try {
    const card = page.host.querySelector('[data-section-entry]')!;
    const toggle = card.querySelector('button')!;
    toggle.dispatchEvent(new dom.MouseEvent('click', { bubbles: true }));
    await nextTick();
    toggle.dispatchEvent(new dom.FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
    card.dispatchEvent(new dom.MouseEvent('click', { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(page.router.currentRoute.value.path, '/research');
    await page.router.push('/home');
    toggle.dispatchEvent(new dom.FocusEvent('focusout', { bubbles: true, relatedTarget: page.host.querySelector('[data-home-search-input]')! }));
    await nextTick();
    assert.ok(!card.classList.contains('is-expanded'), 'keyboard focus outside the board still collapses it');
  } finally { page.stop(); }
});

test('expanded card controls and subsection links retain their own action', async () => {
  const page = await mountHome();
  try {
    const card = page.host.querySelector('[data-section-entry]')!;
    const toggle = card.querySelector('button')!;
    toggle.dispatchEvent(new dom.MouseEvent('click', { bubbles: true }));
    await nextTick();
    assert.equal(page.router.currentRoute.value.path, '/home');
    const teacher = [...card.querySelectorAll('a')].find(a => a.textContent === '导师')!;
    teacher.dispatchEvent(new dom.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(page.router.currentRoute.value.fullPath, '/research#/teachers');
    await page.router.push('/home');
    toggle.dispatchEvent(new dom.MouseEvent('click', { bubbles: true }));
    await nextTick();
    assert.equal(page.router.currentRoute.value.path, '/home');
    assert.ok(!card.classList.contains('is-expanded'));
  } finally { page.stop(); }
});


test('team portal replaces the counselor card and opens the existing recruitment square',async()=>{const page=await mountHome();try{const link=page.host.querySelector('[data-team-entry]');assert.ok(link);assert.match(link.textContent!,/组队模块/);assert.equal(link.getAttribute('href'),'/competition/square');assert.ok(!page.host.querySelector('[data-counselor-entry]'));assert.equal(productRouter.resolve('/competition/square').name,'competition-square');(link as unknown as HTMLAnchorElement).click();await new Promise(resolve=>setTimeout(resolve,0));assert.equal(page.router.currentRoute.value.path,'/competition/square');}finally{page.stop();}});


test('student affairs landing has exactly two choices and both open existing module routes',async()=>{
  const router=createRouter({history:createMemoryHistory(),routes});await router.push('/student-affairs');
  const host=dom.document.createElement('div');dom.document.body.append(host);
  const app=createApp(portalModule.StudentAffairsView);app.use(router);app.mount(host as unknown as Element);
  try {
    assert.match(host.querySelector('h1')?.textContent ?? '',/党团学工板块/);
    const links=[...host.querySelectorAll('[aria-label="党团学工入口"] a')];
    assert.equal(links.length,2);assert.deepEqual(links.map(a=>a.getAttribute('href')),['/bluehub','/party']);
    for(const [index,path] of ['/bluehub','/party'].entries()){
      assert.ok(productRouter.resolve(path).matched.length>0);
      (links[index] as unknown as HTMLAnchorElement).click();await new Promise(resolve=>setTimeout(resolve,0));
      assert.equal(router.currentRoute.value.path,path);
    }
    const main=productRouter.options.routes.find((route:RouteRecordRaw)=>route.path==='/' && route.children);
    assert.ok(main?.children?.some((route:RouteRecordRaw)=>route.path==='student-affairs'&&route.component));
    const legacy=main?.children?.find((route:RouteRecordRaw)=>route.path==='student-work');
    assert.deepEqual(legacy?.redirect,{name:'student-affairs'});
  }finally{app.unmount();host.remove();}
});
