import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { parse, compileScript } from '@vue/compiler-sfc';
import { Window } from 'happy-dom';

const window = new Window();
for (const name of ['window', 'document', 'navigator', 'Node', 'Element', 'HTMLElement', 'SVGElement', 'Event', 'File'] as const) {
  Object.defineProperty(globalThis, name, { value: name === 'window' ? window : window[name as keyof Window], configurable: true });
}
const dialogProto = (window as unknown as { HTMLDialogElement?: { prototype: Record<string, unknown> } }).HTMLDialogElement?.prototype;
if (dialogProto) {
  if (typeof dialogProto.showModal !== 'function') dialogProto.showModal = function (this: Element) { this.setAttribute('open', ''); };
  if (typeof dialogProto.close !== 'function') dialogProto.close = function (this: Element) { this.removeAttribute('open'); };
}
const { createApp, h, nextTick, reactive } = await import('vue');
const require = createRequire(import.meta.url);
const bundle = await build({
  entryPoints: [resolve('apps/iwiki-web/src/components/course-resources/CourseContributionModal.vue')],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
  alias: { '@': resolve('apps/iwiki-web/src') },
  plugins: [{
    name: 'real-contribution-component',
    setup(builder) {
      builder.onResolve({ filter: /^vue$/ }, args => ({ path: pathToFileURL(require.resolve(args.path)).href, external: true }));
      builder.onLoad({ filter: /\.vue$/ }, args => {
        const { descriptor } = parse(readFileSync(args.path, 'utf8'), { filename: args.path });
        return { contents: compileScript(descriptor, { id: args.path, inlineTemplate: true }).content, loader: 'ts', resolveDir: dirname(args.path) };
      });
    },
  }],
});
const Component = (await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'))).default;
const library = { id: 'library', enabled: true, attachmentMode: 'blocked', rootSpaceId: 'root', gradeSpaceIds: { 大一: 'grade-one' }, version: 1 };
const course = { id: 'course-1', libraryId: 'library', indexPageId: 'index', name: '高等数学', grade: '大一', introduction: '', coverUrl: null, teacherIds: [], version: 1 };

test('贡献弹窗先上屏后取数：目录未到位时锁定表单并提示，到位后自动预选当前课程', async () => {
  const client = { uploadCourseFile: async () => { throw new Error('目录未就绪不应发生上传'); } };
  const state = reactive({ optionsLoading: true, courses: [] as Array<typeof course> });
  const container = window.document.createElement('div');
  window.document.body.append(container);
  const app = createApp({
    render: () => h(Component, {
      open: true, client, library, teachers: [], initialCourseId: 'course-1',
      optionsLoading: state.optionsLoading, courses: state.courses,
    }),
  });
  try {
    app.mount(container as unknown as Element);
    await nextTick();
    // 目录未到位：弹窗已经上屏，但表单锁定且给出加载提示，提交不可用
    assert.match(container.querySelector('.options-loading')?.textContent ?? '', /正在加载课程与教师列表/);
    assert.equal((container.querySelector('fieldset') as unknown as HTMLFieldSetElement).disabled, true);
    const submit = () => [...container.querySelectorAll('button')].find(button => /上传资料/.test(button.textContent ?? ''));
    assert.equal(submit()?.disabled, true);
    // 目录到位：提示消失、表单解锁，并且预选中了 initialCourseId
    state.optionsLoading = false;
    state.courses = [course];
    await nextTick();
    assert.equal(container.querySelector('.options-loading'), null);
    assert.equal((container.querySelector('fieldset') as unknown as HTMLFieldSetElement).disabled, false);
    assert.equal((container.querySelector('#contribution-grade') as unknown as HTMLSelectElement).value, '大一');
    assert.equal((container.querySelector('#contribution-course') as unknown as HTMLSelectElement).value, 'course-1');
  } finally {
    app.unmount();
    container.remove();
  }
});
