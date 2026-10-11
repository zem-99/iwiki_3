import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { Window } from 'happy-dom';

const dom = new Window({ url: 'https://iwiki.ssemarket.cn/home' });
for (const name of ['window','document','localStorage','Node','Document','Element','HTMLElement','SVGElement','Event','MouseEvent','KeyboardEvent','location','navigator','history']) {
  Object.defineProperty(globalThis, name, { configurable: true, value: name === 'window' ? dom : dom[name] });
}
dom.matchMedia = () => ({ matches: true });
const { createApp, h, nextTick } = await import('vue');
const { parse, compileScript } = await import('@vue/compiler-sfc');
const src = resolve('apps/iwiki-web/src');
mkdirSync('.product-rules-tests', { recursive: true });
const filename = resolve('.product-rules-tests/components.mjs');
await build({ stdin: { contents: `export {default as Dialog} from './components/ProductRulesDialog.vue'; export {default as Banner} from './components/ProductRulesBanner.vue'; export {useProductRules,productRulesStorageKey} from './composables/useProductRules'; export {default as rules} from './data/product-rules.json';`, resolveDir: src }, outfile: filename, bundle: true, platform: 'node', format: 'esm', alias: { '@': src }, plugins: [{ name: 'actual-components', setup(builder) {
  builder.onResolve({ filter: /^vue$/ }, args => ({ path: import.meta.resolve(args.path), external: true }));
  builder.onLoad({ filter: /\.vue$/ }, args => {
    const { descriptor } = parse(readFileSync(args.path, 'utf8'), { filename: args.path });
    return { contents: compileScript(descriptor, { id: args.path, inlineTemplate: true }).content, loader: 'ts', resolveDir: dirname(args.path) };
  });
} }] });
let reloadNo = 0;
async function fresh() { return import(pathToFileURL(filename).href + `?reload=${reloadNo++}`); }
const mod = await fresh();
const settle = async () => { await nextTick(); await new Promise(r => setTimeout(r, 0)); await nextTick(); };
async function mount() {
  const host = document.createElement('div'); host.id = 'app'; document.body.append(host);
  const app = createApp({ render: () => h('div', [h(mod.Banner), h(mod.Dialog)]) }); app.mount(host); await settle();
  return { host, stop() { app.unmount(); host.remove(); } };
}

test('first authenticated entry opens automatically; closing remembers dismissal across navigation and reload', async () => {
  const state = mod.useProductRules(); state.maybeAutoOpen('first-user'); assert.equal(state.open.value, true);
  state.closeRules(); assert.equal(localStorage.getItem(mod.productRulesStorageKey('first-user')), '1');
  state.maybeAutoOpen('first-user'); assert.equal(state.open.value, false);
  const reloaded = await fresh(); reloaded.useProductRules().maybeAutoOpen('first-user'); assert.equal(reloaded.useProductRules().open.value, false);
});
test('new users have separate first-entry state; onboarding delays the notice without marking it read', () => {
  const state = mod.useProductRules(); state.maybeAutoOpen('new-user', true); assert.equal(state.open.value, false);
  assert.equal(localStorage.getItem(mod.productRulesStorageKey('new-user')), null);
  state.maybeAutoOpen('new-user', false); assert.equal(state.open.value, true); state.closeRules();
  state.maybeAutoOpen(''); assert.equal(state.open.value, false);
});
test('abandoning the dialog without closing (reload / tab close) still counts as delivered once', async () => {
  const state = mod.useProductRules(); state.maybeAutoOpen('abandon-user');
  assert.equal(state.open.value, true, 'first entry opens');
  assert.equal(localStorage.getItem(mod.productRulesStorageKey('abandon-user')), '1', 'delivery is recorded the moment it opens');
  // No closeRules() here: the user simply leaves (module reloaded, storage intact).
  const reloaded = await fresh(); const next = reloaded.useProductRules();
  next.maybeAutoOpen('abandon-user'); assert.equal(next.open.value, false, 'never auto-opens a second time');
});
test('disabled localStorage never prevents reading or closing; session dismissal still prevents repeated popups', () => {
  const saved = globalThis.localStorage;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem() { throw Error('disabled'); }, setItem() { throw Error('disabled'); } } });
  try {
    const state = mod.useProductRules(); state.maybeAutoOpen('storage-disabled'); assert.equal(state.open.value, true);
    assert.doesNotThrow(() => state.closeRules()); state.maybeAutoOpen('storage-disabled'); assert.equal(state.open.value, false);
  } finally { Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: saved }); }
});
test('banner opens all original paragraphs, and the close control is the first button at the top', async () => {
  const page = await mount(); try {
    const launcher = page.host.querySelector('[data-product-rules-banner]'); launcher.focus(); launcher.click(); await settle();
    const dialog = document.querySelector('[role="dialog"]'); assert.ok(dialog);
    assert.equal(dialog.querySelector('button').getAttribute('aria-label'), '关闭守则');
    assert.equal(document.activeElement, dialog.querySelector('button')); assert.equal(page.host.inert, true);
    assert.equal(document.body.style.overflow, 'hidden');
    const article = dialog.querySelector('article');
    const expected = [mod.rules.title, mod.rules.salutation, ...mod.rules.introduction,
      ...mod.rules.sections.flatMap(s => [s.heading, ...s.paragraphs]), mod.rules.conclusion.heading,
      ...mod.rules.conclusion.paragraphs, mod.rules.signature.author, mod.rules.signature.date];
    const actual = [...article.querySelectorAll('h1,h2,p')].filter(el => !el.classList.contains('product-rules-document__eyebrow') && !el.classList.contains('product-rules-document__date')).map(el => el.textContent);
    assert.deepEqual(actual, expected);
    dialog.querySelector('button').click(); await settle(); assert.equal(document.querySelector('[role="dialog"]'), null);
    assert.equal(document.activeElement, launcher); assert.equal(page.host.inert, false); assert.notEqual(document.body.style.overflow, 'hidden');
    launcher.click(); await settle(); assert.ok(document.querySelector('[role="dialog"]'));
    mod.useProductRules().closeRules(); await settle();
  } finally { page.stop(); }
});
test('Escape, backdrop and focus wrapping work without scrolling the background; unmount restores the app', async () => {
  const page = await mount(); try {
    mod.useProductRules().openRules(); await settle(); const dialog = document.querySelector('[role="dialog"]');
    const buttons = dialog.querySelectorAll('button'); buttons[buttons.length - 1].focus();
    dialog.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })); assert.equal(document.activeElement, buttons[0]);
    dialog.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })); assert.equal(document.activeElement, buttons[buttons.length - 1]);
    dialog.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await settle(); assert.equal(document.querySelector('[role="dialog"]'), null);
    mod.useProductRules().openRules(); await settle(); document.querySelector('[data-product-rules-overlay]').click(); await settle(); assert.equal(document.querySelector('[role="dialog"]'), null);
    mod.useProductRules().openRules(); await settle();
  } finally { page.stop(); assert.notEqual(document.body.style.overflow, 'hidden'); mod.useProductRules().closeRules(); }
});
test('quick navigation scrolls the selected clause inside the reader', async () => {
  const page = await mount(); try {
    mod.useProductRules().openRules(); await settle();
    const target = document.getElementById('rule-3'); let scrolled = false;
    target.scrollIntoView = options => { scrolled = options.block === 'start'; };
    document.querySelectorAll('.product-rules-document__navigation button')[2].click(); assert.equal(scrolled, true);
    mod.useProductRules().closeRules(); await settle();
  } finally { page.stop(); }
});
