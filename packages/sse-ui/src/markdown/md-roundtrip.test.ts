import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';

const win = new Window();
globalThis.window = win as unknown as typeof globalThis['window'];
globalThis.document = win.document as unknown as Document;
globalThis.Node = win.Node as unknown as typeof Node;
globalThis.HTMLElement = win.HTMLElement as unknown as typeof HTMLElement;

const { markdownToEditableHtml, editableHtmlToMarkdown } = await import('./md-html.js');

function rootOf(html: string): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = html;
  return root;
}

const htmlCases: { name: string; html: string }[] = [
  { name: 'plain', html: '<p>a</p>' },
  { name: 'interior-1-empty', html: '<p>a</p><p><br></p><p>b</p>' },
  { name: 'interior-2-empty', html: '<p>a</p><p><br></p><p><br></p><p>b</p>' },
  { name: 'interior-3-empty', html: '<p>a</p><p><br></p><p><br></p><p><br></p><p>b</p>' },
  { name: 'leading-empty', html: '<p><br></p><p>a</p>' },
  { name: 'leading-2-empty', html: '<p><br></p><p><br></p><p>a</p>' },
  { name: 'trailing-empty', html: '<p>a</p><p><br></p>' },
  { name: 'trailing-2-empty', html: '<p>a</p><p><br></p><p><br></p>' },
  { name: 'only-empty', html: '<p><br></p>' },
  { name: 'heading-para-empty', html: '<h1>T</h1><p><br></p><p>x</p>' },
  { name: 'softbreak', html: '<p>a<br>b</p>' },
  { name: 'list', html: '<ul><li>a</li><li>b</li></ul>' },
  { name: 'list-para-empty', html: '<ul><li>a</li></ul><p><br></p><p>c</p>' },
  { name: 'hr', html: '<hr>' },
  { name: 'quote', html: '<blockquote><p>q</p></blockquote>' },
  { name: 'para-heading-empty', html: '<p>a</p><h2>T</h2><p><br></p><p>b</p>' },
];

const mdCases: { name: string; md: string }[] = [
  { name: 'legacy-single-nl', md: 'a\n' },
  { name: 'double-nl', md: 'a\n\n' },
  { name: 'triple-nl', md: 'a\n\n\n' },
  { name: 'quad-nl', md: 'a\n\n\n\n' },
  { name: 'leading-blank', md: '\na\n' },
  { name: 'leading-2-blank', md: '\n\na\n' },
  { name: 'interior-blanks', md: 'a\n\n\n\nb\n' },
  { name: 'empty-doc', md: '' },
  { name: 'spaces-only', md: '   ' },
];

test('html → md → html → md round trip', () => {
  const fails: string[] = [];
  for (const c of htmlCases) {
    const md1 = editableHtmlToMarkdown(rootOf(c.html));
    const html2 = markdownToEditableHtml(md1);
    const md2 = editableHtmlToMarkdown(rootOf(html2));
    const mdStable = md1 === md2;
    const htmlStable = html2 === c.html;
    if (!mdStable || !htmlStable) {
      fails.push(
        `[${c.name}] md1=${JSON.stringify(md1)} md2=${JSON.stringify(md2)} html2=${JSON.stringify(html2)}`
      );
    }
  }
  if (fails.length) console.log('HTML CASES FAILED:\n' + fails.join('\n'));
  assert.equal(fails.length, 0, 'html round trip');
});

test('md → html → md → html roundtrip', () => {
  const fails: string[] = [];
  const extraMdCases: { name: string; md: string }[] = [
    { name: 'canonical-e', md: '\n' },
    { name: 'canonical-ee', md: '\n\n' },
    { name: 'canonical-ee-content', md: 'a\n\n\n\n\n' },
  ];
  for (const c of [...mdCases, ...extraMdCases]) {
    const html1 = markdownToEditableHtml(c.md);
    const md2 = editableHtmlToMarkdown(rootOf(html1));
    const html2 = markdownToEditableHtml(md2);
    const md3 = editableHtmlToMarkdown(rootOf(html2));
    // 一跳后必须稳定：html 不再变化、md 不再变化（输入可以是任意非规范 markdown）
    if (html2 !== html1 || md3 !== md2) {
      fails.push(
        `[${c.name}] in=${JSON.stringify(c.md)} html1=${JSON.stringify(html1)} html2=${JSON.stringify(html2)} md2=${JSON.stringify(md2)} md3=${JSON.stringify(md3)}`
      );
    }
  }
  if (fails.length) console.log('MD CASES FAILED:\n' + fails.join('\n'));
  assert.equal(fails.length, 0, 'md round trip');
});
