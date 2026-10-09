import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Window } from 'happy-dom';

for (const topic of ['postgraduate', 'career']) {
  test(`${topic} uses the anonymous image for existing question avatars and preserves ordinary comment initials`, async () => {
    const base = new URL(`../../public/knowledge/${topic}/`, import.meta.url);
    const browser = new Window({
      url: `https://iwiki.example/iwiki/knowledge/${topic}/index.html`,
      settings: { disableJavaScriptEvaluation: false, disableCSSFileLoading: true },
    });
    try {
      browser.document.write(readFileSync(new URL('index.html', base), 'utf8').replace(/<script[^>]*>[\s\S]*?<\/script>/g, ''));
      browser.HTMLElement.prototype.scrollIntoView = function () {};
      browser.HTMLElement.prototype.scrollTo = function () {};
      const files = topic === 'postgraduate'
        ? ['source-data.js', 'content-core.js', 'content-trial.js', 'content-experiences.js', 'content-faq.js', 'demo-comments.js', 'wiki-app.js']
        : ['content.js', 'sources.js', 'wiki.js'];
      for (const file of files) {
        if (file === 'wiki-app.js') browser.eval("window.WIKI_DEMO_COMMENTS[0].type='question';");
        if (file === 'wiki.js') browser.eval("window.IWIKI.comments[0].type='question';");
        browser.eval(readFileSync(new URL(file, base), 'utf8'));
      }
      const badge = topic === 'postgraduate' ? '.demo-comment-badge' : '.tag';
      const cards = [...browser.document.querySelectorAll('.comment-card')];
      const questions = cards.filter(card => card.querySelector(badge));
      assert.ok(questions.length > 0);
      for (const card of questions) {
        const image = card.querySelector('img.comment-avatar')!;
        assert.equal(image?.getAttribute('src'), '../../default-avatars/4.jpg');
        assert.equal((image as any).src, 'https://iwiki.example/iwiki/default-avatars/4.jpg');
      }
      for (const card of cards.filter(card => !card.querySelector(badge))) assert.equal(card.querySelector('img.comment-avatar'), null);
    } finally { await browser.happyDOM.abort(); }
  });
}
