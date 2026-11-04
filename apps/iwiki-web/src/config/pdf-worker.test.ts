import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, copyFileSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
test('workspace build and dev copy the private preview PDF worker, including split deployments',()=>{
  const pkg=JSON.parse(readFileSync(resolve('apps/iwiki-web/package.json'),'utf8'));
  assert.match(pkg.scripts.prebuild ?? '',/copy-pdf-worker\.mjs/);assert.match(pkg.scripts.predev ?? '',/copy-pdf-worker\.mjs/);
});
test('missing PDF worker source fails the build instead of silently shipping a broken private preview',()=>{
  const root=mkdtempSync(join(tmpdir(),'iwiki-pdf-worker-missing-'));mkdirSync(join(root,'scripts'));
  copyFileSync(resolve('scripts/copy-pdf-worker.mjs'),join(root,'scripts/copy-pdf-worker.mjs'));
  try{const result=spawnSync(process.execPath,[join(root,'scripts/copy-pdf-worker.mjs')],{encoding:'utf8'});assert.equal(result.status,1);assert.match(result.stderr,/worker/);}finally{rmSync(root,{recursive:true,force:true});}
});

test('preview deployment contains the JBIG2 decoder and CJK maps required by scanned course PDFs',()=>{
 const result=spawnSync(process.execPath,[resolve('scripts/copy-pdf-worker.mjs')],{encoding:'utf8'});assert.equal(result.status,0,result.stderr);
 for(const file of ['wasm/jbig2.wasm','wasm/jbig2_nowasm_fallback.js','wasm/openjpeg.wasm','cmaps/UniGB-UCS2-H.bcmap','standard_fonts/FoxitFixed.pfb']){
  assert.deepEqual(readFileSync(resolve('apps/iwiki-web/public/pdfjs',file)),readFileSync(resolve('node_modules/pdfjs-dist',file)));
 }
});
