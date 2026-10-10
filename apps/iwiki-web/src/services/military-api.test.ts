import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { resolve } from 'node:path';

class TestFile extends Blob {
  name: string;
  lastModified: number;

  constructor(parts: BlobPart[], name: string, options: { type?: string; lastModified?: number } = {}) {
    super(parts, options);
    this.name = name;
    this.lastModified = options.lastModified ?? Date.now();
  }
}
globalThis.File = TestFile as unknown as typeof File;

const bundle = await build({ stdin: { contents: 'export async function client(){return import("./military-api.ts")}', resolveDir: resolve('apps/iwiki-web/src/services') }, bundle: true, write: false, platform: 'node', format: 'esm', alias: { '@': resolve('apps/iwiki-web/src') }, define: { 'import.meta.env': '{}' } }).catch(() => null);
test('client preserves authenticated upload bytes, encoded filters/ids, versions, signals and blob response', async () => {
  assert.ok(bundle, 'Military client implementation required');
  const { militaryApi } = await (await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'))).client();
  const original = globalThis.fetch; const storage = globalThis.localStorage; const calls: { url: string; options: RequestInit }[] = [];
  globalThis.localStorage = { getItem: () => 'native-token' } as any;
  globalThis.fetch = async (url: any, options: any) => { calls.push({ url: String(url), options }); return new Response(calls.length === 6 ? '%PDF-original' : '{}', { status: 200 }); };
  try {
    const signal = new AbortController().signal; const file = new File(['%PDF-original'], '军事 #%.pdf', { type: 'application/pdf' }); const draft = { title: '学习', kind: '课件', year: null, note: '' };
    await militaryApi.listResources({ kind: '课件', search: 'a&100%_' }, signal); await militaryApi.upload(file, signal); await militaryApi.register(draft, 'upload', signal); await militaryApi.update('a/b', draft, 4, signal); await militaryApi.remove('a/b', 5, signal); const blob = await militaryApi.file('a/b', true, signal);
    assert.equal(new URL(calls[0].url, 'http://local').searchParams.get('search'), 'a&100%_'); assert.equal(new URL(calls[0].url, 'http://local').searchParams.get('kind'), '课件');
    assert.equal(calls[1].options.body, file); assert.equal(new Headers(calls[1].options.headers).get('X-Filename'), encodeURIComponent(file.name));
    assert.deepEqual(JSON.parse(String(calls[2].options.body)), { ...draft, uploadId: 'upload' }); assert.deepEqual(JSON.parse(String(calls[3].options.body)), { ...draft, expectedVersion: 4 }); assert.ok(calls[3].url.endsWith('/resources/a%2Fb')); assert.ok(calls[4].url.endsWith('/resources/a%2Fb?expectedVersion=5')); assert.equal(calls[4].options.method, 'DELETE'); assert.ok(calls[5].url.endsWith('/resources/a%2Fb/preview')); assert.equal(await blob.text(), '%PDF-original');
    assert.ok(calls.every(c => new Headers(c.options.headers).get('Authorization') === 'Bearer native-token' && c.options.signal === signal));
  } finally { globalThis.fetch = original; globalThis.localStorage = storage; }
});
test('client exposes useful status and typed preview-unavailable error', async () => {
  assert.ok(bundle, 'Military client implementation required'); const { militaryApi, MilitaryApiError } = await (await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'))).client();
  const original = globalThis.fetch; const storage = globalThis.localStorage; globalThis.localStorage = { getItem: () => null } as any;
  globalThis.fetch = async () => new Response(JSON.stringify({ error: '请下载原始文件', code: 'preview-unavailable' }), { status: 503 });
  try { await assert.rejects(() => militaryApi.file('id', true), (e: any) => e instanceof MilitaryApiError && e.status === 503 && e.code === 'preview-unavailable' && e.message === '请下载原始文件'); } finally { globalThis.fetch = original; globalThis.localStorage = storage; }
});
