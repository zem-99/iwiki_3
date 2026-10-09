import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readdirSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import AdmZip from 'adm-zip';
import { deflateSync } from 'node:zlib';
const routes = await import('../../routes/military-resources.js').catch(() => null);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6kwAAAABJRU5ErkJggg==', 'base64');
const draft = { title: ' 军事复习 100%_ ', kind: '复习笔记', year: 2026, note: '复习说明' };
function office() { const zip = new AdmZip(); zip.addFile('[Content_Types].xml', Buffer.from('<Types/>')); zip.addFile('word/document.xml', Buffer.from('<document/>')); return zip.toBuffer(); }
async function fixture(convertOffice: any = async () => ({ ok: false, error: 'unavailable' })) {
  assert.ok(routes, 'Military resource router implementation required');
  const directory = mkdtempSync(join(tmpdir(), 'iwiki-military-test-'));
  const db = new Database(join(directory, 'test.db'));
  db.pragma('foreign_keys=ON');
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT); INSERT INTO users VALUES ('owner','上传者'),('reader','阅读者'),('admin','管理员');");
  const root = join(directory, 'private');
  const app = express();
  app.use('/api/military-resources', routes.createMilitaryResourcesRouter({ db, privateRoot: root, isAdmin: (id: string) => id === 'admin', convertOffice, authMiddleware: (req: any, _res: any, next: any) => { req.user = { id: req.headers.authorization?.slice(7) }; next(); } }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(r => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/military-resources`;
  const call = (path: string, actor = 'owner', method = 'GET', body?: unknown) => fetch(base + path, { method, headers: { Authorization: 'Bearer ' + actor, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const upload = (name = '军事.pdf', bytes: Buffer = PDF, actor = 'owner') => fetch(base + '/uploads', { method: 'POST', headers: { Authorization: 'Bearer ' + actor, 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(name) }, body: Buffer.from(bytes) });
  const register = (uploadId: string, value = draft, actor = 'owner') => call('/resources', actor, 'POST', { ...value, uploadId });
  const resource = async (name = '军事.pdf', bytes: Buffer = PDF) => { const receipt = await (await upload(name, bytes)).json(); return (await register(receipt.id)).json(); };
  return { db, directory, root, base, server, call, upload, register, resource, close: async () => { server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); db.close(); rmSync(directory, { recursive: true, force: true }); } };
}
test('all resource routes require an existing authenticated native user without organization certification', async () => {
  const f = await fixture(); try {
    for (const path of ['/resources', '/resources/missing/file', '/resources/missing/preview']) {
      assert.equal((await fetch(f.base + path)).status, 401);
      assert.equal((await f.call(path, 'ghost')).status, 401);
    }
    assert.equal((await f.upload('a.pdf', PDF, 'ghost')).status, 401);
    assert.deepEqual(await (await f.call('/resources', 'reader')).json(), []);
    assert.equal(f.db.prepare("SELECT 1 FROM sqlite_master WHERE name='organization_members'").get(), undefined);
  } finally { await f.close(); }
});
test('receipt ownership, exact retry and changed metadata conflict persist atomically across restarts', async () => {
  const f = await fixture(); try {
    const receipt = await (await f.upload()).json();
    assert.deepEqual(Object.keys(receipt).sort(), ['id', 'mime', 'originalName', 'sizeBytes']);
    assert.equal((await f.register(receipt.id, draft, 'reader')).status, 404);
    assert.equal((await f.call('/resources/' + receipt.id + '/file')).status, 404);
    const initial = await f.register(receipt.id); assert.equal(initial.status, 201);
    const record = await initial.json(); assert.equal(record.title, '军事复习 100%_'); assert.equal(record.authorName, '上传者'); assert.equal(record.authorId, 'owner'); assert.equal(record.version, 1); assert.equal(record.canManage, true);
    assert.equal((await (await f.register(receipt.id)).json()).id, record.id);
    assert.equal((await f.register(receipt.id, { ...draft, note: '不同' })).status, 409);
    assert.equal((await f.register('forged')).status, 404);
    const second = new Database(f.db.name);
    try { const { MilitaryService } = await import('./service.js'); assert.equal(new MilitaryService(second).list('reader', {})[0].id, record.id); } finally { second.close(); }
    assert.equal((f.db.prepare('SELECT count(*) AS n FROM military_resources').get() as any).n, 1);
  } finally { await f.close(); }
});
test('owner/admin maintenance enforces versions and soft deletion blocks originals and retry', async () => {
  const f = await fixture(); try {
    const receipt = await (await f.upload()).json(); const record = await (await f.register(receipt.id)).json();
    assert.equal((await f.call('/resources/' + record.id, 'reader', 'PUT', { ...draft, expectedVersion: 1 })).status, 403);
    assert.equal((await f.call('/resources/' + record.id + '?expectedVersion=1', 'reader', 'DELETE')).status, 403);
    const writes = await Promise.all(['one', 'two'].map(title => f.call('/resources/' + record.id, 'owner', 'PUT', { ...draft, title, expectedVersion: 1 })));
    assert.deepEqual(writes.map(r => r.status).sort(), [200, 409]);
    assert.equal((await f.call('/resources/' + record.id + '?expectedVersion=1', 'owner', 'DELETE')).status, 409);
    assert.equal((await f.call('/resources/' + record.id, 'admin', 'PUT', { ...draft, expectedVersion: 2 })).status, 200);
    assert.equal((await f.call('/resources/' + record.id + '?expectedVersion=3', 'admin', 'DELETE')).status, 200);
    assert.equal((await f.call('/resources/' + record.id + '/file', 'reader')).status, 404);
    assert.equal((await f.call('/resources/' + record.id + '/preview')).status, 404);
    assert.equal((await f.register(receipt.id)).status, 404);
    assert.deepEqual(await (await f.call('/resources')).json(), []);
    assert.ok((f.db.prepare('SELECT deleted_at FROM military_resources WHERE id=?').get(record.id) as any).deleted_at);
    assert.equal(readdirSync(f.root).length, 1);
  } finally { await f.close(); }
});
test('original bytes and image/PDF preview use private verified files and escaped disposition', async () => {
  const f = await fixture(); try {
    const record = await f.resource('军事 "复习%.pdf');
    const downloaded = await f.call('/resources/' + record.id + '/file', 'reader');
    assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), PDF);
    assert.equal(downloaded.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(downloaded.headers.get('cache-control'), 'private, no-store');
    assert.equal(downloaded.headers.get('content-type'), 'application/pdf');
    assert.match(downloaded.headers.get('content-disposition')!, /^attachment; filename="download"; filename\*=UTF-8''/);
    assert.ok(!downloaded.headers.get('content-disposition')!.includes('"复习'));
    assert.deepEqual(Buffer.from(await (await f.call('/resources/' + record.id + '/preview')).arrayBuffer()), PDF);
    const image = await f.resource('photo.png', PNG);
    const preview = await f.call('/resources/' + image.id + '/preview'); assert.equal(preview.headers.get('content-type'), 'image/png'); assert.deepEqual(Buffer.from(await preview.arrayBuffer()), PNG);
    assert.equal(statSync(f.root).mode & 0o777, 0o700);
    assert.ok(readdirSync(f.root).every(p => (statSync(join(f.root, p)).mode & 0o777) === 0o600));
  } finally { await f.close(); }
});
test('strict metadata/query validation preserves literal wildcard search and capability flags', async () => {
  const f = await fixture(); try {
    const receipt = await (await f.upload()).json();
    for (const bad of [{ title: '' }, { title: 'x'.repeat(201) }, { note: 'x'.repeat(2001) }, { note: null }, { kind: 'bad' }, { year: '2026' }, { year: 2101 }, { year: 1899 }, { year: 2026.5 }, { unexpected: true }]) assert.equal((await f.register(receipt.id, { ...draft, ...bad } as any)).status, 400, JSON.stringify(bad));
    const record = await (await f.register(receipt.id)).json();
    for (const query of ['kind=bad', 'kind=课件&kind=真题', 'search=a&search=b', 'search=' + 'x'.repeat(201), 'limit=0', 'limit=101', 'evil=true']) assert.equal((await f.call('/resources?' + query)).status, 400, query);
    const found = await (await f.call('/resources?kind=' + encodeURIComponent('复习笔记') + '&search=' + encodeURIComponent('100%_'), 'reader')).json(); assert.equal(found[0].id, record.id); assert.equal(found[0].canManage, false); assert.equal(found[0].previewable, true);
    assert.deepEqual(await (await f.call('/resources?search=' + encodeURIComponent("' OR 1=1 --"))).json(), []);
    assert.deepEqual(await (await f.call('/resources?kind=' + encodeURIComponent('课件'))).json(), []);
    assert.equal((await f.call('/resources/' + record.id + '?expectedVersion=1&evil=1', 'owner', 'DELETE')).status, 400);
    assert.equal((await f.call('/resources/' + record.id, 'owner', 'PUT', { ...draft, expectedVersion: 0 })).status, 400);
    const huge = await f.call('/resources', 'owner', 'POST', { ...draft, note: 'x'.repeat(33000), uploadId: receipt.id }); assert.equal(huge.status, 413); assert.equal(typeof (await huge.json()).error, 'string');
    const malformed = await fetch(f.base + '/resources', { method: 'POST', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: '{' }); assert.equal(malformed.status, 400);
    assert.equal((await f.call('/resources/%ZZ/file')).status, 400);
  } finally { await f.close(); }
});
test('verified format whitelist rejects active content, traversal, misleading extensions and oversize', async () => {
  const f = await fixture(); try {
    const macro = new AdmZip(office()); macro.addFile('word/vbaProject.bin', Buffer.from('macro'));
    const activeZip = new AdmZip(); activeZip.addFile('evil.js', Buffer.from('alert(1)'));
    const misleadingZip = new AdmZip(); misleadingZip.addFile('slides.pdf', Buffer.from('<script>evil</script>'));
    const disguisedExecutable = new AdmZip(); disguisedExecutable.addFile('notes.txt', Buffer.from('MZ executable bytes'));
    const fake = new AdmZip(); fake.addFile('plain.txt', Buffer.from('hello'));
    const external = new AdmZip(office()); external.addFile('word/_rels/document.xml.rels', Buffer.from('<Relationship TargetMode="External" Target="http://evil"/>'));
    for (const [name, bytes] of [['fake.pdf', Buffer.from('<script/>')], ['evil.svg', Buffer.from('<svg/>')], ['video.mp4', Buffer.from('0000ftyp00000000')], ['../a.pdf', PDF], ['empty.pdf', Buffer.alloc(0)], ['macro.docx', macro.toBuffer()], ['fake.docx', fake.toBuffer()], ['external.docx', external.toBuffer()], ['evil.zip', activeZip.toBuffer()], ['misleading.zip', misleadingZip.toBuffer()], ['disguised.zip', disguisedExecutable.toBuffer()], ['active.pdf', Buffer.from('%PDF-1.4 /OpenAction /JavaScript (alert(1))')]] as [string, Buffer][]) assert.equal((await f.upload(name, bytes)).status, 400, name);
    assert.equal((await f.upload('huge.pdf', Buffer.alloc(50 * 1024 * 1024 + 1))).status, 413);
    assert.equal((f.db.prepare('SELECT count(*) AS n FROM military_uploads').get() as any).n, 0);
    assert.deepEqual(readdirSync(f.root), []);
    assert.equal((await f.upload('notes.zip', fake.toBuffer())).status, 201);
  } finally { await f.close(); }
});
test('parallel uploads enforce successful quota and separate request-specific originals', async () => {
  const f = await fixture(); try {
    const responses = await Promise.all(Array.from({ length: 6 }, (_, i) => f.upload(i + '.pdf')));
    assert.deepEqual(responses.map(r => r.status).sort(), [201, 201, 201, 201, 201, 429]);
    assert.equal(readdirSync(f.root).length, 5);
    for (const path of readdirSync(f.root)) assert.deepEqual((await import('node:fs')).readFileSync(join(f.root, path)), PDF);
    const receipt = await (await responses.find(r => r.status === 201)!).json(); const record = await (await f.register(receipt.id)).json();
    assert.deepEqual(Buffer.from(await (await f.call('/resources/' + record.id + '/file')).arrayBuffer()), PDF);
    assert.equal((await f.upload('other.pdf', PDF, 'reader')).status, 201);
    f.db.prepare("UPDATE military_uploads SET created_at='2000-01-01T00:00:00.000Z' WHERE uploaded_by='owner'").run();
    assert.equal((await f.upload('later.pdf')).status, 201);
  } finally { await f.close(); }
});
test('failed receipt persistence cleans only its request-specific file and preserves registered originals', async () => {
  const f = await fixture(); try {
    const record = await f.resource();
    f.db.exec("CREATE TRIGGER fail_receipt BEFORE INSERT ON military_uploads BEGIN SELECT RAISE(ABORT,'injected failure'); END;");
    assert.equal((await f.upload('failed.pdf', PDF, 'reader')).status, 500);
    assert.equal(readdirSync(f.root).length, 1);
    assert.deepEqual(Buffer.from(await (await f.call('/resources/' + record.id + '/file')).arrayBuffer()), PDF);
  } finally { await f.close(); }
});
test('symlink and tampered originals are inaccessible and public/symlink storage roots are rejected', async () => {
  const f = await fixture(); try {
    const record = await f.resource(); const path = join(f.root, readdirSync(f.root)[0]); const secret = join(f.directory, 'secret.pdf'); writeFileSync(secret, PDF); unlinkSync(path); symlinkSync(secret, path);
    assert.equal((await f.call('/resources/' + record.id + '/file')).status, 404); unlinkSync(path); writeFileSync(path, 'changed'); assert.equal((await f.call('/resources/' + record.id + '/file')).status, 404);
    assert.throws(() => routes!.createMilitaryResourcesRouter({ db: f.db, privateRoot: f.root, forbiddenRoots: [f.directory], authMiddleware: (_q: any, _s: any, n: any) => n() }), /private/);
    const alias = join(f.directory, 'alias'); symlinkSync(f.root, alias); assert.throws(() => routes!.createMilitaryResourcesRouter({ db: f.db, privateRoot: alias, authMiddleware: (_q: any, _s: any, n: any) => n() }), /symlink/);
  } finally { await f.close(); }
});
test('Office converter fallback is typed while original remains downloadable', async () => {
  const f = await fixture(); try {
    const record = await f.resource('study.docx', office()); const preview = await f.call('/resources/' + record.id + '/preview'); assert.equal(preview.status, 503); assert.equal((await preview.json()).code, 'preview-unavailable'); assert.deepEqual(Buffer.from(await (await f.call('/resources/' + record.id + '/file')).arrayBuffer()), office());
    const zip = new AdmZip(); zip.addFile('notes.txt', Buffer.from('hello')); const bundle = await f.resource('notes.zip', zip.toBuffer()); assert.equal(bundle.previewable, false); assert.equal((await f.call('/resources/' + bundle.id + '/preview')).status, 503);
  } finally { await f.close(); }
});
test('Office conversion concurrency is bounded and atomic cached PDF survives converter loss', async () => {
  let release!: () => void; let started!: () => void; const entered = new Promise<void>(r => { started = r; }); const gate = new Promise<void>(r => { release = r; }); let calls = 0;
  const f = await fixture(async () => { calls++; started(); await gate; return { ok: true, pdf: PDF }; }); try {
    const record = await f.resource('study.docx', office());
    const a = f.call('/resources/' + record.id + '/preview'); await entered;
    const b = f.call('/resources/' + record.id + '/preview');
    while (calls < 2) await new Promise(r => setTimeout(r, 5));
    const c = await f.call('/resources/' + record.id + '/preview', 'reader'); assert.equal(c.status, 429); release();
    assert.equal((await a).status, 200); assert.equal((await b).status, 200);
    const cached = await f.call('/resources/' + record.id + '/preview'); assert.deepEqual(Buffer.from(await cached.arrayBuffer()), PDF); assert.equal(calls, 2); assert.equal(readdirSync(f.root).filter(p => p.endsWith('.pdf-preview')).length, 1); assert.equal(readdirSync(f.root).some(p => p.endsWith('.tmp')), false);
  } finally { release(); await f.close(); }
});
test('deletion during conversion prevents delivering preview bytes', async () => {
  let release!: () => void; let entered!: () => void; const started = new Promise<void>(r => { entered = r; }); const gate = new Promise<void>(r => { release = r; });
  const f = await fixture(async () => { entered(); await gate; return { ok: true, pdf: PDF }; }); try {
    const record = await f.resource('study.docx', office()); const pending = f.call('/resources/' + record.id + '/preview'); await started; await f.call('/resources/' + record.id + '?expectedVersion=1', 'owner', 'DELETE'); release(); assert.equal((await pending).status, 404);
  } finally { release(); await f.close(); }
});
test('active converted PDF is unavailable and is never published in the preview cache', async () => {
  const f = await fixture(async () => ({ ok: true, pdf: Buffer.from('%PDF-1.4 /JavaScript (alert(1))') }));
  try { const record = await f.resource('study.docx', office()); const response = await f.call('/resources/' + record.id + '/preview'); assert.equal(response.status, 503); assert.equal((await response.json()).code, 'preview-unavailable'); assert.equal(readdirSync(f.root).some(p => p.endsWith('.pdf-preview')), false); }
  finally { await f.close(); }
});
function encodedFilterPdf(metadata: string, level = 6, startEol = '\n', endEol = startEol): Buffer {
  const compressed = deflateSync(Buffer.from(metadata), { level });
  return Buffer.concat([Buffer.from(`%PDF-1.4\n1 0 obj << /Filter /Fl#61teDecode /Length ${compressed.length} >>\nstream${startEol}`), compressed, Buffer.from(`${endEol}endstream\nendobj\n%%EOF`)]);
}
const pdfCrDelimiters = [['LF/CR', '\n', '\r'], ['CR/LF', '\r', '\n'], ['CR/CR', '\r', '\r']] as const;
test('PDF CR stream delimiters reject compressed document actions in uploads', async () => {
  const f = await fixture();
  try {
    for (const [label, start, end] of [['LF/LF', '\n', '\n'], ['CRLF/CRLF', '\r\n', '\r\n'], ...pdfCrDelimiters]) assert.equal((await f.upload('metadata.pdf', encodedFilterPdf('/OpenAction 2 0 R', 6, start, end))).status, 400, label);
    assert.equal(readdirSync(f.root).length, 0);
  } finally { await f.close(); }
});
test('PDF CR stream delimiters reject compressed document actions in converted previews', async () => {
  for (const [label, start, end] of pdfCrDelimiters) {
    const f = await fixture(async () => ({ ok: true, pdf: encodedFilterPdf('/OpenAction 2 0 R', 6, start, end) }));
    try { const resource = await f.resource('notes.docx', office()); const response = await f.call('/resources/' + resource.id + '/preview'); assert.equal(response.status, 503, label); assert.equal((await response.json()).code, 'preview-unavailable'); assert.equal(readdirSync(f.root).some(p => p.endsWith('.pdf-preview')), false); }
    finally { await f.close(); }
  }
});
test('PDF CR stream delimiters reject compressed document actions in cached previews', async () => {
  for (const [label, start, end] of pdfCrDelimiters) {
    let unavailable = false; const f = await fixture(async () => unavailable ? { ok: false } : { ok: true, pdf: PDF });
    try {
      const resource = await f.resource('notes.docx', office()); assert.equal((await f.call('/resources/' + resource.id + '/preview')).status, 200);
      const cache = readdirSync(f.root).find(p => p.endsWith('.pdf-preview'))!; writeFileSync(join(f.root, cache), encodedFilterPdf('/OpenAction 2 0 R', 6, start, end)); unavailable = true;
      const response = await f.call('/resources/' + resource.id + '/preview'); assert.equal(response.status, 503, label); assert.equal((await response.json()).code, 'preview-unavailable');
    } finally { await f.close(); }
  }
});
test('PDF CR stream delimiters preserve inert original and converted/cached preview bytes', async () => {
  for (const [label, start, end] of pdfCrDelimiters) {
    const source = encodedFilterPdf('benign opaque #41 metadata', 0, start, end); const f = await fixture(async () => ({ ok: true, pdf: source }));
    try {
      const response = await f.upload('inert.pdf', source); assert.equal(response.status, 201, label); const resource = await (await f.register((await response.json()).id)).json();
      assert.deepEqual(Buffer.from(await (await f.call('/resources/' + resource.id + '/file')).arrayBuffer()), source, label);
      const converted = await f.resource('inert.docx', office());
      for (let i = 0; i < 2; i++) { const preview = await f.call('/resources/' + converted.id + '/preview'); assert.equal(preview.status, 200, label); assert.deepEqual(Buffer.from(await preview.arrayBuffer()), source, label); }
    } finally { await f.close(); }
  }
});
test('encoded PDF filter names inspect compressed document actions during upload', async () => {
  const f = await fixture();
  try { const response = await f.upload('metadata.pdf', encodedFilterPdf('/OpenAction 2 0 R')); assert.equal(response.status, 400); assert.equal(readdirSync(f.root).length, 0); }
  finally { await f.close(); }
});
test('encoded PDF filter names inspect compressed document actions in converted previews', async () => {
  const f = await fixture(async () => ({ ok: true, pdf: encodedFilterPdf('/OpenAction 2 0 R') }));
  try { const resource = await f.resource('notes.docx', office()); const response = await f.call('/resources/' + resource.id + '/preview'); assert.equal(response.status, 503); assert.equal((await response.json()).code, 'preview-unavailable'); assert.equal(readdirSync(f.root).some(p => p.endsWith('.pdf-preview')), false); }
  finally { await f.close(); }
});
test('encoded PDF filter names reject compressed document actions in cached previews', async () => {
  let unavailable = false;
  const f = await fixture(async () => unavailable ? { ok: false } : { ok: true, pdf: PDF });
  try {
    const resource = await f.resource('notes.docx', office()); assert.equal((await f.call('/resources/' + resource.id + '/preview')).status, 200);
    const cache = readdirSync(f.root).find(p => p.endsWith('.pdf-preview'))!; writeFileSync(join(f.root, cache), encodedFilterPdf('/OpenAction 2 0 R')); unavailable = true;
    const response = await f.call('/resources/' + resource.id + '/preview'); assert.equal(response.status, 503); assert.equal((await response.json()).code, 'preview-unavailable');
  } finally { await f.close(); }
});
test('encoded PDF filter names leave compressed payload bytes untouched', async () => {
  // A stored zlib block retains this literal #xx byte sequence. Normalizing the
  // compressed stream would corrupt its checksum even though its metadata is inert.
  const source = encodedFilterPdf('benign opaque #41 metadata', 0);
  const f = await fixture(async () => ({ ok: true, pdf: source }));
  try {
    const uploaded = await f.upload('inert.pdf', source); assert.equal(uploaded.status, 201); const receipt = await uploaded.json(); const registered = await (await f.register(receipt.id)).json();
    assert.deepEqual(Buffer.from(await (await f.call('/resources/' + registered.id + '/file')).arrayBuffer()), source);
    const officeResource = await f.resource('inert.docx', office()); const preview = await f.call('/resources/' + officeResource.id + '/preview'); assert.equal(preview.status, 200); assert.deepEqual(Buffer.from(await preview.arrayBuffer()), source);
  } finally { await f.close(); }
});
test('PDF scanner reaches encoded compressed metadata after an unfiltered stream', async () => {
  const source = Buffer.concat([Buffer.from('%PDF-1.4\n1 0 obj << /Length 6 >>\nstream\nbenign\nendstream\nendobj\n'), encodedFilterPdf('/OpenAction 2 0 R')]);
  const f = await fixture();
  try { assert.equal((await f.upload('multiple-streams.pdf', source)).status, 400); assert.equal(readdirSync(f.root).length, 0); }
  finally { await f.close(); }
});
test('reasonable-size streamless PDF validation completes without repeated suffix traversal', async () => {
  // Half a MiB makes quadratic rescanning visible without nearing the upload cap.
  // A child deadline prevents the old synchronous scanner from hanging the suite;
  // 10 seconds allows wide scheduling/HTTP/SQLite variance for a linear scan.
  const { spawn } = await import('node:child_process');
  const output: string[] = [];
  const childEnv: NodeJS.ProcessEnv = { ...process.env, MILITARY_STREAMLESS_CHILD: '1' }; delete childEnv.NODE_TEST_CONTEXT;
  const child = spawn(process.execPath, ['--import', 'tsx', '--test', '--test-name-pattern=streamless PDF child fixture', import.meta.filename], { env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', bytes => output.push(String(bytes))); child.stderr.on('data', bytes => output.push(String(bytes)));
  const finished = new Promise<number | null>(resolve => child.once('close', resolve));
  const timer = setTimeout(() => child.kill('SIGKILL'), 10000);
  try { assert.equal(await finished, 0, output.join('')); assert.match(output.join(''), /STREAMLESS_VALIDATED_BYTES=524303/); } finally { clearTimeout(timer); child.kill(); }
});
test('streamless PDF child fixture', { skip: process.env.MILITARY_STREAMLESS_CHILD !== '1' }, async () => {
  const source = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(512 * 1024, 0x20), Buffer.from('\n%%EOF')]);
  const f = await fixture();
  try { const response = await f.upload('streamless.pdf', source); assert.equal(response.status, 201); const receipt = await response.json(); const resource = await (await f.register(receipt.id)).json(); assert.deepEqual(Buffer.from(await (await f.call('/resources/' + resource.id + '/file')).arrayBuffer()), source); process.stdout.write('STREAMLESS_VALIDATED_BYTES=' + source.length + '\n'); }
  finally { await f.close(); }
});

function extentPdf(lengthKind: 'direct' | 'indirect', endEol = '\n'): Buffer {
  // Stored Flate blocks retain both misleading delimiter sequences and #xx
  // literally. Neither PDF syntax nor name normalization may consume these bytes.
  const compressed = deflateSync(Buffer.from('benign\rendstream still inert\nendstream #41 metadata'), { level: 0 });
  return Buffer.concat([
    Buffer.from(`%PDF-1.4\n1 0 obj << /Filter /Fl#61teDecode /Length ${lengthKind === 'direct' ? compressed.length : '2 0 R'} >>\nstream\n`),
    compressed,
    Buffer.from(`${endEol}endstream\nendobj\n${lengthKind === 'indirect' ? '2 0 obj\n' + compressed.length + '\nendobj\n' : ''}%%EOF`),
  ]);
}
for (const lengthKind of ['direct', 'indirect'] as const) {
  test(`PDF binary stream extent preserves ${lengthKind} Length uploads and original previews`, async () => {
    for (const endEol of ['\n', '\r', '\r\n', '']) {
      const source = extentPdf(lengthKind, endEol), f = await fixture();
      try {
        const upload = await f.upload('inert.pdf', source); assert.equal(upload.status, 201);
        const record = await (await f.register((await upload.json()).id)).json();
        for (const endpoint of ['file', 'preview']) {
          const response = await f.call('/resources/' + record.id + '/' + endpoint);
          assert.equal(response.status, 200); assert.deepEqual(Buffer.from(await response.arrayBuffer()), source);
        }
      } finally { await f.close(); }
    }
  });
  test(`PDF binary stream extent preserves ${lengthKind} Length converted and cached preview bytes`, async () => {
    const source = extentPdf(lengthKind); let available = true;
    const f = await fixture(async () => available ? { ok: true, pdf: source } : { ok: false });
    try {
      const record = await f.resource('inert.docx', office());
      const converted = await f.call('/resources/' + record.id + '/preview');
      assert.equal(converted.status, 200); assert.deepEqual(Buffer.from(await converted.arrayBuffer()), source);
      available = false;
      const cached = await f.call('/resources/' + record.id + '/preview');
      assert.equal(cached.status, 200); assert.deepEqual(Buffer.from(await cached.arrayBuffer()), source);
    } finally { await f.close(); }
  });
  test(`PDF binary stream extent accepts preexisting ${lengthKind} Length preview caches without conversion`, async () => {
    const source = extentPdf(lengthKind), f = await fixture();
    try {
      const record = await f.resource('inert.docx', office());
      const upload = f.db.prepare('SELECT id FROM military_uploads').get() as { id: string };
      writeFileSync(join(f.root, upload.id + '.pdf-preview'), source);
      const response = await f.call('/resources/' + record.id + '/preview');
      assert.equal(response.status, 200); assert.deepEqual(Buffer.from(await response.arrayBuffer()), source);
    } finally { await f.close(); }
  });
  test(`PDF binary stream extent reaches actions after ${lengthKind} Length binary data`, async () => {
    const source = Buffer.concat([extentPdf(lengthKind), encodedFilterPdf('/OpenAction 2 0 R')]), f = await fixture();
    try { const response = await f.upload('metadata.pdf', source); assert.equal(response.status, 400); assert.match((await response.json()).error, /活动内容/); assert.equal(readdirSync(f.root).length, 0); }
    finally { await f.close(); }
  });
}
test('PDF binary stream extent rejects inconsistent Length/EOD and missing endpoint delimiters', async () => {
  const source = encodedFilterPdf('benign #41 metadata', 0), text = source.toString('latin1');
  const length = Number(/\/Length (\d+)/.exec(text)![1]);
  const f = await fixture();
  try {
    for (const value of [0, length - 1, length + 1, 9007199254740992]) {
      const malformed = Buffer.from(text.replace('/Length ' + length, '/Length ' + value), 'latin1');
      assert.equal((await f.upload('invalid.pdf', malformed)).status, 400, 'Length ' + value);
    }
    const end = source.lastIndexOf(Buffer.from('\nendstream'));
    const missing = Buffer.concat([source.subarray(0, end), Buffer.from('\nendobj\n%%EOF')]);
    assert.equal((await f.upload('missing-end.pdf', missing)).status, 400);
    assert.equal(readdirSync(f.root).length, 0);
  } finally { await f.close(); }
});

function binaryPdf(dictionary: string, payload: Buffer, following = ''): Buffer {
  return Buffer.concat([Buffer.from(`%PDF-1.7\n1 0 obj << ${dictionary} /Length ${payload.length} >>\nstream\n`), payload, Buffer.from(`\nendstream\nendobj\n${following}\n%%EOF`)]);
}
test('PDF JPEG payload action-like bytes and delimiter decoys preserve original and preview bytes', async () => {
  const payload = Buffer.from('\xff\xd8binary/JS\x00/AA\nendstream\n/Launch\xff\xd9', 'latin1');
  const source = binaryPdf('/Type /XObject /Subtype /Image /Filter /DCTDecode', payload), f = await fixture();
  try {
    const response = await f.upload('scan.pdf', source); assert.equal(response.status, 201);
    const record = await (await f.register((await response.json()).id)).json();
    for (const endpoint of ['file', 'preview']) { const download = await f.call('/resources/' + record.id + '/' + endpoint); assert.equal(download.status, 200); assert.deepEqual(Buffer.from(await download.arrayBuffer()), source); }
  } finally { await f.close(); }
});
test('PDF embedded font program action-like bytes preserve converted and cached preview bytes', async () => {
  const program = Buffer.from('\x00\x01font/AA\x00/JS\x00/Launch #41', 'latin1');
  const source = binaryPdf('/Filter /FlateDecode /Length1 ' + program.length, deflateSync(program, { level: 0 }), '2 0 obj << /Type /FontDescriptor /FontFile2 1 0 R >> endobj'); let available = true;
  const f = await fixture(async () => available ? { ok: true, pdf: source } : { ok: false });
  try {
    assert.equal((await f.upload('font.pdf', source)).status, 201);
    const record = await f.resource('font.docx', office());
    for (let i = 0; i < 2; i++) { const preview = await f.call('/resources/' + record.id + '/preview'); assert.equal(preview.status, 200); assert.deepEqual(Buffer.from(await preview.arrayBuffer()), source); available = false; }
  } finally { await f.close(); }
});
test('PDF literal strings hex strings and comments are data rather than executable names', async () => {
  const source = Buffer.from('%PDF-1.7\n% /JS /Launch stream\n1 0 obj << /Title (reading /AA and \\(nested\\) /JavaScript) /Subject <2f4a53> >> endobj\n%%EOF');
  const f = await fixture();
  try { const response = await f.upload('quoted.pdf', source); assert.equal(response.status, 201); const record = await (await f.register((await response.json()).id)).json(); assert.deepEqual(Buffer.from(await (await f.call('/resources/' + record.id + '/file')).arrayBuffer()), source); }
  finally { await f.close(); }
});
test('PDF stream dictionaries and compressed object streams still reject executable names around opaque data', async () => {
  const f = await fixture();
  try {
    const image = binaryPdf('/Subtype /Image /Filter /DCTDecode', Buffer.from('\xff\xd8\nendstream\n/JS\xff\xd9', 'latin1'));
    const activeObject = binaryPdf('/Type /ObjStm /N 1 /First 4 /Filter /FlateDecode', deflateSync(Buffer.from('2 0 << /S /Java#53cript /J#53 (alert(1)) >>')));
    const sources = [binaryPdf('/Subtype /Image /Filter /DCTDecode /AA << /O 2 0 R >>', Buffer.from('image')), Buffer.concat([image, Buffer.from('\n2 0 obj << /OpenAction 3 0 R >> endobj')]), Buffer.concat([image, activeObject])];
    for (const source of sources) { const response = await f.upload('active.pdf', source); assert.equal(response.status, 400); assert.match((await response.json()).error, /活动内容/); }
    assert.equal(readdirSync(f.root).length, 0);
  } finally { await f.close(); }
});
test('PDF referenced ICC color profiles remain binary data during original validation', async () => {
  const profile = Buffer.from('\x00\x00\x02\x78ICC acsp\x00/JS\x00(\xff', 'latin1');
  const source = binaryPdf('/N 3 /Alternate /DeviceRGB /Filter /FlateDecode', deflateSync(profile), '2 0 obj << /ColorSpace [/ICCBased 1 0 R] >> endobj');
  const f = await fixture();
  try { const upload = await f.upload('color-profile.pdf', source); assert.equal(upload.status, 201); const record = await (await f.register((await upload.json()).id)).json(); assert.deepEqual(Buffer.from(await (await f.call('/resources/' + record.id + '/file')).arrayBuffer()), source); }
  finally { await f.close(); }
});
test('PDF single-element Flate filter arrays accept inert object streams without changing originals', async () => {
  const source = binaryPdf('/Type /ObjStm /N 1 /First 4 /Filter [/FlateDecode]', deflateSync(Buffer.from('2 0 << /Type /Pages /Count 0 /Kids [] >>'))), f = await fixture();
  try {
    const upload = await f.upload('objects.pdf', source); assert.equal(upload.status, 201);
    const record = await (await f.register((await upload.json()).id)).json();
    for (const endpoint of ['file', 'preview']) { const response = await f.call('/resources/' + record.id + '/' + endpoint); assert.equal(response.status, 200); assert.deepEqual(Buffer.from(await response.arrayBuffer()), source); }
  } finally { await f.close(); }
});
test('PDF single-element Flate filter arrays decode ordinary page content in converted and cached previews', async () => {
  const source = binaryPdf('/Filter [/FlateDecode]', deflateSync(Buffer.from('BT /F1 12 Tf 72 720 Td (Military theory review) Tj ET'))); let available = true;
  const f = await fixture(async () => available ? { ok: true, pdf: source } : { ok: false });
  try {
    const record = await f.resource('notes.docx', office());
    for (let i = 0; i < 2; i++) { const response = await f.call('/resources/' + record.id + '/preview'); assert.equal(response.status, 200); assert.deepEqual(Buffer.from(await response.arrayBuffer()), source); available = false; }
  } finally { await f.close(); }
});
