import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
globalThis.window = win as unknown as typeof globalThis['window'];
globalThis.document = win.document as unknown as Document;
globalThis.Node = win.Node as unknown as typeof Node;
globalThis.HTMLElement = win.HTMLElement as unknown as typeof HTMLElement;

const { parseVideoReference } = await import('./video-embed.js');
const { verifyVideoReference } = await import('./video-embed.js');
const { renderMarkdownToHtml } = await import('./render-markdown.js');
const {
  markdownToEditableHtml,
  editableHtmlToMarkdown,
} = await import('./md-html.js');
const { Editor } = await import('@tiptap/core');
const { default: StarterKit } = await import('@tiptap/starter-kit');
const { CaptionWidgets } = await import('./caption-widgets.js');
const { renderVideoEmbedNodeHtml, VideoEmbed } = await import('./video-node.js');

test('parses marketplace video IDs and URLs', () => {
  assert.equal(parseVideoReference('8'), 8);
  assert.equal(parseVideoReference('/video/8'), 8);
  assert.equal(parseVideoReference('https://ssemarket.cn/video/8'), 8);
  assert.equal(parseVideoReference('https://www.ssemarket.cn/video/8'), 8);
  assert.equal(parseVideoReference('https://ssemarket.cn/new/video/8'), 8);
  assert.equal(parseVideoReference('https://www.ssemarket.cn/new/video/8'), 8);
  assert.equal(parseVideoReference('https://ssemarket.cn/embed/video/8'), 8);
  assert.equal(parseVideoReference('https://ssemarket.cn/new/video/8?from=iwiki#top'), 8);
  assert.equal(parseVideoReference('https://example.com/video/8'), null);
  assert.equal(parseVideoReference('http://localhost/video/8'), null);
  assert.equal(parseVideoReference('http://127.0.0.1/video/8'), null);
  assert.equal(parseVideoReference('https://ssemarket.cn/new/video/abc'), null);
});

test('verifies that a parsed marketplace video exists', async () => {
  const fetchMock = (async () =>
    new Response(JSON.stringify({ code: 200, data: { video: { title: '媒体链路测试片段' } } }), { status: 200 })
  ) as typeof fetch;

  const result = await verifyVideoReference('https://ssemarket.cn/new/video/8?from=iwiki', fetchMock);

  assert.deepEqual(result, {
    ok: true,
    videoID: 8,
    title: '媒体链路测试片段',
  });
});

test('rejects an unavailable marketplace video without inserting it', async () => {
  const fetchMock = (async () =>
    new Response(JSON.stringify({ code: 400, data: null, msg: '视频不存在' }), { status: 200 })
  ) as typeof fetch;

  const result = await verifyVideoReference('https://ssemarket.cn/new/video/999999', fetchMock);

  assert.deepEqual(result, {
    ok: false,
    message: '没有找到这个集市视频',
  });
});

test('explains why a link is not a marketplace video', async () => {
  const fetchMock = (async () => new Response('', { status: 200 })) as typeof fetch;

  const empty = await verifyVideoReference('   ', fetchMock);
  const wrongHost = await verifyVideoReference('https://example.com/new/video/8', fetchMock);
  const wrongPath = await verifyVideoReference('https://ssemarket.cn/new/post/8', fetchMock);

  assert.deepEqual(empty, { ok: false, message: '请输入集市视频 ID 或链接' });
  assert.deepEqual(wrongHost, { ok: false, message: '仅支持集市视频链接' });
  assert.deepEqual(wrongPath, { ok: false, message: '链接里没有视频编号' });
});

test('renders an exact video block as a constrained iframe', () => {
  const html = renderMarkdownToHtml('Before\n\n{{video:8}}\n\nAfter');

  assert.match(html, /<iframe[^>]+src="https:\/\/ssemarket\.cn\/embed\/video\/8"/);
  assert.match(html, /loading="lazy"/);
  assert.match(html, /sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"/);
  assert.doesNotMatch(html, /\{\{video:8\}\}/);
});

test('does not turn malformed video syntax into an iframe', () => {
  const html = renderMarkdownToHtml('{{video:8x}}');

  assert.match(html, /\{\{video:8x\}\}/);
  assert.doesNotMatch(html, /<iframe/);
});

test('preserves video blocks through the WYSIWYG markdown round trip', () => {
  const html = markdownToEditableHtml('Before\n\n{{video:8}}\n');
  const root = document.createElement('div');

  root.innerHTML = html;
  assert.match(html, /class="sl-md-video-card"[^>]+data-video-id="8"/);
  assert.match(html, /contenteditable="false"/);
  assert.equal(editableHtmlToMarkdown(root), 'Before\n\n{{video:8}}\n');
});

test('renders block video nodes as editor cards and readonly players', () => {
  type TestDOMOutput = [tag: string, attrs: Record<string, unknown>, ...children: unknown[]];
  const editorCard = renderVideoEmbedNodeHtml(8, { readonly: false }) as TestDOMOutput | null;
  const readonlyPlayer = renderVideoEmbedNodeHtml(8, { readonly: true }) as TestDOMOutput | null;

  assert(editorCard);
  assert(readonlyPlayer);
  const editorAttrs = editorCard[1];
  const readonlyAttrs = readonlyPlayer[1];
  assert.equal(editorCard[0], 'figure');
  assert.match(String(editorAttrs['data-video-id']), /^8$/);
  assert.match(String(editorAttrs.class), /sl-md-video-card/);
  assert.equal(readonlyPlayer[0], 'iframe');
  assert.equal(readonlyAttrs.src, 'https://ssemarket.cn/embed/video/8');
  assert.equal(renderVideoEmbedNodeHtml(0, { readonly: false }), null);
});

test('uses readonly video players in the universal document viewer', () => {
  const blockEditor = readFileSync(new URL('../components/SlBlockEditor.vue', import.meta.url), 'utf8');

  assert.ok(
    /\bVideoEmbed\.configure\(\{\s*readonly:\s*props\.readonly,\s*renderCaption:\s*false\s*\}\)/.test(blockEditor),
    'The block editor must pass its readonly mode to the video node',
  );
});

test('keeps one saved video caption when switching from editor card to viewer', () => {
  for (const readonly of [false, true]) {
    const element = document.createElement('div');
    const editor = new Editor({
      element,
      editable: !readonly,
      extensions: [StarterKit, VideoEmbed.configure({ readonly, renderCaption: false }), CaptionWidgets],
      content: { type: 'doc', content: [{ type: 'videoEmbed', attrs: { videoID: 8, caption: 'Existing caption' } }] },
    });
    try {
      assert.equal(element.querySelectorAll('iframe').length, Number(readonly));
      assert.equal(element.querySelectorAll('.sl-md-video-card').length, Number(!readonly));
      assert.equal(element.querySelectorAll('.sl-caption-widget, figcaption').length, 1);
      assert.equal(element.querySelector('.sl-caption-widget')?.textContent, 'Existing caption');
    } finally {
      editor.destroy();
    }
  }
});
