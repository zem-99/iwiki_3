import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Window } from 'happy-dom';

test('navigating to an article or FAQ after loading the guide opens its full content', async () => {
  const base = new URL('../../public/knowledge/postgraduate/', import.meta.url);
  const browser = new Window({
    url: 'https://iwiki.example/knowledge/postgraduate/index.html#top',
    settings: { disableJavaScriptEvaluation: false, disableCSSFileLoading: true },
  });
  try {
    browser.document.write(readFileSync(new URL('index.html', base), 'utf8').replace(/<script[^>]*>[\s\S]*?<\/script>/g, ''));
    browser.HTMLElement.prototype.scrollIntoView = function () {};
    browser.HTMLElement.prototype.scrollTo = function () {};
    for (const file of ['source-data.js', 'content-core.js', 'content-trial.js', 'content-experiences.js', 'content-faq.js', 'demo-comments.js', 'wiki-app.js']) {
      browser.eval(readFileSync(new URL(file, base), 'utf8'));
    }
    const article = browser.document.getElementById('qualification-formula')!;
    assert.equal(article.classList.contains('expanded'), false);
    browser.location.hash = '#qualification-formula';
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(article.classList.contains('expanded'), true);
    const faq = browser.document.querySelector('details')!;
    assert.equal(faq.open, false);
    browser.location.hash = `#${faq.id}`;
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(faq.open, true);
  } finally {
    await browser.happyDOM.abort();
  }
});
