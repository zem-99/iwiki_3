const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { test } = require('node:test');

const root = path.resolve(__dirname, '../apps/iwiki-web/public/knowledge/research-medicine');

function loadDataContext() {
  const window = {};
  const ctx = vm.createContext({ window }, { codeGeneration: { strings: false, wasm: false } });
  vm.runInContext(fs.readFileSync(path.join(root, 'data.js'), 'utf8'), ctx, { filename: 'data.js', timeout: 2000 });
  return window.MEDICINE_RESEARCH_DATA;
}

async function createAppWindow(initialHash = '#/') {
  const { Window } = await import('happy-dom');
  const browser = new Window({
    url: `https://iwiki.example/knowledge/research-medicine/index.html${initialHash}`,
    settings: {
      disableJavaScriptEvaluation: false,
      disableJavaScriptFileLoading: true,
      disableCSSFileLoading: true,
      disableIframePageLoading: true
    }
  });
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  browser.document.write(html.replace(/<script[^>]*>[\s\S]*?<\/script>/g, ''));
  browser.HTMLElement.prototype.scrollIntoView = function () {};
  browser.scrollTo = function () {};
  if (!browser.HTMLDialogElement.prototype.showModal) {
    browser.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  }
  if (!browser.HTMLDialogElement.prototype.close) {
    browser.HTMLDialogElement.prototype.close = function () { this.open = false; };
  }
  browser.eval(fs.readFileSync(path.join(root, 'data.js'), 'utf8'));
  browser.eval(fs.readFileSync(path.join(root, 'app.js'), 'utf8'));
  return browser;
}

const tick = () => new Promise(resolve => setTimeout(resolve, 15));

test('data integrity preserves verified facts, links and cross-references', () => {
  const D = loadDataContext();
  assert.ok(D, 'MEDICINE_RESEARCH_DATA must be defined');
  assert.equal(D.teachers['xu-ting'].email, 'xuting8@mail.sysu.edu.cn');
  assert.equal(D.teachers['xu-ting'].officialUrl, 'https://zssom.sysu.edu.cn/teacher/xuting');
  assert.equal(D.papers['pain-depression-circuits'].doi, '10.1002/advs.202401855');
  assert.equal(D.papers['pain-depression-circuits'].pmid, '38973158');
  assert.equal(D.projects.length, 4);
  const topics = D.projects.filter(project => project.kind === 'topic');
  assert.equal(topics.length, 2);
  assert.equal(topics.map(topic => topic.advisor).join('、'), '陈庭金、谢源');
  assert.ok(topics.every(topic => topic.year === '2027' && !topic.level && !topic.result && !topic.code));

  for (const d of Object.values(D.directions)) {
    for (const tid of d.teachers) assert.ok(D.teachers[tid], `missing teacher ${tid}`);
    for (const pid of d.papers) assert.ok(D.papers[pid], `missing paper ${pid}`);
    for (const prId of d.projects) assert.ok(D.projects.some(p => p.id === prId), `missing project ${prId}`);
    for (const sid of d.sources) assert.ok(D.sources[sid], `missing source ${sid}`);
  }
  for (const t of Object.values(D.teachers)) {
    assert.match(t.email, /^[^\s@]+@[^\s@]+\.[^\s@]+$/);
    for (const did of t.directions) assert.ok(D.directions[did], `missing direction ${did}`);
    for (const pid of t.papers) assert.ok(D.papers[pid], `missing paper ${pid}`);
  }
  for (const pr of D.projects) {
    assert.ok(D.sources[pr.sourceId], `missing source ${pr.sourceId}`);
    if (pr.advisorId) assert.ok(D.teachers[pr.advisorId], `missing advisor ${pr.advisorId}`);
  }
});

test('all workbench routes render cleanly and preserve backwards-compatible hashes', async () => {
  const w = await createAppWindow('#/');
  try {
    await tick();
    assert.equal(w.document.querySelector('#home-title')?.textContent, '中山医科研');
    assert.equal(w.document.body.classList.contains('portal-view'), true);
    assert.ok(w.document.querySelector('[data-nav="home"][aria-current="page"]'));
    assert.equal(w.document.querySelector('#context-panel')?.innerHTML, '');

    const routes = [
      ['#/directions', '研究方向', 'directions', true],
      ['#/teachers', '导师资料', 'teachers', true],
      ['#/papers', '论文导读', 'papers', true],
      ['#/projects', '大创项目档案', 'projects', true],
      ['#/direction/chronic-pain-depression', '慢性疼痛与抑郁共病', 'directions', false],
      ['#/teacher/xu-ting', '徐婷', 'teachers', false],
      ['#/paper/pain-depression-circuits', '神经损伤后，疼痛与抑郁样行为如何发生？', 'papers', false]
    ];

    for (const [hash, expectedH1, expectedNav, expectPortal] of routes) {
      w.location.hash = hash;
      await tick();
      assert.equal(w.document.querySelector('h1')?.textContent, expectedH1, `H1 mismatch at ${hash}`);
      assert.ok(w.document.querySelector(`[data-nav="${expectedNav}"][aria-current="page"]`), `nav mismatch at ${hash}`);
      assert.equal(w.document.body.classList.contains('portal-view'), expectPortal, `portal-view mismatch at ${hash}`);
      if (!expectPortal) {
        assert.ok(w.document.querySelectorAll('#outline .outline-link').length >= 3, `outline missing at ${hash}`);
        assert.ok(w.document.querySelector('#context-panel .network-summary'), `companion panel missing at ${hash}`);
      }
    }
  } finally {
    await w.happyDOM.abort();
  }
});

test('command palette search indexes Chinese, English, DOI, PMID, fMRI and Zang Ying', async () => {
  const w = await createAppWindow('#/');
  try {
    await tick();
    w.document.querySelector('[data-action="open-search"]').click();
    await tick();
    const input = w.document.querySelector('#modal-search-input');
    assert.ok(input);

    const expectedHits = [
      ['徐婷', '#/teacher/xu-ting'],
      ['Ting Xu', '#/teacher/xu-ting'],
      ['PVT', '#/direction/chronic-pain-depression'],
      ['10.1002/advs.202401855', '#/paper/pain-depression-circuits'],
      ['38973158', '#/paper/pain-depression-circuits'],
      ['fMRI', '#/projects'],
      ['臧颖', '#/projects'],
      ['陈庭金', '#/projects'],
      ['谢源 胶质瘤', '#/projects']
    ];

    for (const [term, expectedHref] of expectedHits) {
      input.value = term;
      input.dispatchEvent(new w.Event('input', { bubbles: true }));
      const links = [...w.document.querySelectorAll('#modal-search-results .search-result-item')].map(a => a.getAttribute('href'));
      assert.ok(links.includes(expectedHref), `search for "${term}" should include ${expectedHref}, got ${links.join(', ')}`);
    }

    input.value = '完全不存在的医学方向关键词xyz';
    input.dispatchEvent(new w.Event('input', { bubbles: true }));
    assert.equal(w.document.querySelectorAll('#modal-search-results .search-result-item').length, 0);
    assert.ok(w.document.querySelector('#modal-search-results')?.textContent?.includes('没有找到'));
  } finally {
    await w.happyDOM.abort();
  }
});

test('projects archive filtering and interactive document features work end-to-end', async () => {
  const w = await createAppWindow('#/projects');
  try {
    await tick();
    assert.equal(w.document.querySelectorAll('.project-card').length, 4);

    w.document.querySelector('[data-project-filter="topics"]').click();
    await tick();
    const topicCards = [...w.document.querySelectorAll('.project-card')];
    assert.equal(topicCards.length, 2);
    assert.ok(topicCards.every(card => card.textContent.includes('选题榜单') && !/结题|校级|省级|国家级/.test(card.textContent)));
    assert.equal(w.document.querySelector('#document a[href="#/direction/chronic-pain-depression"]'), null);

    w.document.querySelector('[data-project-filter="good"]').click();
    await tick();
    assert.equal(w.document.querySelectorAll('.project-card').length, 1);
    assert.ok(w.document.querySelector('.project-card a[href="#/teacher/xu-ting"]'));

    w.document.querySelector('[data-project-filter="pass"]').click();
    await tick();
    assert.equal(w.document.querySelectorAll('.project-card').length, 1);
    assert.ok(w.document.querySelector('.project-card')?.textContent?.includes('臧颖'));

    w.document.querySelector('[data-project-filter="all"]').click();
    await tick();
    assert.equal(w.document.querySelectorAll('.project-card').length, 4);

    // Navigate to direction detail and test inline digest toggle, favorite toggle, and local note creation
    w.location.hash = '#/direction/chronic-pain-depression';
    await tick();

    const digestBtn = w.document.querySelector('[data-action="toggle-digest"]');
    const digestBox = w.document.querySelector('#paper-digest-pain-depression-circuits');
    assert.equal(digestBox.hidden, true);
    digestBtn.click();
    assert.equal(digestBox.hidden, false);
    assert.equal(digestBtn.getAttribute('aria-expanded'), 'true');

    const favBtn = w.document.querySelector('[data-action="toggle-favorite"]');
    favBtn.click();
    assert.equal(favBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(w.document.querySelector('#fav-count')?.textContent, '1');

    w.document.querySelector('[data-context-tab="notes"]').click();
    w.document.querySelector('[data-action="open-add-note"]').click();
    w.document.querySelector('#note-body-input').value = '请问这个方向更侧重行为学还是电生理记录？';
    w.document.querySelector('[data-action="submit-note"]').click();
    assert.equal(w.document.querySelector('#qa-count')?.textContent, '3');
    assert.ok(w.document.querySelector('#context-panel')?.textContent?.includes('请问这个方向更侧重行为学还是电生理记录？'));
  } finally {
    await w.happyDOM.abort();
  }
});
