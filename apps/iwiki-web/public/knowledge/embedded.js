/* Only document anchors and explicit share requests cross the sandbox boundary. */
(() => {
  if (!window.parent || window.parent === window) return;
  const research = location.pathname.includes('/research/');
  const pattern = research
    ? /^#\/(direction|teacher|paper|course)\/[a-zA-Z0-9_.%~-]+(?:\?comment=[a-zA-Z0-9_.%~-]+)?$/
    : /^#[a-zA-Z][a-zA-Z0-9_-]*$/;
  const hash = () => pattern.test(location.hash) && location.hash.length <= 500
    ? location.hash : research ? '#/direction/blockchain' : '#top';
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

  window.addEventListener('hashchange', () => publish('iwiki-topic-hash'));
  window.addEventListener('message', event => {
    if (event.source !== parent || event.origin !== location.origin) return;
    const data = event.data;
    if (data?.type !== 'iwiki-topic-navigate' || typeof data.hash !== 'string' || data.hash.length > 500 || !pattern.test(data.hash)) return;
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
