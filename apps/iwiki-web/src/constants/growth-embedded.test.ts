import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Window } from 'happy-dom';

for (const topic of ['postgraduate', 'career', 'research']) {
  test(`${topic} exposes growth navigation only in growth documents and sends a bounded host action`, async () => {
    const root = new URL(`../../public/knowledge/${topic}/`, import.meta.url);
    const w = new Window({ url: `https://iwiki.example/knowledge/${topic}/index.html`, settings: { disableJavaScriptEvaluation: false, disableCSSFileLoading: true } });
    const sent: unknown[] = [];
    const host = { postMessage: (message: unknown) => sent.push(message) };
    Object.defineProperty(w, 'parent', { value: host });
    try {
      w.document.write(readFileSync(new URL('index.html', root), 'utf8').replace(/<script[^>]*>[\s\S]*?<\/script>/g, ''));
      const outline = w.document.querySelector('aside.outline');
      const existing = outline?.innerHTML;
      w.eval(readFileSync(new URL('../embedded.js', root), 'utf8'));
      w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
      const nav = w.document.querySelector('[role="navigation"][aria-label="成长经验功能区"]');
      if (topic === 'research') { assert.equal(nav, null); return; }
      assert.ok(nav, 'growth documents must keep the module sidebar available');
      assert.equal(nav.querySelectorAll('a').length, 2);
      assert.equal(nav.querySelector('a[aria-current="page"]')?.textContent?.trim(), '成长经验');
      (nav.querySelector('a[data-growth-tab="featured"]') as any).click();
      assert.deepEqual(JSON.parse(JSON.stringify(sent.at(-1))), { type: 'iwiki-growth-navigate', tab: 'featured' });
      assert.ok(outline?.innerHTML.includes(existing!), 'chapter navigation and original content must be preserved');
      // Run the delivered application after insertion too: its chapter renderer must not overwrite the module links.
      w.HTMLElement.prototype.scrollIntoView = function() {}; w.HTMLElement.prototype.scrollTo = function() {}; w.scrollTo = function() {};
      const scripts = topic === 'career' ? ['content.js', 'sources.js', 'wiki.js'] : ['source-data.js', 'content-core.js', 'content-trial.js', 'content-experiences.js', 'content-faq.js', 'demo-comments.js', 'wiki-app.js'];
      Object.assign(w, { iwikiDiscussion: { list: async () => ({ comments: [] }) } });
      for (const file of scripts) w.eval(readFileSync(new URL(file, root), 'utf8'));
      assert.equal(nav.querySelectorAll('a').length, 2);
      assert.ok(outline!.querySelectorAll('nav a').length > 10);
      assert.ok(w.document.querySelectorAll('[data-anchor]').length > 20);
    } finally { await w.happyDOM.abort(); }
  });
}
