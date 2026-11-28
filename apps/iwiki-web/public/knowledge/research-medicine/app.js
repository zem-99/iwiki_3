(() => {
  const views = new Map(Array.from(document.querySelectorAll('[data-route]'), view => [view.dataset.route, view]));
  const navigation = document.querySelectorAll('.site-nav a');
  const form = document.querySelector('.search');
  const search = document.querySelector('#research-search');
  const results = document.querySelector('#search-results');
  const matches = document.querySelector('#search-matches');
  const status = document.querySelector('#search-status');

  function normalizeSearch(value) {
    return value.normalize('NFKC').trim().toLowerCase();
  }

  const searchEntries = Array.from(document.querySelectorAll('[data-search]'), element => ({
    title: element.textContent.trim(),
    category: element.dataset.search,
    href: element.closest('a')?.getAttribute('href') || element.closest('[data-route]').dataset.route,
    keywords: normalizeSearch(`${element.textContent} ${element.dataset.search} ${element.dataset.keywords}`),
  }));

  function closeSearch() {
    search.value = '';
    matches.replaceChildren();
    status.textContent = '';
    results.hidden = true;
  }

  function renderSearch() {
    const query = normalizeSearch(search.value);
    if (!query) {
      closeSearch();
      return;
    }
    const terms = query.split(/\s+/);
    const found = searchEntries.filter(entry => terms.every(term => entry.keywords.includes(term)));
    matches.replaceChildren(...found.map(entry => {
      const item = document.createElement('li');
      const link = document.createElement('a');
      const category = document.createElement('small');
      category.textContent = entry.category;
      link.href = entry.href;
      link.append(category, entry.title);
      item.append(link);
      return item;
    }));
    results.hidden = false;
    status.textContent = found.length ? `${found.length} 条结果` : '没有找到相关内容';
  }

  function navigate(focusHeading = false) {
    const hash = window.location.hash || '#/';
    const route = views.has(hash) ? hash : '#/';
    const heading = views.get(route).querySelector('h1');
    for (const [key, view] of views) view.hidden = key !== route;

    const section = route.startsWith('#/paper/') ? '#/direction/chronic-pain-depression' : route;
    for (const link of navigation) {
      if (link.getAttribute('href') === section) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    document.title = route === '#/' ? '中山医科研 · iWiki' : `${heading.textContent} · 中山医科研 · iWiki`;
    if (focusHeading) {
      closeSearch();
      window.scrollTo(0, 0);
      heading.focus({ preventScroll: true });
    }
  }

  search.addEventListener('input', renderSearch);
  form.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || results.hidden) return;
    event.preventDefault();
    closeSearch();
    search.focus();
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    matches.querySelector('a')?.click();
  });
  results.addEventListener('click', event => {
    const link = event.target.closest('a');
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (link.hash === window.location.hash) navigate(true);
  });
  window.addEventListener('hashchange', () => navigate(true));
  navigate();
})();
