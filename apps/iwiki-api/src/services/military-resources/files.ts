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
type PdfToken = { value: string; start: number; end: number };
const pdfSpace = /[\x00\t\n\f\r ]/;
const pdfDelimiter = /[\x00\t\n\f\r ()<>\[\]{}\/%]/;
const activePdfName = /^\/(?:JavaScript|JS|Launch|OpenAction|AA|EmbeddedFile|RichMedia|XFA)$/i;
function pdfToken(text: string, state: { cursor: number }): PdfToken | undefined {
  while (state.cursor < text.length) {
    const c = text[state.cursor];
    if (pdfSpace.test(c)) { state.cursor++; continue; }
    if (c === '%') {
      if (state.cursor === 0 && text.startsWith('%PDF-')) { while (state.cursor < text.length && !pdfSpace.test(text[state.cursor])) state.cursor++; }
      else while (state.cursor < text.length && !/[\r\n]/.test(text[state.cursor])) state.cursor++;
      continue;
    }
    const start = state.cursor++;
    if (c === '(') {
      let depth = 1;
      while (state.cursor < text.length && depth) {
        const next = text[state.cursor++];
        if (next === '\\') { if (state.cursor < text.length) state.cursor++; }
        else if (next === '(') depth++;
        else if (next === ')') depth--;
      }
      if (depth) fail(400, 'PDF 字符串无效');
      return { value: '()', start, end: state.cursor };
    }
    if (c === '<' && text[state.cursor] !== '<') {
      while (state.cursor < text.length && text[state.cursor] !== '>') state.cursor++;
      if (state.cursor === text.length) fail(400, 'PDF 字符串无效');
      state.cursor++;
      return { value: '<>', start, end: state.cursor };
    }
    if ((c === '<' || c === '>') && text[state.cursor] === c) state.cursor++;
    else if (c === '/' || !pdfDelimiter.test(c)) while (state.cursor < text.length && !pdfDelimiter.test(text[state.cursor])) state.cursor++;
    const raw = text.slice(start, state.cursor);
    return { value: c === '/' ? raw.replace(/#([a-f0-9]{2})/gi, (_m, code) => String.fromCharCode(parseInt(code, 16))) : raw, start, end: state.cursor };
  }
}
function passivePdf(bytes: Buffer): void {
  const text = bytes.toString('latin1'), state = { cursor: 0 };
  const binaryObjects = new Set<string>();
  const streams: { object: string; entries: Map<string, string[]>; payload: Buffer }[] = [];
  let previous: string[] = [], object = '', dictionary: string[] = [], dictionaryDepth = 0;
  let decodedTotal = 0;
  const inspect = (value: string) => {
    if (activePdfName.test(value)) fail(400, '不支持包含活动内容的 PDF');
    // Ciphertext is not inspectable. A reading copy must be decrypted before
    // upload; this validator never treats an encryption flag as permission to skip.
    if (value === '/Encrypt') fail(400, '不支持加密 PDF，请先解密后上传');
    previous.push(value); if (previous.length > 4) previous.shift();
    if (/^\/(?:FontFile[23]?|ICCBased)$/.test(previous[0] ?? '') && /^\d+$/.test(previous[1] ?? '') && /^\d+$/.test(previous[2] ?? '') && previous[3] === 'R') binaryObjects.add(previous[1] + ' ' + previous[2]);
  };
  const inspectPayload = (payload: Buffer) => {
    const source = payload.toString('latin1'), position = { cursor: 0 }; previous = [];
    for (let token = pdfToken(source, position); token; token = pdfToken(source, position)) inspect(token.value);
  };
  while (state.cursor < text.length) {
    const token = pdfToken(text, state); if (!token) break;
    inspect(token.value);
    if (token.value === 'obj' && /^\d+$/.test(previous[previous.length - 3] ?? '') && /^\d+$/.test(previous[previous.length - 2] ?? '')) object = previous[previous.length - 3] + ' ' + previous[previous.length - 2];
    if (token.value === '<<') { if (dictionaryDepth === 0) dictionary = []; dictionaryDepth++; }
    if (dictionaryDepth > 0) dictionary.push(token.value);
    if (token.value === '>>') dictionaryDepth--;
    if (token.value !== 'stream') continue;
    const payloadStart = text.startsWith('\r\n', state.cursor) ? state.cursor + 2 : text[state.cursor] === '\n' || text[state.cursor] === '\r' ? state.cursor + 1 : -1;
    if (payloadStart === -1 || dictionaryDepth !== 0 || dictionary[0] !== '<<' || dictionary.at(-1) !== '>>') fail(400, 'PDF 流结构无效');
    // Read only the stream dictionary's own entries. Nested DecodeParms names
    // cannot change its Type/Subtype/Filter or provide a false Length.
    const entries = new Map<string, string[]>(); let depth = 0;
    for (let i = 0; i < dictionary.length; i++) {
      const value = dictionary[i];
      if (value === '<<' || value === '[') depth++;
      else if (value === '>>' || value === ']') depth--;
      else if (depth === 1 && value.startsWith('/')) {
        if (entries.has(value)) fail(400, 'PDF 流字典重复条目');
        let end = i + 1, nested = 0;
        for (; end < dictionary.length; end++) {
          const next = dictionary[end];
          if (nested === 0 && (next === '>>' || next.startsWith('/')) && end > i + 1) break;
          if (next === '<<' || next === '[') nested++;
          else if (next === '>>' || next === ']') { if (!nested) break; nested--; }
        }
        entries.set(value, dictionary.slice(i + 1, end)); i = end - 1;
      }
    }
    const lengthValue = entries.get('/Length');
    const length = lengthValue?.length === 1 && /^[+-]?\d+$/.test(lengthValue[0]) ? Number(lengthValue[0]) : undefined;
    if (length !== undefined && (!Number.isSafeInteger(length) || length < 0 || length > bytes.length - payloadStart)) fail(400, 'PDF 压缩内容无效或过大');
    const filterValue = entries.get('/Filter') ?? [];
    // A single filter name and a one-element filter array have identical PDF semantics.
    const filters = filterValue[0] === '[' && filterValue.at(-1) === ']' ? filterValue.slice(1, -1) : filterValue;
    const flate = filters.length === 1 && filters[0] === '/FlateDecode';
    const type = entries.get('/Type')?.[0], subtype = entries.get('/Subtype')?.[0];
    const image = type !== '/ObjStm' && subtype === '/Image';
    let payload: Buffer, payloadEnd: number;
    if (flate) {
      let consumed: number;
      try {
        // Flate EOD resolves indirect lengths without repeated suffix inflation;
        // the original encoded Buffer is never normalized or rewritten.
        const result = inflateSync(bytes.subarray(payloadStart, length === undefined ? bytes.length : payloadStart + length), { maxOutputLength: 16 * 1024 * 1024, info: true }) as unknown as { buffer: Buffer; engine: { bytesWritten: number } };
        payload = result.buffer; consumed = result.engine.bytesWritten;
      } catch { fail(400, 'PDF 压缩内容无效或过大'); }
      if (!Number.isSafeInteger(consumed) || consumed <= 0 || (length !== undefined && consumed !== length)) fail(400, 'PDF 压缩内容无效或过大');
      decodedTotal += payload.length;
      if (decodedTotal > 200 * 1024 * 1024) fail(400, 'PDF 压缩内容无效或过大');
      payloadEnd = payloadStart + consumed;
    } else {
      if (type === '/ObjStm' && filters.length) fail(400, 'PDF 对象流过滤器不受支持');
      // Opaque bytes require an exact extent; searching for endstream inside
      // JPEG/font data can mistake a random byte sequence for PDF syntax.
      if (length === undefined && image) fail(400, 'PDF 二进制流长度无法验证');
      payloadEnd = length === undefined ? text.indexOf('endstream', payloadStart) : payloadStart + length;
      if (length === undefined) while (payloadEnd !== -1 && text[payloadEnd - 1] !== '\n' && text[payloadEnd - 1] !== '\r') payloadEnd = text.indexOf('endstream', payloadEnd + 9);
      if (payloadEnd === -1) fail(400, 'PDF 流结构无效');
      payload = bytes.subarray(payloadStart, payloadEnd);
    }
    const streamEnd = text.startsWith('\r\n', payloadEnd) ? payloadEnd + 2 : text[payloadEnd] === '\r' || text[payloadEnd] === '\n' ? payloadEnd + 1 : payloadEnd;
    if (!text.startsWith('endstream', streamEnd) || (text[streamEnd + 9] !== undefined && !pdfDelimiter.test(text[streamEnd + 9]))) fail(400, 'PDF 压缩内容无效或过大');
    if (!image && type !== '/XRef') streams.push({ object, entries, payload });
    state.cursor = streamEnd + 9; dictionary = []; previous = [];
  }
  // Object streams contain PDF dictionaries, even when someone adds a fake
  // font/image marker. Inspect them first to discover compressed font/color-profile refs.
  for (const stream of streams) if (stream.entries.get('/Type')?.[0] === '/ObjStm') inspectPayload(stream.payload);
  for (const stream of streams) {
    if (stream.entries.get('/Type')?.[0] === '/ObjStm' || binaryObjects.has(stream.object)) continue;
    inspectPayload(stream.payload);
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
        try {
          await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 });
          await rename(temporary, join(this.root, cache));
        } catch (e) {
          // 并发请求可能已先发布等价缓存；输掉 rename 竞争不应让可用的预览失败。
          const cached = await this.secureRead(cache).catch(() => undefined);
          if (!safePdfPreview(cached)) throw e;
          bytes = cached;
        } finally { await unlink(temporary).catch(() => {}); }
      }
      mime = 'application/pdf'; name = name.replace(/\.[^.]+$/, '.pdf');
    } else if (preview && mime !== 'application/pdf' && !mime.startsWith('image/')) previewUnavailable();
    this.service.resourceRow(actor, id);
    return { bytes, mime, name };
  }
}
