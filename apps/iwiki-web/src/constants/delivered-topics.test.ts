import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Window, HTMLButtonElement, HTMLTextAreaElement } from 'happy-dom';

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

for (const topic of ['research', 'postgraduate', 'career']) {
  test(`${topic} keeps Ch1pmunk as the discussion alias for existing and new questions`, async () => {
    const base = new URL(`../../public/knowledge/${topic}/`, import.meta.url);
    const browser = new Window({
      url: `https://iwiki.example/knowledge/${topic}/index.html${topic==='research'?'#/direction/blockchain':''}`,
      settings: { disableJavaScriptEvaluation: false, disableCSSFileLoading: true },
    });
    const host = { postMessage() {} };
    try {
      browser.document.write(readFileSync(new URL('index.html', base), 'utf8').replace(/<script[^>]*>[\s\S]*?<\/script>/g, ''));
      browser.HTMLElement.prototype.scrollIntoView = function () {};
      browser.HTMLElement.prototype.scrollTo = function () {};
      browser.scrollTo = function () {};
      Object.defineProperty(browser, 'parent', { value: host });
      // Standalone delivered guide retains its illustrative discussions; embedded persistence is tested separately.
      const files = topic === 'research'
        ? ['data.js', 'official.js', 'catalogue.js', 'migration.js', 'directions.js', 'guides.js', 'reading.js', 'app.js']
        : topic === 'postgraduate'
          ? ['source-data.js', 'content-core.js', 'content-trial.js', 'content-experiences.js', 'content-faq.js', 'demo-comments.js', 'wiki-app.js']
          : ['content.js', 'sources.js', 'wiki.js'];
      for (const file of files) browser.eval(readFileSync(new URL(file, base), 'utf8'));
      const identity = { type: 'iwiki-topic-user', user: { id: 'reader-42', name: '同学 <img src=x onerror=alert(1)>' } };
      const byline = topic === 'research' ? '.discussion-top > span:first-child' : topic === 'postgraduate' ? '.comment-author' : '.comment-byline > span:nth-child(2)';
      const authors = [...browser.document.querySelectorAll(byline)];
      assert.ok(authors.length > 0);
      assert.ok(authors.every(author => author.textContent!.startsWith('Ch1pmunk')));
      browser.dispatchEvent(new browser.MessageEvent('message', { source: host as never, origin: 'https://iwiki.example', data: identity }));
      assert.ok(browser.document.querySelector(byline)!.textContent!.startsWith('Ch1pmunk'));
      if (topic === 'research') {
        (browser.document.querySelector('[data-action="answer"][data-id="demo-blockchain-1"]') as HTMLButtonElement).click();
        (browser.document.querySelector('#answer-input') as HTMLTextAreaElement).value = '补充回答';
        (browser.document.querySelector('[data-action="save-answer"]') as HTMLButtonElement).click();
        assert.equal(browser.document.querySelector('[data-comment-id="demo-blockchain-1"] .discussion-top > span')!.textContent, 'Ch1pmunk');
        (browser.document.querySelector('[data-action="general-question"]') as HTMLButtonElement).click();
        browser.document.querySelector('textarea')!.value = '我的新问题';
        (browser.document.querySelector('[data-action="submit-comment"]') as HTMLButtonElement).click();
        const card = [...browser.document.querySelectorAll('.discussion-card')].find(el => el.textContent!.includes('我的新问题'))!;
        assert.equal(card.querySelector('.discussion-top > span')!.textContent, 'Ch1pmunk');
        (browser.document.querySelector('[data-action="search"]') as HTMLButtonElement).click();
        assert.ok(browser.document.querySelector('#knowledge-search'));
      }
      browser.dispatchEvent(new browser.MessageEvent('message', { source: host as never, origin: 'https://iwiki.example', data: { type: 'iwiki-topic-user', user: { id: 'reader-43', name: '另一同学' } } }));
      assert.ok(browser.document.querySelector(byline)!.textContent!.startsWith('Ch1pmunk'));
      if (topic === 'research') {
        const saved = [...browser.document.querySelectorAll('.discussion-card')].find(el => el.textContent!.includes('我的新问题'))!;
        assert.equal(saved.querySelector('.discussion-top > span')!.textContent, 'Ch1pmunk');
      }
    } finally {
      await browser.happyDOM.abort();
    }
  });
}
