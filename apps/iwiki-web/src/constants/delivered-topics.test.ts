import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Window, HTMLButtonElement } from 'happy-dom';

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

test('career reading links open full articles and FAQs and publish their anchors to the host', async () => {
  const base = new URL('../../public/knowledge/career/', import.meta.url);
  const browser = new Window({
    url: 'https://iwiki.example/knowledge/career/index.html#top',
    settings: { disableJavaScriptEvaluation: false, disableCSSFileLoading: true },
  });
  const messages: Array<{ type: string; hash: string }> = [];
  try {
    browser.document.write(readFileSync(new URL('index.html', base), 'utf8').replace(/<script[^>]*>[\s\S]*?<\/script>/g, ''));
    browser.HTMLElement.prototype.scrollIntoView = function () {};
    Object.defineProperty(browser, 'parent', { value: { postMessage: (data: { type: string; hash: string }) => messages.push(data) } });
    browser.eval(readFileSync(new URL('../embedded.js', base), 'utf8'));
    for (const file of ['content.js', 'sources.js', 'wiki.js']) browser.eval(readFileSync(new URL(file, base), 'utf8'));
    (browser.document.querySelector('#q-start-year [data-jump="game-interest-choice"]') as HTMLButtonElement).click();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(browser.document.getElementById('game-interest-choice-body')!.hasAttribute('hidden'), false);
    assert.equal(browser.document.querySelector('#game-interest-choice .article-trigger')!.getAttribute('aria-expanded'), 'true');
    assert.equal(messages.at(-1)?.type, 'iwiki-topic-hash');
    assert.equal(messages.at(-1)?.hash, '#game-interest-choice');
    browser.location.hash = '#q-start-year';
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(browser.document.getElementById('q-start-year')!.hasAttribute('open'), true);
    browser.location.hash = '#course-permission-limits';
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(browser.document.getElementById('q-pe-exams')!.hasAttribute('open'), true);
  } finally {
    await browser.happyDOM.abort();
  }
});
