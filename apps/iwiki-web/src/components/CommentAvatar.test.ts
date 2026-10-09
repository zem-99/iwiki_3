import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { parse, compileScript } from '@vue/compiler-sfc';
import { Window } from 'happy-dom';

const window = new Window();
for (const key of ['window', 'document', 'Element', 'HTMLElement', 'SVGElement', 'Node']) {
  Object.defineProperty(globalThis, key, { configurable: true, value: key === 'window' ? window : (window as any)[key] });
}
const { createApp, h, nextTick } = await import('vue');
const fixtures = [
  { id: 'qimp-imported', userName: 'Ch1pmunk', commentType: 'question', parentId: null, avatarUrl: 'https://example.org/private.jpg' },
  { id: 'qimp-missing-avatar', userName: 'Ch1pmunk', commentType: 'question', parentId: null },
  { id: 'ordinary-question', userName: 'Other reader', commentType: 'question', parentId: null, avatarUrl: 'https://example.org/other.jpg' },
  { id: 'ordinary-comment', userName: 'Ch1pmunk', commentType: 'comment', parentId: null, avatarUrl: 'https://example.org/comment.jpg' },
  { id: 'reply', userName: 'Ch1pmunk', commentType: 'question', parentId: 'qimp-imported', avatarUrl: 'https://example.org/reply.jpg' },
].map(comment => ({ ...comment, pageId: 'page', userId: 'reader', content: 'Comment', createdAt: '2026-10-01', updatedAt: '2026-10-01' }));
const bundle = await build({
  stdin: { contents: "export { default as Comment } from './components/CommentItem.vue'; export { default as PageComments } from './components/slides/PageLevelComments.vue'; export { default as Avatar } from '../../../packages/sse-ui/src/components/SlAvatar.vue'; export { default as Button } from '../../../packages/sse-ui/src/components/SlButton.vue';", resolveDir: resolve('apps/iwiki-web/src') },
  bundle: true, write: false, platform: 'node', format: 'esm', alias: { '@': resolve('apps/iwiki-web/src') }, define: { 'import.meta.env': '{}' },
  plugins: [{ name: 'real-comment-components', setup(builder) {
    builder.onResolve({ filter: /^vue$/ }, args => ({ path: import.meta.resolve(args.path), external: true }));
    builder.onResolve({ filter: /^@\/services\/api$/ }, () => ({ path: 'comment-api', namespace: 'fixture' }));
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: `export const api = {getPageComments: async () => ({comments:${JSON.stringify(fixtures)},annotations:${JSON.stringify(fixtures.map(c => ({ commentId: c.id, quote: 'doc:page' })))}})};` }));
    builder.onLoad({ filter: /\.vue$/ }, args => {
      const { descriptor } = parse(readFileSync(args.path, 'utf8'), { filename: args.path });
      return { contents: compileScript(descriptor, { id: args.path, inlineTemplate: true }).content, loader: 'ts', resolveDir: dirname(args.path) };
    });
  } }],
});
const components = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
for (const [url, avatarPath] of [['https://iwiki.ssemarket.cn/space/one/page/doc', '/default-avatars/4.jpg'], ['https://ssemarket.cn/iwiki/space/one/page/doc', '/iwiki/default-avatars/4.jpg']]) for (const surface of ['Comment', 'PageComments']) {
  test(`${surface} at ${url} replaces only Ch1pmunk top-level question avatars with SSE Market's anonymous avatar`, async () => {
    window.happyDOM.setURL(url);
    const root = window.document.createElement('div'); window.document.body.append(root);
    const app = createApp({ render: () => surface === 'Comment'
      ? h('div', fixtures.map(comment => h(components.Comment, { comment, pageId: 'page', viewerId: 'viewer' })))
      : h(components.PageComments, { pageId: 'page', marker: '', viewerId: 'viewer' }) });
    app.component('SlAvatar', components.Avatar);
    app.component('SlMarkdownView', { render: () => null });
    app.component('SlButton', components.Button);
    app.mount(root as unknown as Element);
    await new Promise(resolve => setTimeout(resolve, 0)); await nextTick();
    try {
      const selector = surface === 'Comment' ? '.comment-item__head img' : '.sl-comments__avatar';
      assert.deepEqual([...root.querySelectorAll(selector)].map(img => img.getAttribute('src')), [
        avatarPath, avatarPath, 'https://example.org/other.jpg', 'https://example.org/comment.jpg', 'https://example.org/reply.jpg',
      ]);
    } finally { app.unmount(); root.remove(); }
  });
}
