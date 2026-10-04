import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { resolve } from 'node:path';
import type { CourseApiMethods } from '../types/course-resources';
// Bundle the actual client and actual apiUrl. Only the unrelated UI initialization is stubbed.
const bundle = await build({ entryPoints: [resolve('apps/iwiki-web/src/services/api.ts')], bundle: true, platform: 'node', format: 'esm', write: false, define: { 'import.meta.env': JSON.stringify({ VITE_API_BASE: '/synthetic-api', DEV: true }) }, plugins: [{ name: 'ui-initialization-only', setup(builder) {
                builder.onResolve({ filter: /^@sse\/ui$/ }, () => ({ path: 'ui-init', namespace: 'fixture' }));
                builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export const setFileBasePath = () => {};', loader: 'js' }));
            } }] });
const client = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64')) as {
    api: CourseApiMethods;
    CourseApiError: new (status: number, detail: object) => Error & {
        status: number;
        detail: object;
    };
};
Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => 'synthetic-user-token' }, configurable: true });
test('client_uses_existing_base_bearer_structured_errors_and_canonical_aliases', async () => {
    const old = globalThis.fetch;
    let observed: {
        url: string;
        options?: RequestInit;
    } | undefined;
    globalThis.fetch = async (url, options) => {
        observed = { url: String(url), options };
        return new Response(JSON.stringify({ error: { code: 'CONFLICT', message: 'Refresh', fieldErrors: { title: 'Invalid' } } }), { status: 409, headers: { 'Content-Type': 'application/json' } });
    };
    try {
        await assert.rejects(client.api.updateCourseResource('id /', { expectedVersion: 2, title: 'Next' }), error => {
            assert.ok(error instanceof client.CourseApiError);
            assert.equal(error.status, 409);
            assert.equal((error.detail as {
                code: string;
            }).code, 'CONFLICT');
            return true;
        });
        assert.equal(observed!.url, '/synthetic-api/course-resources/resources/id%20%2F');
        assert.equal(new Headers(observed!.options!.headers).get('authorization'), 'Bearer synthetic-user-token');
        assert.equal(JSON.parse(observed!.options!.body as string).expectedVersion, 2);
        assert.equal(client.api.updateResource, client.api.updateCourseResource);
        assert.equal(client.api.listTeachers, client.api.listCourseTeachers);
    }
    finally {
        globalThis.fetch = old;
    }
});
test('binary_client_parses_rfc5987_locale_and_preserves_abort_signal', async () => {
    const old = globalThis.fetch;
    const controller = new AbortController();
    globalThis.fetch = async (_url, options) => {
        assert.equal(options?.signal, controller.signal);
        return new Response('Synthetic bytes', { headers: { 'Content-Disposition': `attachment; filename="fallback.txt"; filename*=UTF-8'zh'%E6%95%B0%E5%AD%A6.txt` } });
    };
    try {
        const result = await client.api.requestCourseFile('resource', controller.signal);
        assert.equal(await result.blob.text(), 'Synthetic bytes');
        assert.equal(result.downloadName, '数学.txt');
    }
    finally {
        globalThis.fetch = old;
    }
});
