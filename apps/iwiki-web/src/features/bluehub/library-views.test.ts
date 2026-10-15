import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { parse, compileScript } from '@vue/compiler-sfc';
import { Window } from 'happy-dom';
const window = new Window({ url: 'http://localhost/bluehub' });
for (const key of ['window', 'document', 'navigator', 'history', 'Node', 'Document', 'ShadowRoot', 'Element', 'HTMLElement', 'SVGElement', 'File', 'Event', 'CustomEvent', 'localStorage'] as const) Object.defineProperty(globalThis, key, { value: key === 'window' ? window : window[key as keyof Window], configurable: true });
const { createApp, h, nextTick } = await import('vue');
const { createRouter, createMemoryHistory } = await import('vue-router');
const require = createRequire(import.meta.url);
const flush = async () => { await new Promise(resolve => setImmediate(resolve)); await nextTick(); };
let cached: any;
async function load() {
  if (cached) return cached;
  const bundle = await build({ stdin: { contents: "export {default as Atlas} from './BlueHubAtlas.vue'; export {default as Library} from './BlueHubLibrary.vue'; export {default as DocumentView} from './BlueHubDocument.vue'; export {useBlueHub} from './store';", resolveDir: resolve('apps/iwiki-web/src/features/bluehub') }, bundle: true, write: false, platform: 'node', format: 'esm', define: { 'import.meta.env': JSON.stringify({ BASE_URL: '/' }) }, plugins: [{ name: 'library-vue', setup(builder) {
    builder.onResolve({ filter: /^(vue|vue-router)$/ }, args => ({ path: args.path === 'vue-router' ? import.meta.resolve(args.path) : pathToFileURL(require.resolve(args.path)).href, external: true }));
    builder.onLoad({ filter: /\.vue$/ }, args => { const { descriptor } = parse(readFileSync(args.path, 'utf8'), { filename: args.path }); return { contents: compileScript(descriptor, { id: args.path, inlineTemplate: true }).content, loader: 'ts', resolveDir: dirname(args.path) }; });
  } }] });
  cached = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64')); return cached;
}
async function mount(component: any, path: string) {
  const routes = [['/bluehub', 'bluehub-home'], ['/bluehub/people/:memberId', 'bluehub-person'], ['/bluehub/people/:memberId/report', 'bluehub-report'], ['/bluehub/atlas', 'bluehub-atlas'], ['/bluehub/library', 'bluehub-library'], ['/bluehub/library/:documentId', 'bluehub-document']].map(([path, name]) => ({ path, name, component: { render: () => null } }));
  const router = createRouter({ history: createMemoryHistory(), routes }); await router.push(path); const container = document.createElement('div'); document.body.append(container); const app = createApp({ render: () => h(component) }); app.use(router); app.mount(container); await flush();
  return { container, router, close() { app.unmount(); container.remove(); } };
}
function click(container: HTMLElement, text: string) { const button = [...container.querySelectorAll('button')].find(item => item.textContent?.includes(text)); assert.ok(button, text); button.click(); }
function search(container: HTMLElement, value: string) { const input = container.querySelector('input[type=search]') as HTMLInputElement; input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); }
test('library deep links filter real shared documents, search tags, and toggle list view', async () => {
  const { Library, useBlueHub } = await load(); const hub = useBlueHub(); hub.setRole('student'); const project = hub.state.projects[0]; const page = await mount(Library, `/bluehub/library?project=${project.id}`);
  try {
    let cards = [...page.container.querySelectorAll('.document-card')];
    assert.equal(cards.length, hub.state.documents.filter((doc: any) => doc.shared && doc.projectId === project.id && hub.canReadDocument(doc)).length);
    const category = hub.state.categories[0]; click(page.container, category.name); await flush(); assert.equal(page.router.currentRoute.value.query.category, category.id);
    search(page.container, '不存在的资料关键词'); await flush(); assert.equal(page.container.querySelectorAll('.document-card').length, 0);
    click(page.container, '查看全部资料'); await flush(); assert.equal(page.router.currentRoute.value.query.project, undefined); assert.equal(page.router.currentRoute.value.query.category, undefined);
    search(page.container, '可复用资料'); await flush(); assert.ok(page.container.querySelectorAll('.document-card').length > 0);
    (page.container.querySelector('[aria-label="列表排列"]') as HTMLButtonElement).click(); await flush(); assert.ok(page.container.querySelector('.document-collection.list'));
    hub.setRole('visitor'); await flush(); assert.equal([...page.container.querySelectorAll('button')].some(item => item.textContent?.includes('上传资料')), false);
  } finally { page.close(); }
});
test('atlas year tabs filter members by cohort and projects honor shared IDs', async () => {
  const { Atlas, useBlueHub } = await load(); const hub = useBlueHub(); const page = await mount(Atlas, '/bluehub/atlas');
  try {
    click(page.container, '2026'); await flush(); const veteran = hub.state.members.find((member: any) => member.years.includes(2026)); assert.ok(veteran);
    search(page.container, veteran.name); await flush(); const node = [...page.container.querySelectorAll('.member-node')].find(item => item.textContent?.includes(veteran.name)) as HTMLButtonElement; assert.ok(node); node.click(); await flush();
    const inspector = page.container.querySelector('.graph-inspector')!; assert.match(inspector.textContent!, new RegExp(veteran.college)); assert.ok(inspector.textContent!.includes('参与的项目')); assert.ok(inspector.querySelector('.inspector-cta'));
    const newcomer = hub.state.members.find((member: any) => member.id.startsWith('partner-')); assert.ok(newcomer);
    search(page.container, newcomer.name); await flush(); assert.equal(page.container.querySelectorAll('.member-node').length, 0, 'partners who joined in 2028 must not appear in the 2026 cohort');
    click(page.container, '2028'); await flush(); search(page.container, newcomer.name); await flush(); assert.ok(page.container.querySelector('.member-node'));
    click(page.container, '项目生态'); await flush(); const project = hub.state.projects[1]; const nodes = [...page.container.querySelectorAll('.project-node')] as HTMLButtonElement[]; nodes.find(item => item.textContent?.includes(project.name))!.click(); await flush(); assert.match(page.container.querySelector('.graph-inspector')!.textContent!, new RegExp(project.name)); assert.ok(page.container.querySelector(`a[href*="project=${project.id}"]`));
    const world = page.container.querySelector('.graph-world') as HTMLElement; const before = world.style.transform; const canvas = page.container.querySelector('.graph-canvas')!; canvas.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }) as unknown as Event); await flush(); assert.notEqual(world.style.transform, before);
  } finally { page.close(); }
});
test('document renders actual sections and denies private attachments before local file access', async () => {
  const { DocumentView, useBlueHub } = await load(); const hub = useBlueHub(); hub.setRole('student'); const shared = hub.state.documents.find((doc: any) => doc.shared); const page = await mount(DocumentView, `/bluehub/library/${shared.id}`);
  try { assert.equal(page.container.querySelectorAll('.paper-body h3').length, shared.content.length); assert.match(page.container.querySelector('.paper-body')!.textContent!, /实践|协作/); assert.ok(page.container.querySelector('.export-menu')); } finally { page.close(); }
  const privateDoc = hub.state.documents.find((doc: any) => !doc.shared && hub.state.experiences.find((experience: any) => experience.id === doc.experienceId)?.visibility === 'private'); assert.ok(privateDoc);
  const originalKey = privateDoc.fileKey; privateDoc.fileKey = 'never-open-private-key'; let opens = 0; Object.defineProperty(globalThis, 'indexedDB', { value: { open() { opens++; throw new Error('Private file must not be opened'); } }, configurable: true }); hub.setRole('teacher'); const denied = await mount(DocumentView, `/bluehub/library/${privateDoc.id}`);
  try { assert.match(denied.container.textContent!, /无法打开/); assert.doesNotMatch(denied.container.textContent!, new RegExp(privateDoc.title)); assert.equal(denied.container.querySelector('iframe,img,.export-menu'), null); assert.equal(opens, 0); } finally { denied.close(); privateDoc.fileKey = originalKey; delete (globalThis as any).indexedDB; }
  const unknown = await mount(DocumentView, '/bluehub/library/not-found'); try { assert.match(unknown.container.textContent!, /链接不完整/); } finally { unknown.close(); }
});
