import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { build } from 'esbuild';
import { Window } from 'happy-dom';

const dom = new Window();
for (const name of ['window', 'document', 'Node', 'Element', 'HTMLElement', 'SVGElement', 'Event', 'location', 'navigator', 'history', 'localStorage', 'sessionStorage'] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: name === 'window' ? dom : dom[name as keyof Window] });
}
const { createApp, nextTick } = await import('vue');
const { createMemoryHistory, createRouter } = await import('vue-router');
const { compileScript, parse } = await import('@vue/compiler-sfc');
const bundle = await build({
  stdin: { contents: "export {default} from './FormReceiptView.vue'; export {formApi} from '@/services/form-api';", resolveDir: resolve('apps/iwiki-web/src/views/forms') },
  bundle: true, write: false, platform: 'node', format: 'esm', alias: { '@': resolve('apps/iwiki-web/src') }, define: { 'import.meta.env': '{}' },
  plugins: [{ name: 'receipt-view', setup(builder) {
    builder.onResolve({ filter: /^(vue|vue-router|pinia)$/ }, (args) => ({ path: import.meta.resolve(args.path), external: true }));
    builder.onLoad({ filter: /\.css$/ }, () => ({ contents: '', loader: 'js' }));
    builder.onLoad({ filter: /\.vue$/ }, (args) => {
      if (!args.path.endsWith('FormReceiptView.vue')) return { contents: 'export default {render:()=>null}', loader: 'js' };
      const { descriptor } = parse(readFileSync(args.path, 'utf8'), { filename: args.path });
      return { contents: compileScript(descriptor, { id: args.path, inlineTemplate: true }).content, loader: 'ts', resolveDir: dirname(args.path) };
    });
  } }],
});
const { default: View, formApi } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0]!.text).toString('base64'));
const receipt = {
  id: 'response-1', formId: 'form-1', formTitle: '测试申请', shareToken: 'share', mode: 'approval', canEdit: true,
  answers: { q1: '原始回答' }, questions: [{ id: 'q1', type: 'text', title: '申请说明', description: '', required: true, options: [] }],
  attachments: [], approvalLogs: [], matchStatus: 'none', approvalStatus: 'returned', currentNode: 1,
  createdAt: '2026-11-03T08:00:00.000Z', updatedAt: '2026-11-03T08:00:00.000Z',
};
async function settle() { await nextTick(); await new Promise((resolve) => setTimeout(resolve, 20)); await nextTick(); }

test('receipt loads, switches to query and resubmits without cloning Vue proxies', async () => {
  formApi.receipt = async () => ({ ...receipt, answers: { ...receipt.answers } });
  formApi.queryReceipt = async () => ({ receiptToken: 'new-token' });
  formApi.updateReceipt = async () => ({ ...receipt, approvalStatus: 'pending', canEdit: false });
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/forms/receipt/:responseId', name: 'form-receipt', component: View }] });
  await router.push('/forms/receipt/response-1?token=token');
  const host = dom.document.createElement('div');
  dom.document.body.append(host);
  const app = createApp(View);
  app.use(router);
  try {
    app.mount(host as unknown as Element);
    await settle();
    assert.match(host.textContent!, /测试申请/);
    assert.equal(host.querySelector('.receipt-error'), null);

    (host.querySelector('.receipt-brand a') as unknown as HTMLAnchorElement).click();
    await settle();
    assert.match(host.querySelector('.query-card')!.textContent!, /查询表单回执/);
    const inputs = host.querySelectorAll('.query-card input');
    (inputs[0] as unknown as HTMLInputElement).value = 'response-1';
    (inputs[0] as unknown as HTMLInputElement).dispatchEvent(new dom.Event('input', { bubbles: true }) as unknown as Event);
    (inputs[1] as unknown as HTMLInputElement).value = '123456';
    (inputs[1] as unknown as HTMLInputElement).dispatchEvent(new dom.Event('input', { bubbles: true }) as unknown as Event);
    (host.querySelector('.query-card slbutton') as unknown as HTMLButtonElement).click();
    await settle();
    assert.match(host.textContent!, /测试申请/);

    (host.querySelector('.resubmit slbutton') as unknown as HTMLButtonElement).click();
    await settle();
    assert.equal(host.querySelector('.receipt-error'), null);
  } finally {
    app.unmount();
    host.remove();
  }
});
