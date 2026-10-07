/* Vetted document and discussion messages cross the sandbox; credentials stay in the host. */
(() => {
  if (!window.parent || window.parent === window) return;
  const research = location.pathname.includes('/research/');
  const pattern = research
    ? /^#\/(?:(?:directions|teachers|meetings|groups|materials)|(?:direction|teacher|paper|course)\/[a-zA-Z0-9_.%~-]+(?:\?comment=[a-zA-Z0-9_.%~-]+)?)$/
    : /^#[a-zA-Z][a-zA-Z0-9_-]*$/;
  const hash = () => pattern.test(location.hash) && location.hash.length <= 500
    ? location.hash : research ? '#/directions' : '#top';
  const publish = type => parent.postMessage({ type, hash: hash() }, location.origin);

  // The sandbox has an opaque origin: preserve demo interactions in memory,
  // while keeping the host's authentication and browser storage inaccessible.
  const records = new Map();
  Object.defineProperty(window, 'localStorage', { value: {
    getItem: key => records.get(String(key)) ?? null,
    setItem: (key, value) => records.set(String(key), String(value)),
    removeItem: key => records.delete(String(key)),
    clear: () => records.clear(),
  } });

  const pending = new Map();
  let sequence = 0;
  function request(action, extra = {}) {
    return new Promise((resolve, reject) => {
      const requestId = `discussion-${++sequence}`;
      const timer = setTimeout(() => { pending.delete(requestId); reject(new Error('请求超时，请重试')); }, 20000);
      pending.set(requestId, { resolve, reject, timer });
      parent.postMessage({ type:'iwiki-discussion-request', requestId, action, ...extra }, location.origin);
    });
  }
  window.iwikiDiscussion = {
    list: () => request('list'), create: input => request('create', {input}),
    resolve: (id, resolved) => request('resolve', {id, resolved}),
    openQa: () => parent.postMessage({type:'iwiki-discussion-request',requestId:`discussion-${++sequence}`,action:'qa'},location.origin),
  };
  if (research) window.iwikiResearch = {
    loadModule: module => request('research-module', {module}),
  };
  window.addEventListener('hashchange' , () => publish('iwiki-topic-hash'));
  window.addEventListener('message', event => {
    if (event.source !== parent || event.origin !== location.origin) return;
    const data = event.data;
    if(data?.type === 'iwiki-discussion-response') {
      const entry = pending.get(data.requestId);
      if(!entry) return;
      clearTimeout(entry.timer); pending.delete(data.requestId);
      if(data.error) entry.reject(new Error(String(data.error))); else entry.resolve(data.result);
      return;
    }
    if (data?.type !== 'iwiki-topic-navigate'  || typeof data.hash !== 'string' || data.hash.length > 500 || !pattern.test(data.hash)) return;
    if (location.hash !== data.hash) location.hash = data.hash;
  });
  document.addEventListener('click', event => {
    if (!event.target.closest?.('[data-action="share"], #copy-link')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    publish('iwiki-topic-share');
  }, true);
  const style = document.createElement('style');
  style.textContent = '.brand{display:none!important}';
  document.head.append(style);
  publish('iwiki-topic-hash');
})();
