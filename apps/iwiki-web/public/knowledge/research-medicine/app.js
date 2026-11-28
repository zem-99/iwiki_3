(() => {
  'use strict';

  const D = window.MEDICINE_RESEARCH_DATA;
  if (!D) return;

  const $ = (selector, root = document) => root.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
  const safeHref = value => (typeof value === 'string' && (/^https?:\/\//i.test(value) || /^mailto:/i.test(value) || /^#\//.test(value))) ? value : '';
  const icon = name => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;

  const STORAGE_PREFIX = 'iwiki-research-medicine-v2:';
  const memoryStore = new Map();
  function readStore(key, fallback) {
    try {
      const raw = localStorage.getItem(STORAGE_PREFIX + key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return memoryStore.has(key) ? memoryStore.get(key) : fallback;
    }
  }
  function saveStore(key, value) {
    memoryStore.set(key, value);
    try {
      localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
    } catch {
      // Fall back silently to in-memory storage inside restricted iframes.
    }
  }

  let favorites = readStore('favorites', []);
  if (!Array.isArray(favorites)) favorites = [];

  let notes = readStore('notes', D.seedNotes || []);
  if (!Array.isArray(notes) || !notes.length) notes = [...(D.seedNotes || [])];

  let current = { route: 'home', id: '' };
  let contextTab = 'relations';
  let directoryQuery = '';
  let projectFilter = 'all';
  let activeSearchIndex = -1;
  let observer = null;
  let toastTimer = null;
  let previewTimer = null;

  const typeMeta = {
    direction: { label: '研究方向', icon: 'network' },
    teacher: { label: '导师档案', icon: 'user' },
    paper: { label: '论文导读', icon: 'file' },
    project: { label: '大创档案', icon: 'flask' }
  };

  function keyOf(kind, id) { return `${kind}:${id}`; }
  function entityHref(kind, id) {
    if (kind === 'project') return '#/projects';
    return `#/${kind}/${encodeURIComponent(id)}`;
  }

  function getEntity(kind, id) {
    if (kind === 'direction') return D.directions[id] || null;
    if (kind === 'teacher') return D.teachers[id] || null;
    if (kind === 'paper') return D.papers[id] || null;
    if (kind === 'project') return D.projects.find(p => p.id === id) || null;
    return null;
  }

  function entityTitle(kind, item) {
    if (!item) return '';
    return item.chineseTitle || item.name || item.title || '';
  }

  function entityPreviewCopy(kind, item) {
    if (!item) return { title: '', summary: '', meta: '' };
    if (kind === 'direction') {
      return {
        title: item.name,
        summary: item.subtitle || item.definition,
        meta: `${item.discipline} · ${(item.teachers || []).length} 位关联导师`
      };
    }
    if (kind === 'teacher') {
      return {
        title: `${item.name} · ${item.title}`,
        summary: item.summary,
        meta: item.department
      };
    }
    if (kind === 'paper') {
      return {
        title: item.chineseTitle,
        summary: item.summary,
        meta: `${item.journal} · ${item.year}`
      };
    }
    return {
      title: item.title,
      summary: projectLabel(item),
      meta: `指导教师：${item.advisor}`
    };
  }

  function externalLink(url, label) {
    const clean = safeHref(url);
    if (!clean) return '';
    return `<a class="external-link" href="${esc(clean)}" target="_blank" rel="noopener noreferrer">${esc(label)} ${icon('external')}</a>`;
  }

  function projectLabel(project) {
    return project.kind === 'topic'
      ? `${project.year} 年选题榜单 · ${project.type}`
      : `${project.year} 年 · ${project.level} · ${project.result}`;
  }

  function sourceItem(id) {
    const src = D.sources[id];
    return src ? `<li>${externalLink(src.url, src.label)}</li>` : '';
  }

  function normalizeSearch(value) {
    return String(value ?? '').normalize('NFKC').trim().toLowerCase();
  }

  const searchIndex = (() => {
    const entries = [];
    Object.values(D.directions).forEach(d => {
      entries.push({
        kind: 'direction',
        id: d.id,
        title: d.name,
        subtitle: `${d.discipline} · ${d.subtitle}`,
        href: entityHref('direction', d.id),
        haystack: normalizeSearch([d.name, d.english, d.discipline, d.subtitle, d.definition, d.intro, ...d.keywords, ...d.questions.map(q => q.title)].join(' '))
      });
    });
    Object.values(D.teachers).forEach(t => {
      entries.push({
        kind: 'teacher',
        id: t.id,
        title: `${t.name} · ${t.title}`,
        subtitle: `${t.department} · ${t.summary}`,
        href: entityHref('teacher', t.id),
        haystack: normalizeSearch([t.name, t.englishName, t.title, t.role, t.department, t.email, t.summary, t.researchIntro, ...t.methods, ...t.keywords].join(' '))
      });
    });
    Object.values(D.papers).forEach(p => {
      entries.push({
        kind: 'paper',
        id: p.id,
        title: p.chineseTitle,
        subtitle: `${p.journal} · ${p.year} · ${p.originalTitle}`,
        href: entityHref('paper', p.id),
        haystack: normalizeSearch([p.chineseTitle, p.originalTitle, p.journal, p.year, p.doi, p.pmid, p.summary, p.digest.problem, p.digest.findings, ...p.keywords].join(' '))
      });
    });
    D.projects.forEach(pr => {
      entries.push({
        kind: 'project',
        id: pr.id,
        title: pr.title,
        subtitle: `${projectLabel(pr)} · 指导教师 ${pr.advisor}`,
        href: '#/projects',
        haystack: normalizeSearch([pr.title, pr.code, pr.year, pr.level, pr.result, pr.advisor, ...pr.keywords].join(' '))
      });
    });
    return entries;
  })();

  function searchEntries(rawQuery) {
    const q = normalizeSearch(rawQuery);
    if (!q) return searchIndex;
    const terms = q.split(/\s+/).filter(Boolean);
    return searchIndex.filter(item => terms.every(term => item.haystack.includes(term)));
  }

  function highlightMatch(text, rawQuery) {
    const clean = String(text ?? '');
    const q = String(rawQuery ?? '').trim();
    if (!q) return esc(clean);
    const terms = q.split(/\s+/).filter(Boolean).map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (!terms.length) return esc(clean);
    const regex = new RegExp(`(${terms.join('|')})`, 'gi');
    return clean.split(regex).map((part, idx) => (idx % 2 === 1 ? `<mark>${esc(part)}</mark>` : esc(part))).join('');
  }

  /* ---------- Reusable Document Components ---------- */

  function docTopline(kind, label) {
    const key = keyOf(kind, current.id);
    const isFav = favorites.includes(key);
    return `
      <div class="document-topline">
        <div class="doc-breadcrumb">
          <a href="#/">总览</a>
          <span aria-hidden="true">/</span>
          <a href="#/${kind === 'direction' ? 'directions' : kind === 'teacher' ? 'teachers' : 'papers'}">${esc(typeMeta[kind].label)}</a>
          <span aria-hidden="true">/</span>
          <span>${esc(label)}</span>
        </div>
        <div class="doc-actions">
          <button class="doc-action-btn" type="button" data-action="toggle-favorite" data-key="${esc(key)}" aria-pressed="${isFav}">
            ${icon('star')}<span>${isFav ? '已收藏' : '收藏'}</span>
          </button>
          <button class="doc-action-btn" type="button" data-action="share-link">
            ${icon('link')}<span>分享</span>
          </button>
        </div>
      </div>
    `;
  }

  function section(id, num, title, body, aside = '') {
    return `
      <section class="doc-section" id="${esc(id)}" data-section>
        <div class="section-heading">
          <span class="number">${esc(num)}</span>
          <h2>${esc(title)}</h2>
          ${aside ? `<span class="section-aside">${esc(aside)}</span>` : ''}
        </div>
        ${body}
      </section>
    `;
  }

  function circuitDiagramHtml(paper) {
    const c = paper.circuits;
    if (!c) return '';
    return `
      <div class="circuit-schematic" role="region" aria-label="丘脑室旁核双通路神经环路示意图">
        <div class="circuit-header">
          <strong>${esc(c.hub)} 双通路分离示意</strong>
          <span>${esc(paper.journal)} · ${esc(paper.year)}</span>
        </div>
        <div class="circuit-layout">
          <div class="circuit-origin">
            <div class="circuit-box">
              <small>实验模型</small>
              <strong>${esc(c.origin)}</strong>
            </div>
            <div class="circuit-box">
              <small>核心枢纽核团</small>
              <strong>${esc(c.hub)}</strong>
            </div>
          </div>
          <div class="circuit-tracks">
            ${c.tracks.map(t => `
              <div class="circuit-track ${esc(t.tone)}">
                <div class="circuit-step">
                  <small>脑区亚区</small>
                  <strong>${esc(t.zone)}</strong>
                </div>
                <span class="circuit-arrow">${icon('arrow')}</span>
                <div class="circuit-step">
                  <small>投射下游</small>
                  <strong>${esc(t.target)}</strong>
                </div>
                <span class="circuit-arrow">${icon('arrow')}</span>
                <div class="circuit-step circuit-outcome">
                  <small>对应表现</small>
                  <strong>${esc(t.outcome)}</strong>
                </div>
              </div>
            `).join('')}
          </div>
        </div>
        <p class="circuit-note">${esc(paper.digest.boundary)}</p>
      </div>
    `;
  }

  function paperCardHtml(paper, options = {}) {
    const expanded = Boolean(options.defaultExpanded);
    const teachersHtml = (paper.teachers || []).map(tid => {
      const t = D.teachers[tid];
      return t ? `<a class="entity-pill" href="${entityHref('teacher', tid)}" data-entity="${keyOf('teacher', tid)}">${icon('user')}${esc(t.name)} · ${esc(t.title)}</a>` : '';
    }).join('');
    return `
      <article class="paper-card" id="paper-${esc(paper.id)}">
        <div class="paper-top">
          <span class="badge violet">代表论文</span>
          <span>${esc(paper.journal)} · ${esc(paper.year)}</span>
          <span class="code-pill">PMID ${esc(paper.pmid)}</span>
        </div>
        <h3><a href="${entityHref('paper', paper.id)}" data-entity="${keyOf('paper', paper.id)}">${esc(paper.chineseTitle)}</a></h3>
        <p class="paper-original-title" lang="en">${esc(paper.originalTitle)}</p>
        <p class="paper-summary">${esc(paper.summary)}</p>
        <div class="paper-expanded" id="paper-digest-${esc(paper.id)}" ${expanded ? '' : 'hidden'}>
          <div class="digest-block"><h4>研究问题</h4><p>${esc(paper.digest.problem)}</p></div>
          <div class="digest-block"><h4>实验路径</h4><p>${esc(paper.digest.approach)}</p></div>
          <div class="digest-block"><h4>核心发现</h4><p>${esc(paper.digest.findings)}</p></div>
          <div class="digest-block"><h4>结论与适用边界</h4><p>${esc(paper.digest.boundary)}</p></div>
        </div>
        <div class="paper-bottom">
          <button class="inline-action" type="button" data-action="toggle-digest" data-paper="${esc(paper.id)}" aria-expanded="${expanded}">
            <span>${expanded ? '收起摘要导读' : '展开摘要导读'}</span>${icon('chevron')}
          </button>
          <a class="entity-link" href="${entityHref('paper', paper.id)}" data-entity="${keyOf('paper', paper.id)}">打开论文导读页 ${icon('arrow')}</a>
          ${externalLink(paper.doiUrl, '阅读原文 DOI')}
          ${externalLink(paper.newsUrl, '学院科研报道')}
          ${teachersHtml}
        </div>
      </article>
    `;
  }

  function projectCardHtml(pr) {
    const isTopic = pr.kind === 'topic';
    const resultTone = pr.result === '结题良好' ? '' : 'neutral';
    const advisorHtml = pr.advisorId && D.teachers[pr.advisorId]
      ? `<a class="entity-pill" href="${entityHref('teacher', pr.advisorId)}" data-entity="${keyOf('teacher', pr.advisorId)}">${icon('user')}指导教师：${esc(pr.advisor)}</a>`
      : `<span class="badge neutral">指导教师：${esc(pr.advisor)}${isTopic ? ` · ${esc(pr.unit)}` : '（档案待补充）'}</span>`;
    const dirsHtml = (pr.directionIds || []).map(did => {
      const d = D.directions[did];
      return d ? `<a class="entity-link" href="${entityHref('direction', did)}" data-entity="${keyOf('direction', did)}">${icon('network')}关联方向：${esc(d.name)}</a>` : '';
    }).join('');

    return `
      <article class="project-card" data-project-id="${esc(pr.id)}">
        <div class="project-top">
          <span class="badge">${esc(pr.year)} 年</span>
          ${isTopic ? `
            <span class="badge neutral">选题榜单</span>
            <span class="badge neutral">${esc(pr.type)}</span>
            <span class="badge neutral">${esc(pr.discipline)}</span>
          ` : `
            <span class="badge neutral">${esc(pr.level)}</span>
            <span class="badge ${resultTone}">${esc(pr.result)}</span>
            <span class="code-pill">${esc(pr.code)}</span>
          `}
        </div>
        <h3>${esc(pr.title)}</h3>
        <div class="project-meta">
          ${advisorHtml}
          ${dirsHtml}
          ${externalLink(D.sources[pr.sourceId]?.url, '学院结题评审结果')}
        </div>
        ${isTopic ? `<div class="project-details">
          <p>${esc(pr.summary)}</p>
          <p>参与要求：${esc(pr.requirements)}</p>
        </div>` : ''}
      </article>
    `;
  }

  function continueExploring(items) {
    if (!items.length) return '';
    return `
      <section class="continue-exploring" aria-labelledby="continue-title">
        <div class="continue-heading">
          <div>
            <span>NEXT</span>
            <h2 id="continue-title">继续探索</h2>
          </div>
          <p>沿研究方向、代表论文、大创记录与导师档案联动浏览</p>
        </div>
        <div class="continue-grid">
          ${items.map(item => `
            <a class="continue-card" href="${esc(item.href)}" ${item.entity ? `data-entity="${esc(item.entity)}"` : ''}>
              <span class="continue-type">${icon(item.icon)}${esc(item.type)}</span>
              <h3>${esc(item.title)}</h3>
              <p>${esc(item.desc)}</p>
              <strong>${esc(item.action)} ${icon('arrow')}</strong>
            </a>
          `).join('')}
        </div>
      </section>
    `;
  }

  function docFooter(sourceIds) {
    const unique = [...new Set(sourceIds)].filter(id => D.sources[id]);
    return `
      <footer class="doc-footer">
        <details>
          <summary>${icon('link')}资料来源与核对说明 (${unique.length}) ${icon('chevron')}</summary>
          <ol class="source-list">${unique.map(sourceItem).join('')}</ol>
        </details>
        <p class="footer-note">${esc(D.meta.notice)} · 涉及招生名额与进组安排的“待确认”项以学院及导师最新回复为准。</p>
      </footer>
    `;
  }

  /* ---------- Views ---------- */

  function renderHome() {
    const dir = D.directions['chronic-pain-depression'];
    const teacher = D.teachers['xu-ting'];
    const paper = D.papers['pain-depression-circuits'];

    return `
      <section class="overview-hero" aria-labelledby="home-title">
        <div>
          <span class="hero-kicker">${esc(D.meta.subtitle)}</span>
          <h1 id="home-title" tabindex="-1">中山医科研</h1>
          <p class="hero-lead">从真实的医学科学问题出发，把学院官网导师档案、核心研究方向、代表论文导读与往届大创结题记录串联成可检索、可对照的知识工作台。</p>
          <div class="hero-actions">
            <a class="btn-primary" href="#/direction/chronic-pain-depression">从研究方向开始 ${icon('arrow')}</a>
            <a class="btn-secondary" href="#/projects">浏览大创档案</a>
          </div>
        </div>

        <div class="pathway-panel" id="pathway-panel">
          <div class="pathway-header">
            <strong>从问题到导师 · 知识路径</strong>
            <span>悬停或聚焦节点查看连接</span>
          </div>
          <div class="pathway-grid">
            <a class="pathway-node" href="#/direction/chronic-pain-depression" data-path-node="direction" data-path-group="all" data-path-desc="先理解为什么慢性疼痛常伴随情绪低落，明确核心科学问题。">
              <span class="pathway-tag">01 研究方向</span>
              <strong>${esc(dir.name)}</strong>
              <small>${esc(dir.discipline)}</small>
            </a>
            <a class="pathway-node" href="#/paper/pain-depression-circuits" data-path-node="paper" data-path-group="all" data-path-desc="通过 2024 年 Advanced Science 论文看清 aPVT 与 pPVT 双环路机制。">
              <span class="pathway-tag">02 代表论文</span>
              <strong>${esc(paper.chineseTitle)}</strong>
              <small>${esc(paper.journal)} · ${esc(paper.year)}</small>
            </a>
            <a class="pathway-node" href="#/projects" data-path-node="project" data-path-group="all" data-path-desc="查看 2022 年校级立项大创题目，了解本科生可以切入的实验与数据角度。">
              <span class="pathway-tag">03 大创实践</span>
              <strong>2022 慢性疼痛相关课题</strong>
              <small>2 项公开结题记录</small>
            </a>
            <a class="pathway-node" href="#/teacher/xu-ting" data-path-node="teacher" data-path-group="all" data-path-desc="查看徐婷副教授公开档案、研究方法与联系邮箱，确认当前带教安排。">
              <span class="pathway-tag">04 导师档案</span>
              <strong>${esc(teacher.name)} · ${esc(teacher.title)}</strong>
              <small>${esc(teacher.department)}</small>
            </a>
          </div>
          <div class="pathway-status" id="pathway-status" aria-live="polite">将鼠标移至上方任意节点，查看探索路径建议；点击直接进入对应文档。</div>
        </div>
      </section>

      <section class="portal-section" aria-labelledby="spotlight-heading">
        <div class="section-bar">
          <h2 id="spotlight-heading">核心收录栏目</h2>
          <a href="#/directions">查看研究方向目录 ${icon('arrow')}</a>
        </div>
        <div class="spotlight-grid">
          <a class="spotlight-card" href="#/direction/chronic-pain-depression" data-entity="direction:chronic-pain-depression">
            <span class="card-kicker">${icon('network')}基础学科 / 生理学</span>
            <h3>${esc(dir.name)}</h3>
            <p>为什么慢性疼痛常伴随情绪变化？从神经环路与脑区投射看这两个问题如何被拆解与验证。</p>
            <span class="card-footer-link">进入方向文档 ${icon('arrow')}</span>
          </a>

          <a class="spotlight-card" href="#/teacher/xu-ting" data-entity="teacher:xu-ting">
            <span class="card-kicker">${icon('user')}生理学教研室</span>
            <h3>${esc(teacher.name)} · ${esc(teacher.title)}</h3>
            <p>${esc(teacher.summary)} 公开方法涵盖动物行为学、分子生物学与神经环路追踪。</p>
            <span class="card-footer-link">查看导师档案 ${icon('arrow')}</span>
          </a>

          <a class="spotlight-card" href="#/paper/pain-depression-circuits" data-entity="paper:pain-depression-circuits">
            <span class="card-kicker violet">${icon('file')}Advanced Science · 2024</span>
            <h3>${esc(paper.chineseTitle)}</h3>
            <p>拆解丘脑室旁核前区与后区分别参与抑郁样行为与疼痛行为的双通路机制，含本科生导读与边界提醒。</p>
            <span class="card-footer-link">阅读论文导读 ${icon('arrow')}</span>
          </a>

          <a class="spotlight-card" href="#/projects">
            <span class="card-kicker warm">${icon('flask')}选题榜单与历年结题</span>
            <h3>大创项目档案</h3>
            <p>查看 2027 年创新训练选题的参与要求，以及 2022 年项目的指导教师和结题结果。</p>
            <span class="card-footer-link">浏览大创档案 ${icon('arrow')}</span>
          </a>
        </div>
      </section>

      <section class="portal-section" aria-labelledby="starter-heading">
        <div class="section-bar">
          <h2 id="starter-heading">本科生如何用好这份科研档案</h2>
          <a href="#/papers">进入论文导读 ${icon('arrow')}</a>
        </div>
        <div class="starter-strip">
          <article class="starter-item">
            <span class="starter-num">STEP 01</span>
            <h3>先看问题，再看方法</h3>
            <p>从“慢性疼痛与抑郁共病”切入，先弄清要解释的生理与行为问题，再看需要用到哪类实验方法。</p>
          </article>
          <article class="starter-item">
            <span class="starter-num">STEP 02</span>
            <h3>对照论文与大创难度</h3>
            <p>用代表论文建立环路全貌，用 2022 年大创题目了解本科阶段可行的多模态 fMRI 或分子机制切口。</p>
          </article>
          <article class="starter-item">
            <span class="starter-num">STEP 03</span>
            <h3>核实官网来源与待确认项</h3>
            <p>所有档案均附学院官网或 DOI 原文出处；本科进组与招生名额标注为“待确认”，联系前请再确认当期安排。</p>
          </article>
        </div>
      </section>
    `;
  }

  function renderDirectory(kind) {
    const configs = {
      directions: {
        title: '研究方向',
        desc: '从核心医学科学问题出发，串联研究难点、代表论文、往届大创题目与生理学教研室导师。',
        placeholder: '搜索方向名称、关键词、脑区（如 慢性疼痛、PVT）',
        unit: '个方向',
        items: () => Object.values(D.directions),
        match: (d, q) => normalizeSearch([d.name, d.english, d.discipline, d.subtitle, d.definition, ...d.keywords].join(' ')).includes(q),
        row: d => `
          <a class="directory-row" href="${entityHref('direction', d.id)}" data-entity="direction:${esc(d.id)}">
            <span class="directory-symbol">${icon('network')}</span>
            <div class="directory-copy">
              <div class="directory-title">
                <h2>${esc(d.name)}</h2>
                <span class="badge">${esc(d.discipline)}</span>
              </div>
              <p>${esc(d.subtitle)}</p>
              <div class="directory-meta">
                <span>${d.questions.length} 个核心研究问题</span>
                <span>${d.papers.length} 篇代表论文导读</span>
                <span>${d.projects.length} 项关联大创</span>
                <span>导师：${d.teachers.map(tid => esc(D.teachers[tid]?.name || tid)).join('、')}</span>
              </div>
            </div>
            <span class="directory-arrow">${icon('arrow')}</span>
          </a>
        `
      },
      teachers: {
        title: '导师资料',
        desc: '汇总中山医学院公开导师档案、研究方向、常用实验方法、代表成果与往届大创带教记录。',
        placeholder: '搜索导师姓名、教研室、研究方法（如 徐婷、神经环路）',
        unit: '位导师',
        items: () => Object.values(D.teachers),
        match: (t, q) => normalizeSearch([t.name, t.englishName, t.title, t.department, t.email, t.summary, ...t.methods, ...t.keywords].join(' ')).includes(q),
        row: t => `
          <a class="directory-row" href="${entityHref('teacher', t.id)}" data-entity="teacher:${esc(t.id)}">
            <span class="directory-symbol">${esc(t.monogram)}</span>
            <div class="directory-copy">
              <div class="directory-title">
                <h2>${esc(t.name)}</h2>
                <span class="badge">${esc(t.title)}</span>
                <span class="badge neutral">${esc(t.role)}</span>
              </div>
              <p>${esc(t.researchIntro)}</p>
              <div class="directory-meta">
                <span>${esc(t.department)}</span>
                <span>${esc(t.email)}</span>
                <span>${t.papers.length} 篇代表论文 · ${t.projects.length} 项公开大创</span>
              </div>
            </div>
            <span class="directory-arrow">${icon('arrow')}</span>
          </a>
        `
      },
      papers: {
        title: '论文导读',
        desc: '将英文原始论文转化为适合本科生入门阅读的问题拆解、双通路机制图解与结论边界说明。',
        placeholder: '搜索论文中英文标题、期刊、DOI、PMID（如 Advanced Science、PVT）',
        unit: '篇论文',
        items: () => Object.values(D.papers),
        match: (p, q) => normalizeSearch([p.chineseTitle, p.originalTitle, p.journal, p.year, p.doi, p.pmid, p.summary, ...p.keywords].join(' ')).includes(q),
        row: p => `
          <a class="directory-row" href="${entityHref('paper', p.id)}" data-entity="paper:${esc(p.id)}">
            <span class="directory-symbol">${icon('file')}</span>
            <div class="directory-copy">
              <div class="directory-title">
                <h2>${esc(p.chineseTitle)}</h2>
                <span class="badge violet">${esc(p.journal)} · ${esc(p.year)}</span>
              </div>
              <p>${esc(p.originalTitle)}</p>
              <div class="directory-meta">
                <span>DOI: ${esc(p.doi)}</span>
                <span>PMID: ${esc(p.pmid)}</span>
                <span>关联导师：${p.teachers.map(tid => esc(D.teachers[tid]?.name || tid)).join('、')}</span>
              </div>
            </div>
            <span class="directory-arrow">${icon('arrow')}</span>
          </a>
        `
      }
    };

    const cfg = configs[kind];
    const q = normalizeSearch(directoryQuery);
    const terms = q ? q.split(/\s+/).filter(Boolean) : [];
    const list = cfg.items().filter(item => terms.every(term => cfg.match(item, term)));

    return `
      <header class="directory-header">
        <h1 id="page-title" tabindex="-1">${esc(cfg.title)}</h1>
        <p>${esc(cfg.desc)}</p>
      </header>
      <div class="directory-toolbar">
        <label class="directory-search">
          ${icon('search')}
          <input id="directory-search-input" type="search" value="${esc(directoryQuery)}" placeholder="${esc(cfg.placeholder)}" aria-label="${esc('搜索' + cfg.title)}">
        </label>
        <span class="directory-count" id="directory-count" role="status">${list.length} ${esc(cfg.unit)}</span>
      </div>
      <div class="directory-list" id="directory-list">
        ${list.length ? list.map(cfg.row).join('') : `<div class="empty-state" role="status">没有匹配“${esc(directoryQuery)}”的${esc(cfg.title)}，可以清除关键词或使用顶部快捷键 <kbd>⌘K</kbd> 全局搜索。</div>`}
      </div>
    `;
  }

  function renderDirection(id) {
    const d = D.directions[id];
    if (!d) return renderNotFound('未找到该研究方向', '#/directions', '返回研究方向目录');

    const paper = D.papers[d.papers[0]];
    const dirProjects = D.projects.filter(p => d.projects.includes(p.id));
    const dirTeachers = d.teachers.map(tid => D.teachers[tid]).filter(Boolean);

    const overviewBody = `
      <p class="definition">${esc(d.definition)}</p>
      <p class="prose">${esc(d.intro)}</p>
      <div class="example-box">
        <span class="example-label">${icon('network')}研究切入示例</span>
        <h3>${esc(d.example.title)}</h3>
        <p class="prose">${esc(d.example.text)}</p>
        <div class="example-flow">
          ${d.example.steps.map((step, idx) => `${idx ? icon('arrow') : ''}<span>${esc(step)}</span>`).join('')}
        </div>
        <p class="caption">${esc(d.example.caption)}</p>
      </div>
    `;

    const questionsBody = `
      <p class="section-lead">每个科学问题都按“问题边界 → 研究难点 → 探索路径 → 证据与边界”四层拆解，并关联具体文献方便对照阅读。</p>
      <div class="question-list">
        ${d.questions.map((q, i) => `
          <details class="research-question" ${i === 0 ? 'open' : ''}>
            <summary>
              <span class="question-mark">${String(i + 1).padStart(2, '0')}</span>
              <div>
                <strong>${esc(q.title)}</strong>
                <small>${esc(q.term)} · 点击展开四层解析</small>
              </div>
              ${icon('chevron')}
            </summary>
            <div class="question-body">
              <div class="question-depth-grid">
                <article class="question-depth"><h4>问题边界</h4><p>${esc(q.boundary)}</p></article>
                <article class="question-depth"><h4>研究难点</h4><p>${esc(q.challenge)}</p></article>
                <article class="question-depth"><h4>探索路径</h4><p>${esc(q.approach)}</p></article>
                <article class="question-depth"><h4>证据与局限</h4><p>${esc(q.evidence)}</p></article>
              </div>
              <div class="question-links">
                <a class="entity-pill" href="${entityHref('paper', q.paperId)}" data-entity="paper:${esc(q.paperId)}">${icon('file')}对照论文导读 ${icon('arrow')}</a>
              </div>
            </div>
          </details>
        `).join('')}
      </div>
    `;

    const worksBody = `
      <p class="section-lead">结合双通路神经环路图解与代表论文导读，看懂“痛觉”和“情绪”为何会在同一个脑区分离。</p>
      ${paper ? circuitDiagramHtml(paper) : ''}
      ${paper ? paperCardHtml(paper) : ''}
    `;

    const learningBody = `
      <p class="section-lead">本科生可以按下列节奏从问题直觉过渡到往届大创题目与导师交流。</p>
      <div class="learning-steps">
        ${d.readingSteps.map(step => `
          <div class="learning-step">
            <span class="step-number">${esc(step.step)}</span>
            <div class="learning-step-head">
              <h3>${esc(step.name)}</h3>
              <small>${esc(step.type)}</small>
            </div>
            <p>${esc(step.description)}</p>
            <a class="entity-link" href="${esc(step.href)}">${esc(step.actionLabel)} ${icon('arrow')}</a>
          </div>
        `).join('')}
      </div>
      <div style="margin-top:24px;">
        <h3 style="font-size:15px;font-weight:700;margin-bottom:12px;">相关往届大创课题（${dirProjects.length} 项）</h3>
        ${dirProjects.map(projectCardHtml).join('')}
      </div>
    `;

    const peopleBody = `
      <p class="section-lead">在中山医学院公开档案中明确从事该方向研究的导师：</p>
      <div class="directory-list">
        ${dirTeachers.map(t => `
          <a class="directory-row" href="${entityHref('teacher', t.id)}" data-entity="teacher:${esc(t.id)}">
            <span class="directory-symbol">${esc(t.monogram)}</span>
            <div class="directory-copy">
              <div class="directory-title">
                <h2>${esc(t.name)}</h2>
                <span class="badge">${esc(t.title)}</span>
              </div>
              <p>${esc(t.researchIntro)}</p>
              <div class="directory-meta">
                <span>${esc(t.department)}</span>
                <span>${esc(t.email)}</span>
              </div>
            </div>
            <span class="directory-arrow">${icon('arrow')}</span>
          </a>
        `).join('')}
      </div>
    `;

    return `
      ${docTopline('direction', d.name)}
      <header class="doc-hero">
        <div class="doc-eyebrow">
          <span class="badge">${esc(d.discipline)}</span>
          <span>${esc(d.english)}</span>
        </div>
        <h1 id="page-title" tabindex="-1">${esc(d.name)}</h1>
        <p class="hero-subtitle">${esc(d.subtitle)}</p>
        <div class="doc-meta">
          <span>中山医学院 · 公开资料整理</span>
          <span>·</span>
          <span>更新于 ${esc(D.meta.updated)}</span>
          <span>·</span>
          <span>${d.questions.length} 个核心问题</span>
        </div>
      </header>
      ${section('overview', '01', '认识这个方向', overviewBody)}
      ${section('questions', '02', '核心研究问题', questionsBody, `${d.questions.length} 个切入点`)}
      ${section('works', '03', '代表论文与环路机制', worksBody)}
      ${section('learning', '04', '从哪里开始学 & 相关大创', learningBody)}
      ${section('people', '05', '方向导师', peopleBody)}
      ${continueExploring([
        { icon: 'file', type: '代表论文', title: paper.chineseTitle, desc: '完整查看摘要要点、PVT 双环路机制与本科生阅读边界。', action: '阅读论文导读', href: entityHref('paper', paper.id), entity: `paper:${paper.id}` },
        { icon: 'user', type: '导师档案', title: '徐婷 · 副教授', desc: '查看生理学教研室导师档案、常用方法与联系邮箱。', action: '查看导师档案', href: entityHref('teacher', 'xu-ting'), entity: 'teacher:xu-ting' }
      ])}
      ${docFooter(d.sources)}
    `;
  }

  function renderTeacher(id) {
    const t = D.teachers[id];
    if (!t) return renderNotFound('未找到该导师档案', '#/teachers', '返回导师资料目录');

    const teacherDirs = t.directions.map(did => D.directions[did]).filter(Boolean);
    const teacherPapers = t.papers.map(pid => D.papers[pid]).filter(Boolean);
    const teacherProjects = D.projects.filter(p => t.projects.includes(p.id));

    const dirBody = `
      <p class="prose">${esc(t.researchIntro)}</p>
      <div class="chip-list" aria-label="公开研究方法">
        ${t.methods.map(m => `<span class="method-chip">${esc(m)}</span>`).join('')}
      </div>
      <div class="spotlight-grid" style="margin-top:16px;">
        ${teacherDirs.map(d => `
          <a class="spotlight-card" href="${entityHref('direction', d.id)}" data-entity="direction:${esc(d.id)}">
            <span class="card-kicker">${icon('network')}${esc(d.discipline)}</span>
            <h3>${esc(d.name)}</h3>
            <p>${esc(d.subtitle)}</p>
            <span class="card-footer-link">进入方向文档 ${icon('arrow')}</span>
          </a>
        `).join('')}
      </div>
    `;

    const mentoringBody = `
      <dl class="mentoring-grid">
        ${t.mentoring.map(m => `
          <div class="mentoring-card">
            <dt>${esc(m.label)}</dt>
            <dd>${esc(m.value)}</dd>
          </div>
        `).join('')}
      </dl>
      <div class="contact-tip-box">
        <strong>联系建议：</strong>${esc(t.contactTips)}
      </div>
      <div class="hero-links">
        ${externalLink(t.officialUrl, '查看中山医学院官网导师档案')}
      </div>
    `;

    const worksBody = `
      ${teacherPapers.map(p => paperCardHtml(p)).join('')}
      <div style="margin-top:20px;">
        <h3 style="font-size:15px;font-weight:700;margin-bottom:12px;">指导的往届大创项目</h3>
        ${teacherProjects.map(projectCardHtml).join('')}
      </div>
    `;

    return `
      ${docTopline('teacher', t.name)}
      <header class="doc-hero">
        <div class="teacher-hero">
          <div class="profile-avatar" aria-hidden="true">${esc(t.monogram)}</div>
          <div>
            <div class="doc-eyebrow">
              <span class="badge">${esc(t.department)}</span>
              <span>${esc(t.role)}</span>
            </div>
            <div class="identity-line">
              <h1 id="page-title" tabindex="-1">${esc(t.name)}</h1>
              <span>${esc(t.title)} · ${esc(t.englishName)}</span>
            </div>
            <p class="hero-subtitle">${esc(t.summary)}</p>
            <div class="email-row">
              <a class="email-link" href="mailto:${esc(t.email)}">${esc(t.email)}</a>
              <button class="mini-btn" type="button" data-action="copy-text" data-copy="${esc(t.email)}">
                ${icon('copy')}<span>复制邮箱</span>
              </button>
              ${externalLink(t.officialUrl, '学院官网原页')}
            </div>
          </div>
        </div>
      </header>
      ${section('research', '01', '研究方向与方法', dirBody)}
      ${section('mentoring', '02', '招生与带教安排', mentoringBody)}
      ${section('works', '03', '代表论文与大创带教', worksBody)}
      ${continueExploring([
        { icon: 'network', type: '研究方向', title: '慢性疼痛与抑郁共病', desc: '从基础学科问题切入，了解该方向的研究难点与学习路径。', action: '进入方向文档', href: '#/direction/chronic-pain-depression', entity: 'direction:chronic-pain-depression' },
        { icon: 'flask', type: '大创档案', title: '2022 年大创项目档案', desc: '查看同年度中山医学院慢性疼痛相关公开结题项目与评审 PDF。', action: '浏览大创档案', href: '#/projects' }
      ])}
      ${docFooter(t.sources)}
    `;
  }

  function renderPaper(id) {
    const p = D.papers[id];
    if (!p) return renderNotFound('未找到该论文导读', '#/papers', '返回论文导读目录');

    const dirs = p.directions.map(did => D.directions[did]).filter(Boolean);
    const teachers = p.teachers.map(tid => D.teachers[tid]).filter(Boolean);

    const digestBody = `
      <div class="question-depth-grid">
        <article class="question-depth"><h4>要解决的问题</h4><p>${esc(p.digest.problem)}</p></article>
        <article class="question-depth"><h4>实验与方法</h4><p>${esc(p.digest.approach)}</p></article>
        <article class="question-depth"><h4>核心发现</h4><p>${esc(p.digest.findings)}</p></article>
        <article class="question-depth"><h4>研究边界</h4><p>${esc(p.digest.boundary)}</p></article>
      </div>
    `;

    const circuitBody = `
      <p class="section-lead">作者在小鼠模型中区分了丘脑室旁核（PVT）前区与后区向不同脑区投射所对应的行为分工：</p>
      ${circuitDiagramHtml(p)}
    `;

    const guideBody = `
      <div class="example-box" style="margin-top:0;">
        <span class="example-label">${icon('book')}阅读抓手</span>
        <h3>先分开看行为，再看脑区亚区投射</h3>
        <p class="prose">${esc(p.undergraduateGuide)}</p>
      </div>
    `;

    const relationBody = `
      <div class="chip-list" style="margin-top:0;margin-bottom:16px;">
        ${dirs.map(d => `<a class="entity-pill" href="${entityHref('direction', d.id)}" data-entity="direction:${esc(d.id)}">${icon('network')}${esc(d.name)}</a>`).join('')}
      </div>
      <div class="directory-list">
        ${teachers.map(t => `
          <a class="directory-row" href="${entityHref('teacher', t.id)}" data-entity="teacher:${esc(t.id)}">
            <span class="directory-symbol">${esc(t.monogram)}</span>
            <div class="directory-copy">
              <div class="directory-title">
                <h2>${esc(t.name)}</h2>
                <span class="badge">${esc(t.title)}</span>
              </div>
              <p>${esc(t.summary)}</p>
              <div class="directory-meta"><span>${esc(t.department)}</span><span>${esc(t.email)}</span></div>
            </div>
            <span class="directory-arrow">${icon('arrow')}</span>
          </a>
        `).join('')}
      </div>
    `;

    return `
      ${docTopline('paper', p.journal + ' · ' + p.year)}
      <header class="doc-hero">
        <div class="doc-eyebrow">
          <span class="badge violet">论文导读</span>
          <span>${esc(p.journal)} · ${esc(p.year)}</span>
          <span class="code-pill">DOI ${esc(p.doi)}</span>
          <span class="code-pill">PMID ${esc(p.pmid)}</span>
        </div>
        <h1 id="page-title" tabindex="-1">${esc(p.chineseTitle)}</h1>
        <p class="paper-original-title" lang="en">${esc(p.originalTitle)}</p>
        <div class="hero-links">
          ${externalLink(p.doiUrl, '阅读论文原文 (DOI)')}
          ${externalLink(p.newsUrl, '学院科研报道')}
        </div>
      </header>
      ${section('digest', '01', '摘要要点与核心发现', digestBody)}
      ${section('circuit', '02', 'PVT 双通路神经环路图解', circuitBody)}
      ${section('guide', '03', '本科生导读与研究边界', guideBody)}
      ${section('related', '04', '关联研究方向与导师', relationBody)}
      ${continueExploring([
        { icon: 'network', type: '研究方向', title: '慢性疼痛与抑郁共病', desc: '把这篇论文放回方向背景里，看看它回答了哪一个核心问题。', action: '返回方向文档', href: '#/direction/chronic-pain-depression', entity: 'direction:chronic-pain-depression' },
        { icon: 'user', type: '导师档案', title: '徐婷 · 副教授', desc: '了解该成果关联导师的研究方法与往届大创指导记录。', action: '查看导师档案', href: entityHref('teacher', 'xu-ting'), entity: 'teacher:xu-ting' }
      ])}
      ${docFooter(p.sources)}
    `;
  }

  function renderProjects() {
    const q = normalizeSearch(directoryQuery);
    const terms = q ? q.split(/\s+/).filter(Boolean) : [];
    const filtered = D.projects.filter(pr => {
      if (projectFilter === 'topics' && pr.kind !== 'topic') return false;
      if (projectFilter === 'good' && pr.result !== '结题良好') return false;
      if (projectFilter === 'pass' && pr.result !== '结题通过') return false;
      if (projectFilter === 'linked-teacher' && !pr.advisorId) return false;
      const haystack = normalizeSearch([pr.title, pr.code, pr.year, pr.level, pr.result, pr.advisor, ...pr.keywords].join(' '));
      return terms.every(term => haystack.includes(term));
    });

    const filters = [
      ['all', `全部 (${D.projects.length})`],
      ['topics', '2027 年选题'],
      ['good', '结题良好'],
      ['pass', '结题通过'],
      ['linked-teacher', '可查看导师档案']
    ];

    return `
      <header class="directory-header">
        <h1 id="page-title" tabindex="-1">大创项目档案</h1>
        <p>浏览 2027 年大创选题和 2022 年结题记录，可按题目、指导教师或结题等级筛选。</p>
      </header>

      <div class="directory-toolbar">
        <label class="directory-search">
          ${icon('search')}
          <input id="directory-search-input" type="search" value="${esc(directoryQuery)}" placeholder="搜索课题名称、项目编号或指导教师" aria-label="搜索大创项目">
        </label>
        <span class="directory-count" id="directory-count" role="status">${filtered.length} 项记录</span>
      </div>

      <div class="filter-pills" role="group" aria-label="大创项目筛选">
        ${filters.map(([key, label]) => `
          <button class="filter-pill ${projectFilter === key ? 'active' : ''}" type="button" data-project-filter="${esc(key)}" aria-pressed="${projectFilter === key}">${esc(label)}</button>
        `).join('')}
      </div>

      <div class="directory-list" id="directory-list">
        ${filtered.length ? filtered.map(projectCardHtml).join('') : `<div class="empty-state" role="status">没有匹配当前筛选条件的大创项目，可以切换筛选或清空搜索词。</div>`}
      </div>

      ${filtered.some(pr => pr.kind === 'topic') ? `<p class="project-details">选题来源为${esc(D.sources['dachuang-2027-topics'].label)}。当前名额及申报安排以学院通知为准。</p>` : ''}
      ${filtered.some(pr => pr.result) ? `<div class="hero-links" style="margin-top:22px;">
        ${externalLink(D.sources['dachuang-2022-pdf'].url, '查看学院 2022 年结题评审结果原文 (PDF)')}
        <a class="entity-pill" href="#/direction/chronic-pain-depression" data-entity="direction:chronic-pain-depression">${icon('network')}关联研究方向：慢性疼痛与抑郁共病</a>
      </div>` : ''}
    `;
  }

  function renderNotFound(title, href, linkText) {
    return `
      <div class="empty-state" style="margin-top:24px;">
        <h1 id="page-title" tabindex="-1" style="font-size:20px;color:var(--ink);margin-bottom:8px;">${esc(title)}</h1>
        <p>该档案暂未收录或链接有误。</p>
        <div style="margin-top:14px;"><a class="btn-primary" href="${esc(href)}">${esc(linkText)}</a></div>
      </div>
    `;
  }

  /* ---------- Right Companion Panel ---------- */

  function isDetailRoute(route) {
    return ['direction', 'teacher', 'paper'].includes(route);
  }

  function currentEntityKey() {
    return isDetailRoute(current.route) ? keyOf(current.route, current.id) : '';
  }

  function computeRelations(kind, id) {
    const relations = [];
    const item = getEntity(kind, id);
    if (!item) return relations;

    (item.directions || []).forEach(did => {
      const d = D.directions[did];
      if (d) relations.push({ kind: 'direction', id: did, title: d.name, rel: '所属方向' });
    });
    (item.teachers || []).forEach(tid => {
      const t = D.teachers[tid];
      if (t) relations.push({ kind: 'teacher', id: tid, title: `${t.name} · ${t.title}`, rel: '关联导师' });
    });
    (item.papers || []).forEach(pid => {
      const p = D.papers[pid];
      if (p) relations.push({ kind: 'paper', id: pid, title: p.chineseTitle, rel: '代表论文' });
    });
    (item.projects || []).forEach(prId => {
      const pr = D.projects.find(x => x.id === prId);
      if (pr) relations.push({ kind: 'project', id: prId, title: pr.title, rel: `${pr.year} · ${pr.result}` });
    });
    return relations;
  }

  function renderContextPanel() {
    const panel = $('#context-panel');
    const toggle = $('.context-toggle');
    if (!isDetailRoute(current.route)) {
      panel.innerHTML = '';
      if (toggle) toggle.hidden = true;
      return;
    }
    if (toggle) toggle.hidden = false;

    const key = currentEntityKey();
    const item = getEntity(current.route, current.id);
    if (!item) { panel.innerHTML = ''; return; }

    const rels = computeRelations(current.route, current.id);
    const pageNotes = notes.filter(n => n.page === key);
    const sources = (item.sources || []).map(sid => D.sources[sid]).filter(Boolean);

    const tabsHtml = `
      <div class="context-header">
        <div class="context-tabs" role="tablist" aria-label="辅助面板">
          <button class="context-tab ${contextTab === 'relations' ? 'active' : ''}" type="button" role="tab" aria-selected="${contextTab === 'relations'}" data-context-tab="relations">
            知识关联<span>${rels.length}</span>
          </button>
          <button class="context-tab ${contextTab === 'notes' ? 'active' : ''}" type="button" role="tab" aria-selected="${contextTab === 'notes'}" data-context-tab="notes">
            笔记与提问<span>${pageNotes.length}</span>
          </button>
        </div>
        <button class="icon-button context-close" type="button" data-action="close-context" aria-label="关闭辅助面板">${icon('close')}</button>
      </div>
    `;

    let bodyHtml = '';
    if (contextTab === 'relations') {
      bodyHtml = `
        <div class="network-summary">
          <div class="network-center">${icon(typeMeta[current.route].icon)}<span>${esc(entityTitle(current.route, item))}</span></div>
          ${rels.map(r => `
            <a class="network-node" href="${entityHref(r.kind, r.id)}" ${r.kind !== 'project' ? `data-entity="${keyOf(r.kind, r.id)}"` : ''}>
              <span>${esc(r.title)}</span>
              <span>${esc(r.rel)}</span>
            </a>
          `).join('')}
        </div>
        <div class="context-section-label">已核对公开来源</div>
        <div class="context-source-list">
          ${sources.map(s => `<a class="context-source-link" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${icon('external')}<span>${esc(s.label)}</span></a>`).join('')}
        </div>
      `;
    } else {
      bodyHtml = `
        <p class="note-tip">记录阅读疑问或个人笔记（保存在当前浏览器本地）。</p>
        <div style="margin-bottom:12px;">
          <button class="btn-secondary" style="width:100%;justify-content:center;" type="button" data-action="open-add-note">${icon('plus')}记下问题或笔记</button>
        </div>
        ${pageNotes.length ? pageNotes.map(n => `
          <article class="note-card">
            <div class="note-top">
              <span class="badge ${n.type === 'question' ? '' : 'neutral'}">${n.type === 'question' ? '问题' : '笔记'}</span>
              ${n.sample ? '<span class="badge warm">示例</span>' : ''}
              <small>${esc(n.date)}</small>
            </div>
            ${n.quote ? `<p class="note-quote">${esc(n.quote)}</p>` : ''}
            <p class="note-text">${esc(n.text)}</p>
            ${n.answer ? `<div class="note-answer"><strong>参考整理：</strong>${esc(n.answer)}</div>` : ''}
            <div class="note-actions">
              <button type="button" data-action="reply-note" data-id="${esc(n.id)}">${n.answer ? '补充记录' : '添加记录'}</button>
              <button type="button" data-action="toggle-note-resolved" data-id="${esc(n.id)}">${n.resolved ? '已标记解决' : '标记已解决'}</button>
            </div>
          </article>
        `).join('') : '<div class="empty-state">当前页面还没有本地笔记，点击上方按钮添加第一条。</div>'}
      `;
    }

    panel.innerHTML = tabsHtml + bodyHtml;
  }

  /* ---------- Navigation, Outline & Counts ---------- */

  function updateSidebar() {
    const activeMap = {
      home: 'home',
      directions: 'directions',
      direction: 'directions',
      teachers: 'teachers',
      teacher: 'teachers',
      papers: 'papers',
      paper: 'papers',
      projects: 'projects'
    };
    const activeKey = activeMap[current.route] || 'home';
    document.querySelectorAll('#module-navigation .nav-item').forEach(link => {
      const isCurrent = link.dataset.nav === activeKey;
      link.classList.toggle('active', isCurrent);
      if (isCurrent) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });

    const isPortal = !isDetailRoute(current.route);
    document.body.classList.toggle('portal-view', isPortal);

    const outlineWrap = $('#document-outline');
    const mobileOutline = $('#mobile-outline');
    const sections = [...document.querySelectorAll('[data-section]')];

    if (isPortal || !sections.length) {
      outlineWrap.hidden = true;
      mobileOutline.hidden = true;
      $('#outline').innerHTML = '';
      mobileOutline.innerHTML = '';
    } else {
      outlineWrap.hidden = false;
      mobileOutline.hidden = false;
      const itemsHtml = (cls) => sections.map((sec, idx) => {
        const heading = sec.querySelector('h2')?.textContent || '';
        return `<button class="${cls} ${idx === 0 ? 'active' : ''}" type="button" data-scroll="${esc(sec.id)}"><span>${String(idx + 1).padStart(2, '0')}</span>${esc(heading)}</button>`;
      }).join('');
      $('#outline').innerHTML = itemsHtml('outline-link');
      mobileOutline.innerHTML = itemsHtml('mobile-outline-link');
    }

    observer?.disconnect();
    if (!isPortal && sections.length && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            document.querySelectorAll('.outline-link, .mobile-outline-link').forEach(btn => {
              btn.classList.toggle('active', btn.dataset.scroll === entry.target.id);
            });
          }
        }
      }, { rootMargin: '-12% 0px -65% 0px', threshold: 0 });
      sections.forEach(sec => observer.observe(sec));
    }

    $('#qa-count').textContent = String(notes.length);
    $('#fav-count').textContent = String(favorites.length);
  }

  /* ---------- Router ---------- */

  function parseHash() {
    const raw = (window.location.hash || '#/').replace(/^#/, '');
    const path = raw.split('?')[0];
    const parts = path.split('/').filter(Boolean);
    if (!parts.length) return { route: 'home', id: '' };
    const head = parts[0];
    if (['directions', 'teachers', 'papers', 'projects'].includes(head) && parts.length === 1) {
      return { route: head, id: '' };
    }
    if (['direction', 'teacher', 'paper'].includes(head) && parts[1]) {
      try {
        return { route: head, id: decodeURIComponent(parts[1]) };
      } catch {
        return { route: 'home', id: '' };
      }
    }
    return { route: 'home', id: '' };
  }

  function renderRoute(focusHeading = false) {
    const parsed = parseHash();
    const changed = parsed.route !== current.route || parsed.id !== current.id;
    current = parsed;
    if (changed) {
      directoryQuery = '';
      if (parsed.route !== 'projects') projectFilter = 'all';
      closeDrawers();
    }

    const doc = $('#document');
    let html = '';
    let title = '中山医科研 · iWiki';

    if (current.route === 'home') {
      html = renderHome();
    } else if (['directions', 'teachers', 'papers'].includes(current.route)) {
      html = renderDirectory(current.route);
      const label = { directions: '研究方向', teachers: '导师资料', papers: '论文导读' }[current.route];
      title = `${label} · 中山医科研 · iWiki`;
    } else if (current.route === 'projects') {
      html = renderProjects();
      title = '大创项目档案 · 中山医科研 · iWiki';
    } else if (current.route === 'direction') {
      html = renderDirection(current.id);
      const d = D.directions[current.id];
      title = d ? `${d.name} · 中山医科研 · iWiki` : '未找到方向 · 中山医科研 · iWiki';
    } else if (current.route === 'teacher') {
      html = renderTeacher(current.id);
      const t = D.teachers[current.id];
      title = t ? `${t.name} · 中山医科研 · iWiki` : '未找到导师 · 中山医科研 · iWiki';
    } else if (current.route === 'paper') {
      html = renderPaper(current.id);
      const p = D.papers[current.id];
      title = p ? `${p.chineseTitle} · 中山医科研 · iWiki` : '未找到论文 · 中山医科研 · iWiki';
    }

    doc.innerHTML = html;
    document.title = title;
    updateSidebar();
    renderContextPanel();
    $('#entity-preview').hidden = true;

    if (focusHeading) {
      window.scrollTo(0, 0);
      const h1 = doc.querySelector('h1');
      h1?.focus({ preventScroll: true });
    }
  }

  /* ---------- Dialogs: Search, QA, Favorites, Notes ---------- */

  function openDialog(title, html) {
    const dialog = $('#main-dialog');
    $('#dialog-title').textContent = title;
    $('#dialog-body').innerHTML = html;
    if (!dialog.open && typeof dialog.showModal === 'function') dialog.showModal();
  }

  function closeDialog() {
    const dialog = $('#main-dialog');
    if (dialog.open && typeof dialog.close === 'function') dialog.close();
  }

  function renderSearchModalResults(query) {
    const results = searchEntries(query);
    activeSearchIndex = results.length ? 0 : -1;
    const status = $('#modal-search-status');
    const container = $('#modal-search-results');
    if (!status || !container) return;

    status.textContent = query.trim()
      ? (results.length ? `找到 ${results.length} 条相关内容` : '没有找到匹配内容')
      : `全部可检索档案（${results.length} 条）`;

    if (!results.length) {
      container.innerHTML = `<div class="empty-state">没有找到“${esc(query)}”相关内容，可以试试“慢性疼痛”“徐婷”“PVT”“fMRI”或“TNFα-NLRP3”。</div>`;
      return;
    }

    container.innerHTML = results.map((item, idx) => `
      <a class="search-result-item ${idx === activeSearchIndex ? 'active' : ''}" href="${esc(item.href)}" data-search-idx="${idx}">
        ${icon(typeMeta[item.kind].icon)}
        <div class="search-result-copy">
          <strong>${highlightMatch(item.title, query)}</strong>
          <small>${highlightMatch(item.subtitle, query)}</small>
        </div>
        <span class="search-result-type">${esc(typeMeta[item.kind].label)}</span>
      </a>
    `).join('');
  }

  function openSearchModal(initialQuery = '') {
    const suggestions = ['慢性疼痛', '徐婷', 'PVT', 'fMRI', 'TNFα-NLRP3', 'Advanced Science'];
    openDialog('搜索中山医科研档案', `
      <label class="sr-only" for="modal-search-input">搜索导师、方向、论文或大创</label>
      <input class="dialog-input" id="modal-search-input" type="search" value="${esc(initialQuery)}" placeholder="输入关键词：导师、脑区、DOI、PMID、大创编号或课题…" autocomplete="off">
      <div class="search-suggestions" aria-label="推荐关键词">
        ${suggestions.map(word => `<button class="suggestion-chip" type="button" data-search-chip="${esc(word)}">${esc(word)}</button>`).join('')}
      </div>
      <div class="search-status" id="modal-search-status" role="status"></div>
      <div class="search-results-list" id="modal-search-results"></div>
    `);
    renderSearchModalResults(initialQuery);
    $('#modal-search-input')?.focus();
  }

  function openQaModal() {
    openDialog('笔记与提问汇总', `
      <p class="dialog-help">汇总本地记录的阅读问题与示例提问，点击链接可回到对应档案继续查看。</p>
      ${notes.length ? notes.map(n => {
        const [kind, id] = String(n.page || '').split(':');
        const target = getEntity(kind, id);
        return `
          <article class="note-card">
            <div class="note-top">
              <span class="badge ${n.type === 'question' ? '' : 'neutral'}">${n.type === 'question' ? '问题' : '笔记'}</span>
              ${n.sample ? '<span class="badge warm">示例</span>' : ''}
              <span>${esc(target ? entityTitle(kind, target) : '中山医科研')}</span>
              <small>${n.resolved ? '已解决' : '待讨论'}</small>
            </div>
            <p class="note-text">${esc(n.text)}</p>
            ${n.answer ? `<div class="note-answer">${esc(n.answer)}</div>` : ''}
            <div class="note-actions">
              <a class="entity-link" href="${esc(entityHref(kind, id))}" data-close-on-nav>前往对应文档 ${icon('arrow')}</a>
            </div>
          </article>
        `;
      }).join('') : '<div class="empty-state">还没有保存的问题或笔记。</div>'}
    `);
  }

  function openFavoritesModal() {
    const items = favorites.map(key => {
      const [kind, id] = key.split(':');
      const entity = getEntity(kind, id);
      return entity ? { key, kind, id, entity } : null;
    }).filter(Boolean);

    openDialog('我的收藏', items.length ? `
      <p class="dialog-help">收藏的档案保存在当前浏览器本地，点击可直接打开。</p>
      <div class="search-results-list">
        ${items.map(({ key, kind, id, entity }) => `
          <div class="search-result-item" style="justify-content:space-between;">
            <a href="${esc(entityHref(kind, id))}" style="display:flex;align-items:center;gap:10px;flex:1;min-width:0;" data-close-on-nav>
              ${icon(typeMeta[kind].icon)}
              <div class="search-result-copy">
                <strong>${esc(entityTitle(kind, entity))}</strong>
                <small>${esc(typeMeta[kind].label)}</small>
              </div>
            </a>
            <button class="mini-btn" type="button" data-action="remove-favorite" data-key="${esc(key)}">移除</button>
          </div>
        `).join('')}
      </div>
    ` : '<div class="empty-state">还没有收藏任何文档。在方向、导师或论文页右上角点击“收藏”即可加入。</div>');
  }

  function openAddNoteModal() {
    const key = currentEntityKey();
    if (!key) return;
    openDialog('记录阅读问题或笔记', `
      <label class="dialog-label" for="note-type-select">类型</label>
      <select class="dialog-input" id="note-type-select" style="margin-bottom:12px;">
        <option value="question">提出问题</option>
        <option value="note">阅读笔记</option>
      </select>
      <label class="dialog-label" for="note-quote-input">关联原文摘录（可选）</label>
      <input class="dialog-input" id="note-quote-input" type="text" maxlength="200" placeholder="例如：PVT 前区经伏隔核的环路参与抑郁样行为" style="margin-bottom:12px;">
      <label class="dialog-label" for="note-body-input">内容</label>
      <textarea class="dialog-textarea" id="note-body-input" maxlength="1000" placeholder="写下你的问题、对比思路或需要向导师确认的要点…"></textarea>
      <div class="dialog-footer">
        <button class="btn-secondary" type="button" data-action="close-dialog">取消</button>
        <button class="btn-primary" type="button" data-action="submit-note">保存</button>
      </div>
    `);
    $('#note-body-input')?.focus();
  }

  /* ---------- Utilities: Drawers, Toast, Clipboard, Hover Preview ---------- */

  function toast(message) {
    const el = $('#toast');
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
  }

  async function copyText(text, successMsg = '已复制到剪贴板') {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        toast(successMsg);
        return;
      }
      throw new Error('Clipboard API unavailable');
    } catch {
      openDialog('手动复制', `
        <label class="dialog-label" for="manual-copy-box">请选中下方内容复制</label>
        <textarea class="dialog-textarea" id="manual-copy-box" readonly>${esc(text)}</textarea>
      `);
      $('#manual-copy-box')?.select();
    }
  }

  function closeDrawers() {
    document.body.classList.remove('nav-open', 'context-open');
    const menuBtn = $('.mobile-menu-btn');
    if (menuBtn) menuBtn.setAttribute('aria-expanded', 'false');
    const backdrop = $('#drawer-backdrop');
    if (backdrop) backdrop.hidden = true;
  }

  function showEntityPreview(target) {
    if (window.innerWidth <= 768) return;
    const raw = target.dataset.entity;
    if (!raw) return;
    const [kind, id] = raw.split(':');
    const item = getEntity(kind, id);
    if (!item) return;
    const copy = entityPreviewCopy(kind, item);
    const preview = $('#entity-preview');
    preview.innerHTML = `<strong>${esc(copy.title)}</strong><p>${esc(copy.summary)}</p><small>${esc(copy.meta)}</small>`;
    const rect = target.getBoundingClientRect();
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - 296));
    const top = rect.bottom + 8 + 120 > window.innerHeight ? Math.max(12, rect.top - 128) : rect.bottom + 8;
    preview.style.left = `${left}px`;
    preview.style.top = `${top}px`;
    preview.hidden = false;
  }

  /* ---------- Event Listeners ---------- */

  document.addEventListener('click', async event => {
    const filterBtn = event.target.closest('[data-project-filter]');
    if (filterBtn) {
      projectFilter = filterBtn.dataset.projectFilter;
      renderRoute(false);
      return;
    }

    const chip = event.target.closest('[data-search-chip]');
    if (chip) {
      const input = $('#modal-search-input');
      if (input) {
        input.value = chip.dataset.searchChip;
        renderSearchModalResults(input.value);
        input.focus();
      }
      return;
    }

    const scrollBtn = event.target.closest('[data-scroll]');
    if (scrollBtn) {
      const targetEl = document.getElementById(scrollBtn.dataset.scroll);
      if (targetEl) targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      closeDrawers();
      return;
    }

    const ctxTabBtn = event.target.closest('[data-context-tab]');
    if (ctxTabBtn) {
      contextTab = ctxTabBtn.dataset.contextTab;
      renderContextPanel();
      return;
    }

    const link = event.target.closest('a[href^="#/"]');
    if (link) {
      if ($('#main-dialog')?.open) closeDialog();
      closeDrawers();
      if (link.getAttribute('href') === window.location.hash) {
        renderRoute(true);
      }
      return;
    }

    const actionEl = event.target.closest('[data-action]');
    if (!actionEl) return;
    const action = actionEl.dataset.action;

    if (action === 'open-search') {
      openSearchModal();
    } else if (action === 'open-qa') {
      closeDrawers();
      openQaModal();
    } else if (action === 'open-favorites') {
      closeDrawers();
      openFavoritesModal();
    } else if (action === 'close-dialog') {
      closeDialog();
    } else if (action === 'toggle-nav') {
      const opening = !document.body.classList.contains('nav-open');
      closeDrawers();
      if (opening) {
        document.body.classList.add('nav-open');
        actionEl.setAttribute('aria-expanded', 'true');
        $('#drawer-backdrop').hidden = false;
      }
    } else if (action === 'toggle-context') {
      const opening = !document.body.classList.contains('context-open');
      closeDrawers();
      if (opening) {
        document.body.classList.add('context-open');
        $('#drawer-backdrop').hidden = false;
      }
    } else if (action === 'close-context') {
      closeDrawers();
    } else if (action === 'toggle-digest') {
      const pid = actionEl.dataset.paper;
      const box = $(`#paper-digest-${pid}`);
      if (box) {
        const nextOpen = box.hidden;
        box.hidden = !nextOpen;
        actionEl.setAttribute('aria-expanded', String(nextOpen));
        const label = actionEl.querySelector('span');
        if (label) label.textContent = nextOpen ? '收起摘要导读' : '展开摘要导读';
      }
    } else if (action === 'toggle-favorite') {
      const key = actionEl.dataset.key;
      const exists = favorites.includes(key);
      favorites = exists ? favorites.filter(k => k !== key) : [...favorites, key];
      saveStore('favorites', favorites);
      actionEl.setAttribute('aria-pressed', String(!exists));
      const span = actionEl.querySelector('span');
      if (span) span.textContent = exists ? '收藏' : '已收藏';
      $('#fav-count').textContent = String(favorites.length);
      toast(exists ? '已取消收藏' : '已加入本地收藏');
    } else if (action === 'remove-favorite') {
      const key = actionEl.dataset.key;
      favorites = favorites.filter(k => k !== key);
      saveStore('favorites', favorites);
      $('#fav-count').textContent = String(favorites.length);
      if (currentEntityKey() === key) renderRoute(false);
      openFavoritesModal();
    } else if (action === 'share-link') {
      await copyText(window.location.href, '已复制当前页面链接');
    } else if (action === 'copy-text') {
      await copyText(actionEl.dataset.copy || '', '已复制邮箱地址');
    } else if (action === 'open-add-note') {
      openAddNoteModal();
    } else if (action === 'submit-note') {
      const body = $('#note-body-input')?.value.trim();
      if (!body) {
        toast('请先填写问题或笔记内容');
        return;
      }
      const type = $('#note-type-select')?.value === 'note' ? 'note' : 'question';
      const quote = $('#note-quote-input')?.value.trim() || '';
      notes.unshift({
        id: `local-${Date.now()}`,
        page: currentEntityKey(),
        type,
        author: '本地记录',
        sample: false,
        date: new Date().toLocaleDateString('zh-CN'),
        quote,
        text: body,
        answer: '',
        resolved: false
      });
      saveStore('notes', notes);
      closeDialog();
      contextTab = 'notes';
      renderContextPanel();
      $('#qa-count').textContent = String(notes.length);
      toast('已保存到本地笔记');
    } else if (action === 'reply-note') {
      const targetNote = notes.find(n => n.id === actionEl.dataset.id);
      if (!targetNote) return;
      openDialog('补充回答或参考整理', `
        <p class="dialog-help">${esc(targetNote.text)}</p>
        <label class="dialog-label" for="reply-body-input">补充内容</label>
        <textarea class="dialog-textarea" id="reply-body-input" maxlength="1000">${esc(targetNote.answer || '')}</textarea>
        <div class="dialog-footer">
          <button class="btn-secondary" type="button" data-action="close-dialog">取消</button>
          <button class="btn-primary" type="button" data-action="save-reply" data-id="${esc(targetNote.id)}">保存</button>
        </div>
      `);
      $('#reply-body-input')?.focus();
    } else if (action === 'save-reply') {
      const targetNote = notes.find(n => n.id === actionEl.dataset.id);
      if (!targetNote) return;
      targetNote.answer = $('#reply-body-input')?.value.trim() || '';
      saveStore('notes', notes);
      closeDialog();
      renderContextPanel();
      toast('已更新记录');
    } else if (action === 'toggle-note-resolved') {
      const targetNote = notes.find(n => n.id === actionEl.dataset.id);
      if (!targetNote) return;
      targetNote.resolved = !targetNote.resolved;
      saveStore('notes', notes);
      renderContextPanel();
    }
  });

  $('#drawer-backdrop')?.addEventListener('click', closeDrawers);

  document.addEventListener('input', event => {
    if (event.target.id === 'directory-search-input') {
      directoryQuery = event.target.value;
      const selectionStart = event.target.selectionStart;
      renderRoute(false);
      const nextInput = $('#directory-search-input');
      if (nextInput) {
        nextInput.focus();
        if (typeof selectionStart === 'number') {
          try { nextInput.setSelectionRange(selectionStart, selectionStart); } catch {}
        }
      }
      return;
    }
    if (event.target.id === 'modal-search-input') {
      renderSearchModalResults(event.target.value);
    }
  });

  document.addEventListener('keydown', event => {
    const dialogOpen = $('#main-dialog')?.open;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      openSearchModal();
      return;
    }
    if (!dialogOpen && event.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName || '')) {
      event.preventDefault();
      openSearchModal();
      return;
    }
    if (event.key === 'Escape') {
      if (dialogOpen) {
        closeDialog();
      } else {
        closeDrawers();
      }
      return;
    }

    if (dialogOpen && document.activeElement?.id === 'modal-search-input') {
      const items = [...document.querySelectorAll('#modal-search-results .search-result-item')];
      if (!items.length) return;
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        activeSearchIndex = (activeSearchIndex + 1) % items.length;
        items.forEach((el, idx) => el.classList.toggle('active', idx === activeSearchIndex));
        items[activeSearchIndex]?.scrollIntoView({ block: 'nearest' });
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        activeSearchIndex = (activeSearchIndex - 1 + items.length) % items.length;
        items.forEach((el, idx) => el.classList.toggle('active', idx === activeSearchIndex));
        items[activeSearchIndex]?.scrollIntoView({ block: 'nearest' });
      } else if (event.key === 'Enter') {
        event.preventDefault();
        const chosen = items[Math.max(0, activeSearchIndex)];
        chosen?.click();
      }
    }
  });

  // Hover preview on desktop & interactive Pathway Map highlighting on home
  document.addEventListener('mouseover', event => {
    const pathNode = event.target.closest('[data-path-node]');
    if (pathNode) {
      const status = $('#pathway-status');
      if (status) status.textContent = pathNode.dataset.pathDesc || '';
      document.querySelectorAll('[data-path-node]').forEach(n => {
        n.classList.toggle('is-highlighted', n === pathNode);
        n.classList.toggle('is-dimmed', n !== pathNode);
      });
    }
    const entityTarget = event.target.closest('[data-entity]');
    if (entityTarget) {
      clearTimeout(previewTimer);
      previewTimer = setTimeout(() => showEntityPreview(entityTarget), 240);
    }
  });

  document.addEventListener('mouseout', event => {
    const pathNode = event.target.closest('[data-path-node]');
    if (pathNode && !pathNode.contains(event.relatedTarget)) {
      const panel = $('#pathway-panel');
      if (panel && !panel.contains(event.relatedTarget)) {
        document.querySelectorAll('[data-path-node]').forEach(n => n.classList.remove('is-highlighted', 'is-dimmed'));
        const status = $('#pathway-status');
        if (status) status.textContent = '将鼠标移至上方任意节点，查看探索路径建议；点击直接进入对应文档。';
      }
    }
    const entityTarget = event.target.closest('[data-entity]');
    if (entityTarget) {
      clearTimeout(previewTimer);
      $('#entity-preview').hidden = true;
    }
  });

  document.addEventListener('focusin', event => {
    const pathNode = event.target.closest('[data-path-node]');
    if (pathNode) {
      const status = $('#pathway-status');
      if (status) status.textContent = pathNode.dataset.pathDesc || '';
      document.querySelectorAll('[data-path-node]').forEach(n => {
        n.classList.toggle('is-highlighted', n === pathNode);
        n.classList.toggle('is-dimmed', n !== pathNode);
      });
    }
  });

  document.addEventListener('focusout', event => {
    const pathNode = event.target.closest('[data-path-node]');
    if (pathNode) {
      const panel = $('#pathway-panel');
      if (panel && !panel.contains(event.relatedTarget)) {
        document.querySelectorAll('[data-path-node]').forEach(n => n.classList.remove('is-highlighted', 'is-dimmed'));
        const status = $('#pathway-status');
        if (status) status.textContent = '将鼠标移至上方任意节点，查看探索路径建议；点击直接进入对应文档。';
      }
    }
  });

  window.addEventListener('hashchange', () => renderRoute(true));
  renderRoute(false);
})();
