import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { resolveConfig } from 'vite';
import { resolve } from 'node:path';

// Safari 18.3 has DOMMatrix, but no Iterator. Resolve the app's actual PDF
// dependency to catch startup regressions when its build selection changes.
test('PDF dependency loads before app mounting in browsers without Iterator', async () => {
  const config = await resolveConfig({ configFile: resolve('apps/iwiki-web/vite.config.ts') }, 'build');
  const pdfAlias = config.resolve.alias.find(alias => alias.find === 'pdfjs-dist');
  const bundle = await build({
    stdin: { contents: "import { getDocument, version } from 'pdfjs-dist'; globalThis.pdfReady = typeof getDocument === 'function' && !!version;", resolveDir: process.cwd() },
    bundle: true, write: false, platform: 'browser', format: 'iife',
    alias: pdfAlias ? { 'pdfjs-dist': pdfAlias.replacement } : {},
  });
  const context = { DOMMatrix: class DOMMatrix {}, console, URL, Blob, Response, DOMException, setTimeout, clearTimeout };
  runInNewContext(bundle.outputFiles[0].text, context);
  assert.equal(context.pdfReady, true);
});
