import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, constants, existsSync, lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { open, rename, unlink, writeFile } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import AdmZip from 'adm-zip';
import { fileSignature, verifiedFileMime } from '../private-file-validation.js';
import { convertOfficeToPdf, isPptConvertAvailable } from '../ppt-convert.js';
import { fail, MilitaryError, previewUnavailable, type MilitaryUpload } from './contracts.js';
import { MilitaryService, type UploadRow } from './service.js';
export const MAX_UPLOAD = 50 * 1024 * 1024;
export type OfficeConverter = typeof convertOfficeToPdf;
const supported = new Set(['.pdf', '.doc', '.docx', '.ppt', '.pptx', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.zip']);
const activeExtension = /\.(?:exe|dll|com|scr|msi|bat|cmd|ps1|sh|js|mjs|vbs|html?|svg|jar|hta|lnk|docm|pptm|xlsm)$/i;
function passivePdf(bytes: Buffer): void {
  const normalizeNames = (text: string) => text.replace(/#([a-f0-9]{2})/gi, (_m, code) => String.fromCharCode(parseInt(code, 16)));
  const unsafe = (text: string) => /\/(?:JavaScript|JS|Launch|OpenAction|AA|EmbeddedFile|RichMedia|XFA)\b/i.test(normalizeNames(text));
  const text = bytes.toString('latin1');
  if (unsafe(text)) fail(400, '不支持包含活动内容的 PDF');
  // Header slices and non-Flate delimiter searches advance monotonically.
  // Flate payloads are binary: an embedded EOL + "endstream" is not a boundary.
  let cursor = 0, headerStart = 0;
  while (cursor < text.length) {
    const streamStart = text.indexOf('stream', cursor);
    if (streamStart === -1) break;
    cursor = streamStart + 6;
    if (streamStart > 0 && /\w/.test(text[streamStart - 1])) continue;
    const payloadStart = text.startsWith('\r\n', cursor) ? cursor + 2 : text[cursor] === '\n' || text[cursor] === '\r' ? cursor + 1 : -1;
    if (payloadStart === -1) continue;
    const header = normalizeNames(text.slice(headerStart, streamStart));
    let streamEnd: number;
    if (/\/FlateDecode\b/.test(header)) {
      // Only use an unambiguous direct integer. An indirect N G R reference,
      // nested/duplicate Length entries, or other unsupported header syntax
      // uses Flate's own EOD instead; this scanner is not an xref resolver.
      const lengthName = /\/Length\b/g;
      const entry = lengthName.exec(header);
      const direct = entry && !lengthName.exec(header)
        ? /^[ \t\r\n]*([+-]?\d+)[ \t\r\n]*(?=\/|>>)/.exec(header.slice(entry.index + entry[0].length))
        : null;
      const length = direct ? Number(direct[1]) : undefined;
      if (length !== undefined && (!Number.isSafeInteger(length) || length < 0 || length > bytes.length - payloadStart)) fail(400, 'PDF 压缩内容无效或过大');
      let decoded: Buffer, consumed: number;
      try {
        // Node's info result includes actual input consumption. For unresolved
        // lengths zlib stops at EOD, so no marker retries or suffix re-inflation
        // are needed. Keep original Buffer bytes, including literal #xx.
        const result = inflateSync(bytes.subarray(payloadStart, length === undefined ? bytes.length : payloadStart + length), { maxOutputLength: 16 * 1024 * 1024, info: true }) as unknown as { buffer: Buffer; engine: { bytesWritten: number } };
        decoded = result.buffer; consumed = result.engine.bytesWritten;
      } catch { fail(400, 'PDF 压缩内容无效或过大'); }
      if (!Number.isSafeInteger(consumed) || consumed <= 0 || (length !== undefined && consumed !== length)) fail(400, 'PDF 压缩内容无效或过大');
      // ISO 32000-1 7.3.8.2: Length counts encoded bytes; an optional EOL
      // before endstream is outside that extent. Verify only this exact endpoint.
      const payloadEnd = payloadStart + consumed;
      streamEnd = text.startsWith('\r\n', payloadEnd) ? payloadEnd + 2 : text[payloadEnd] === '\r' || text[payloadEnd] === '\n' ? payloadEnd + 1 : payloadEnd;
      if (!text.startsWith('endstream', streamEnd) || !/[\s/<>\[\](){}%]|^$/.test(text[streamEnd + 9] ?? '')) fail(400, 'PDF 压缩内容无效或过大');
      if (unsafe(decoded.toString('latin1'))) fail(400, '不支持包含活动内容的 PDF');
    } else {
      streamEnd = text.indexOf('endstream', payloadStart);
      while (streamEnd !== -1 && text[streamEnd - 1] !== '\n' && text[streamEnd - 1] !== '\r') streamEnd = text.indexOf('endstream', streamEnd + 9);
      if (streamEnd === -1) break;
    }
    cursor = streamEnd + 9;
    headerStart = cursor;
  }
}
function passiveArchive(bytes: Buffer, budget = { size: 0 }, depth = 0): void {
  if (depth > 2) fail(400, '压缩包嵌套过深');
  try {
    const entries = new AdmZip(bytes).getEntries();
    if (entries.length > 5000) fail(400, '压缩包条目过多');
    for (const entry of entries) {
      budget.size += entry.header.size;
      if (budget.size > 200 * 1024 * 1024 || entry.entryName.includes('..') || /[\\\u0000-\u001f]/.test(entry.entryName) || /^(?:\/|[A-Za-z]:)/.test(entry.entryName) || ((entry.attr >>> 16) & 0xf000) === 0xa000 || (entry.header.flags & 1)) fail(400, '压缩包结构无效或过大');
      if (activeExtension.test(entry.entryName) || /(?:vbaProject\.bin|(?:^|\/)(?:activeX|embeddings)\/)/i.test(entry.entryName)) fail(400, '不支持包含活动内容的文件');
      if (entry.isDirectory) continue;
      const payload = entry.getData();
      if (fileSignature(payload, 'MZ') || fileSignature(payload, Buffer.from([0x7f, 0x45, 0x4c, 0x46])) || /^\s*<(?:!doctype\s+html|html|svg|script)\b/i.test(payload.subarray(0, 1024).toString('utf8'))) fail(400, '压缩包包含伪装的活动内容');
      const ext = extname(entry.entryName).toLowerCase();
      if (supported.has(ext)) { verifiedFileMime(entry.entryName, payload, fail); passiveDocument(ext, payload); }
      if (/\.(?:xml|rels)$/i.test(entry.entryName)) {
        if (entry.header.size > 16 * 1024 * 1024) fail(400, 'Office 元数据过大');
        if (/TargetMode\s*=\s*["']External["']|macroEnabled|<script\b|<!ENTITY/i.test(payload.toString('utf8'))) fail(400, '不支持包含外部链接或活动内容的 Office 文件');
      }
      if (/\.(?:zip|docx|pptx)$/i.test(entry.entryName)) passiveArchive(payload, budget, depth + 1);
    }
  } catch (e) { if (e instanceof MilitaryError) throw e; fail(400, '压缩包损坏'); }
}
function passiveDocument(ext: string, bytes: Buffer): void {
  if (ext === '.pdf') passivePdf(bytes);
  if (ext === '.doc' || ext === '.ppt') {
    if (bytes.includes(Buffer.from('VBA', 'utf16le')) || bytes.includes(Buffer.from('_VBA_PROJECT', 'utf16le')) || bytes.includes(Buffer.from('ObjectPool', 'utf16le'))) fail(400, '不支持包含宏或嵌入对象的 Office 文件');
  }
}
function safePdfPreview(bytes: Buffer | undefined): bytes is Buffer {
  if (!bytes || !fileSignature(bytes, '%PDF-')) return false;
  try { passivePdf(bytes); return true; } catch (e) { if (e instanceof MilitaryError) return false; throw e; }
}
function verifiedMilitaryMime(name: string, bytes: Buffer): string {
  const ext = extname(name).toLowerCase(); if (!supported.has(ext)) fail(400, '仅支持 PDF、Word、PPT、栅格图片和 ZIP');
  const mime = verifiedFileMime(name, bytes, fail);
  passiveDocument(ext, bytes);
  if (['.zip', '.docx', '.pptx'].includes(ext)) passiveArchive(bytes);
  return mime;
}
export class MilitaryFiles {
  readonly root: string;
  private activeConversions = 0;
  constructor(private service: MilitaryService, root: string, forbiddenRoots: string[] = [], private convertOffice?: OfficeConverter) {
    if (!isAbsolute(root)) throw new Error('Military storage root must be absolute');
    mkdirSync(root, { recursive: true, mode: 0o700 });
    if (lstatSync(root).isSymbolicLink() || realpathSync(root) !== resolve(root)) throw new Error('Military storage root cannot contain a symlink');
    this.root = realpathSync(root);
    for (const forbidden of forbiddenRoots) {
      const path = existsSync(forbidden) ? realpathSync(forbidden) : resolve(forbidden);
      const rel = relative(path, this.root);
      if (!rel || (!rel.startsWith('..') && !isAbsolute(rel))) throw new Error('Military storage root must be private');
    }
    chmodSync(this.root, 0o700);
  }
  private quota(actor: string): void {
    const count = this.service.db.prepare('SELECT count(*) AS n FROM military_uploads WHERE uploaded_by=? AND created_at>=?').get(actor, new Date(Date.now() - 60000).toISOString()) as { n: number };
    if (count.n >= 5) fail(429, '每分钟最多成功上传五个文件');
  }
  async upload(actor: string, name: string, body: unknown): Promise<MilitaryUpload> {
    this.service.requireActor(actor);
    if (!name || name.length > 250 || /[\\/\u0000-\u001f\u007f]/.test(name) || name === '.' || name === '..') fail(400, '文件名无效');
    if (!Buffer.isBuffer(body) || body.length === 0) fail(400, '文件不能为空');
    if (body.length > MAX_UPLOAD) fail(413, '文件超过 50 MiB');
    this.quota(actor);
    const mime = verifiedMilitaryMime(name, body), id = randomUUID(), sha256 = createHash('sha256').update(body).digest('hex');
    const path = join(this.root, id);
    let created = false, persisted = false;
    try {
      // UUID paths belong exclusively to this request. Cleanup never removes a
      // different upload's registered original, even when its bytes are identical.
      const file = await open(path, 'wx', 0o600); created = true;
      try { await file.writeFile(body); await file.sync(); } finally { await file.close(); }
      this.service.db.transaction(() => {
        this.service.requireActor(actor); this.quota(actor);
        this.service.db.prepare('INSERT INTO military_uploads(id,original_name,mime,size_bytes,sha256,uploaded_by,created_at) VALUES (?,?,?,?,?,?,?)').run(id, name, mime, body.length, sha256, actor, new Date().toISOString());
      }).immediate();
      persisted = true;
      return { id, originalName: name, mime, sizeBytes: body.length };
    } finally { if (created && !persisted) await unlink(path).catch(() => {}); }
  }
  private async secureRead(name: string): Promise<Buffer> {
    if (!/^[a-f0-9-]{36}(?:\.pdf-preview)?$/.test(name)) fail(404, '文件不存在');
    let file;
    try { file = await open(join(this.root, name), constants.O_RDONLY | constants.O_NOFOLLOW); if (!(await file.stat()).isFile()) fail(404, '文件不存在'); return await file.readFile(); }
    catch (e) { if (['ENOENT', 'ELOOP'].includes((e as NodeJS.ErrnoException).code ?? '')) fail(404, '文件不存在'); throw e; }
    finally { await file?.close(); }
  }
  private async original(row: UploadRow): Promise<Buffer> {
    const bytes = await this.secureRead(row.id);
    if (bytes.length !== row.size_bytes || createHash('sha256').update(bytes).digest('hex') !== row.sha256) fail(404, '原始文件校验失败');
    return bytes;
  }
  async response(actor: string, id: string, preview: boolean): Promise<{ bytes: Buffer; mime: string; name: string }> {
    const row = this.service.resourceRow(actor, id);
    let bytes = await this.original(row), mime = row.mime, name = row.original_name;
    if (preview && /\.(docx?|pptx?)$/i.test(name)) {
      const cache = row.id + '.pdf-preview'; let cached: Buffer | undefined;
      try { cached = await this.secureRead(cache); } catch (e) { if (!(e instanceof MilitaryError && e.status === 404)) throw e; }
      if (safePdfPreview(cached)) bytes = cached;
      else {
        const converter = this.convertOffice ?? (isPptConvertAvailable() ? convertOfficeToPdf : undefined);
        if (!converter) previewUnavailable();
        if (this.activeConversions >= 2) fail(429, '预览转换繁忙，请稍后重试');
        this.activeConversions++;
        let result;
        try { result = await converter(bytes, name); } catch { previewUnavailable(); } finally { this.activeConversions--; }
        if (!result.ok || !safePdfPreview(result.pdf)) previewUnavailable();
        bytes = result.pdf;
        const temporary = join(this.root, `${row.id}.${randomUUID()}.tmp`);
        try { await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 }); await rename(temporary, join(this.root, cache)); } finally { await unlink(temporary).catch(() => {}); }
      }
      mime = 'application/pdf'; name = name.replace(/\.[^.]+$/, '.pdf');
    } else if (preview && mime !== 'application/pdf' && !mime.startsWith('image/')) previewUnavailable();
    this.service.resourceRow(actor, id);
    return { bytes, mime, name };
  }
}
