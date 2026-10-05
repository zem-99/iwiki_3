import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { compileScript, parse } from '@vue/compiler-sfc';
import { createSSRApp, h } from 'vue';
import { renderToString } from '@vue/server-renderer';
import { createMemoryHistory, createRouter } from 'vue-router';

const require = createRequire(import.meta.url);
const bundle = await build({
  stdin: { contents: "export { default } from './CourseNavigation.vue'; export { default as Card } from './CourseCard.vue'; export { default as LibraryContent } from './CourseLibraryContent.vue';", resolveDir: resolve('apps/iwiki-web/src/components/course-resources') },
  bundle: true, write: false, platform: 'node', format: 'esm',
  alias: { '@': resolve('apps/iwiki-web/src') },
  define: { 'import.meta.env': '{}' },
  plugins: [{ name: 'actual-vue-component', setup(builder) {
    builder.onResolve({ filter: /^(vue|vue-router)$/ }, args => ({ path: pathToFileURL(require.resolve(args.path)).href, external: true }));
    builder.onLoad({ filter: /\.vue$/ }, args => {
      const { descriptor } = parse(readFileSync(args.path, 'utf8'), { filename: args.path });
      return { contents: compileScript(descriptor, { id: args.path, inlineTemplate: true }).content, loader: 'ts', resolveDir: dirname(args.path) };
    });
    builder.onLoad({ filter: /\.png$/ }, () => ({ contents: 'export default "/synthetic-preview-image.png"', loader: 'js' }));
  } }],
});
const components = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const Navigation = components.default;
async function render(open = false, component = Navigation, props: Record<string, unknown> = {}) {
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/space/:spaceId', name: 'space', component: { render: () => null } },
    { path: '/me', name: 'profile', component: { render: () => null } },
    { path: '/spaces', name: 'spaces', component: { render: () => null } },
    { path: '/my-docs', name: 'my-documents', component: { render: () => null } },
  ] });
  await router.push('/space/grade-one');
  const app = createSSRApp({ render: () => h(component, { rootSpaceId: 'library-root', open, ...props }) });
  app.use(router);
  return renderToString(app);
}

test('course sidebar contains exactly the two frozen module navigation links', async () => {
  const html = await render();
  const navigation = html.slice(html.indexOf('<nav'), html.indexOf('</nav>'));
  assert.equal((navigation.match(/<a /g) ?? []).length, 2);
  assert.match(navigation, /href="\/space\/library-root"/);
  assert.match(navigation, /href="\/spaces"/);
  assert.match(navigation, />课程资源库</);
  assert.match(navigation, />返回主页</);
  assert.doesNotMatch(navigation, /教师资源|科研项目|活动文档|经验分享|回收站|待接入|大一|贡献资料|管理/);
});

test('the active course module link has current-page semantics without selecting the host home', async () => {
  const html = await render();
  assert.equal((html.match(/aria-current="page"/g) ?? []).length, 1);
  assert.match(html, /aria-current="page"/);
});

test('mobile drawer keeps its open state and accessible close control', async () => {
  assert.doesNotMatch(await render(false), /course-navigation--open/);
  assert.match(await render(true), /course-navigation--open/);
  assert.match(await render(true), /aria-label="关闭课程导航"/);
});

test('home attachment warning remains readable in the compact hero status area before the cards', async () => {
  const html = await render(false, components.LibraryContent, { courses: [], notice: '附件平台授权尚未验证，暂不可下载原文件。' });
  const status = html.indexOf('class="course-library__status"');
  const body = html.indexOf('class="course-library__body"');
  assert.ok(status > 0 && status < body);
  assert.match(html.slice(status, body), /role="status"[^>]*>附件平台授权尚未验证，暂不可下载原文件。/);
  assert.doesNotMatch(html.slice(body), /附件平台授权尚未验证/);
  assert.equal((html.match(/class="course-library__grade-name"/g) ?? []).length, 3);
  assert.doesNotMatch(html, />大四<|>其他</);
});


test('compact course cards retain only the name and optional image with the real document link', async () => {
  const course = { id: 'course', libraryId: 'lib', indexPageId: 'index', name: '数据结构', grade: '大一', introduction: '不得显示的简介', coverUrl: null, teacherIds: [], version: 1 };
  const html = await render(false, components.Card, { course, spaceId: 'grade' });
  assert.match(html, /数据结构/);
  assert.match(html, /href="\/space\/grade\/page\/index"/);
  assert.doesNotMatch(html, /不得显示的简介|<img/);
  const image = await render(false, components.Card, { course: { ...course, coverUrl: '/cover.png' }, spaceId: 'grade' });
  assert.match(image, /src="\/cover.png"/);
  const css = readFileSync(resolve('apps/iwiki-web/src/components/course-resources/CourseCard.vue'), 'utf8').split('<style scoped>')[1];
  const desktopMinHeight = Number(css.match(/min-height:\s*(\d+)px/)?.[1]);
  assert.ok(desktopMinHeight <= 140, 'course-name cards must not retain a 241px empty frame');
});
