/**
 * 写回摄取（规范 v1 §7 / 总体计划 M4）—— zip 目录树 → DB 走正典写路径。
 *
 * 安全闸（业界对照 OWASP File Upload Cheat Sheet / ZipSlip）：
 * - 条目数 ≤ 200、单文件解压 ≤ 50MB、总解压 ≤ 200MB、单条目压缩比 ≤ 100:1；
 * - 条目名拒绝绝对路径 / `..` / 盘符 / 反斜杠，解析后必须落在根内（ZipSlip）；
 * - 扩展名白名单：.md + 规范 §5 附件白名单；嵌套 zip 不展开。
 *
 * 写路径（四道闸全过）：新建走 createPage（权限/配额/published/广播内聚）；
 * 更新走 savePageWithMerge（三路合并 + 版本链 + 409 冲突语义冒泡为报告项）。
 * 权限字段不可由摄取端对既有页提权（ADR-5）：更新路径完全忽略 fm.visibility。
 */
import AdmZip from 'adm-zip';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { nanoid } from 'nanoid';
import { db } from '../../db/init.js';
import { createPage } from '../page-create.js';
import { savePageWithMerge } from '../collab/collab-service.js';
import { getLatestRevNo, getLatestPageText } from '../collab/revision-loader.js';
import { getUploadDir } from '../upload-store.js';
import type { PageType } from '../page-types.js';
import { parseFmDocument, type ParsedFmDoc } from './fm-parse.js';

const MAX_ENTRIES = 200;
const MAX_TOTAL_UNCOMPRESSED = 200 * 1024 * 1024;
const MAX_FILE_UNCOMPRESSED = 50 * 1024 * 1024;
const MAX_RATIO = 100;
const MAX_MD_COUNT = 200;

const MD_EXT = '.md';
const ASSET_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.pdf', '.mp4', '.mp3', '.zip']);

export type IngestConflict = { file: string; pageId: string; title: string; reason: string };
export type IngestError = { file: string; error: string };

export type IngestReport = {
  created: string[];
  updated: string[];
  unchanged: string[];
  conflicts: IngestConflict[];
  errors: IngestError[];
  assetsStored: number;
  assetsMissing: string[];
};

type ZipEntryLike = { entryName: string; isDirectory: boolean; getData(): Buffer; header: { size: number; compressedSize?: number } };

/** ZipSlip 校验：规范化后必须仍在根内，且无绝对路径/盘符/上跳（导出供单测） */
export function safeEntryName(name: string): string | null {
  const normalized = name.replace(/\\/g, '/').replace(/^\/+/, '');
  if (/^[a-zA-Z]:/.test(normalized)) return null;
  if (!normalized || normalized.includes('..') || normalized.includes('\0')) return null;
  const parts = normalized.split('/').filter(Boolean);
  if (!parts.length) return null;
  return parts.join('/');
}

export type IngestResult = { ok: true; report: IngestReport } | { ok: false; error: string; status: number };

/** 摄取 zip：解析 → assets 落上传目录 → 逐篇对齐写入 */
export async function ingestZip(zipBuffer: Buffer, spaceId: string, userId: string, userRole?: string): Promise<IngestResult> {
  let entries: ZipEntryLike[];
  try {
    entries = new AdmZip(zipBuffer).getEntries() as unknown as ZipEntryLike[];
  } catch {
    return { ok: false, error: 'zip 包无法解析', status: 400 };
  }
  if (entries.length > MAX_ENTRIES) {
    return { ok: false, error: `条目数超限（${entries.length} > ${MAX_ENTRIES}）`, status: 413 };
  }

  const report: IngestReport = { created: [], updated: [], unchanged: [], conflicts: [], errors: [], assetsStored: 0, assetsMissing: [] };

  // 第一遍：安全闸 + 分类（md 待解析 / assets 落盘）
  const mdFiles: { file: string; name: string; text: string }[] = [];
  const assetFiles: { entry: ZipEntryLike; name: string }[] = [];
  let totalUncompressed = 0;
  for (const entry of entries) {
    if (entry.isDirectory) continue;
    const safe = safeEntryName(entry.entryName);
    if (!safe) {
      report.errors.push({ file: entry.entryName, error: '条目路径非法（绝对路径/上跳/空名）' });
      continue;
    }
    const lower = safe.toLowerCase();
    if (lower.endsWith('.md') || lower.endsWith('.markdown')) {
      const data = readCapped(entry, safe, report);
      if (!data) continue;
      totalUncompressed += data.length;
      if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED) {
        return { ok: false, error: '总解压体积超限（200MB）', status: 413 };
      }
      const parts = safe.split('/');
      const fileName = parts[parts.length - 1]!;
      mdFiles.push({ file: safe, name: fileName.replace(/\.(md|markdown)$/i, ''), text: data.toString('utf8') });
    } else {
      const ext = lower.slice(lower.lastIndexOf('.'));
      if (!ASSET_EXT.has(ext)) {
        report.errors.push({ file: safe, error: `附件类型不在白名单（${ext}）` });
        continue;
      }
      const data = readCapped(entry, safe, report);
      if (!data) continue;
      totalUncompressed += data.length;
      if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED) {
        return { ok: false, error: '总解压体积超限（200MB）', status: 413 };
      }
      const parts = safe.split('/');
      assetFiles.push({ entry, name: parts[parts.length - 1]! });
    }
  }
  if (mdFiles.length > MAX_MD_COUNT) {
    return { ok: false, error: `文档数超限（${mdFiles.length} > ${MAX_MD_COUNT}）`, status: 413 };
  }
  if (!mdFiles.length) {
    return { ok: false, error: 'zip 内没有 .md 文档', status: 400 };
  }

  // assets 落上传目录（名称冲突时 nanoid 前缀去重；正文引用按「原始名 → 存储名」重写）
  const assetNameMap = new Map<string, string>();
  for (const { name } of assetFiles) {
    let stored = name;
    if (assetNameMap.has(name) || nameExistsInUploadDir(name)) stored = `${nanoid(6)}-${name}`;
    assetNameMap.set(name, stored);
  }
  for (const { entry, name } of assetFiles) {
    const stored = assetNameMap.get(name)!;
    try {
      writeFileSync(join(getUploadDir(), stored), entry.getData());
      report.assetsStored += 1;
    } catch {
      report.errors.push({ file: entry.entryName, error: '附件落盘失败' });
      assetNameMap.delete(name);
    }
  }

  // 第二遍：逐篇解析 → 对齐写入（更新走写队列，串行 await）
  for (const md of mdFiles) {
    const parsed = parseFmDocument(md.file, md.text, md.name);
    if ('error' in parsed) {
      report.errors.push({ file: md.file, error: parsed.error });
      continue;
    }
    const doc: ParsedFmDoc = parsed;

    // assets 引用重写为平台上传地址；引用了不存在的附件 → 保留相对路径并报告
    const content = rewriteAssetRefs(doc.content, assetNameMap, report, md.file);

    // 路径目录层级 v1 不做父子映射（平铺导入）；iwiki-id 对齐已有页
    const existing = doc.iwikiId ? loadExistingPage(doc.iwikiId, spaceId) : null;
    if (existing) {
      await ingestUpdate(existing, doc, content, md.file, userId, userRole, report);
    } else {
      ingestCreate(doc, content, md.file, spaceId, userId, userRole, report);
    }
  }
  return { ok: true, report };
}

/** 读条目并施加单文件体积与压缩比闸 */
function readCapped(entry: ZipEntryLike, file: string, report: IngestReport): Buffer | null {
  const declared = entry.header.size;
  if (declared > MAX_FILE_UNCOMPRESSED) {
    report.errors.push({ file, error: `单文件解压体积超限（>50MB）` });
    return null;
  }
  let data: Buffer;
  try {
    data = entry.getData();
  } catch {
    report.errors.push({ file, error: '条目读取失败' });
    return null;
  }
  if (data.length > MAX_FILE_UNCOMPRESSED) {
    report.errors.push({ file, error: '单文件实际解压体积超限（>50MB）' });
    return null;
  }
  const compressed = entry.header.compressedSize ?? 0;
  if (compressed > 1024 && data.length / compressed > MAX_RATIO) {
    report.errors.push({ file, error: '压缩比异常（>100:1，疑似 zip bomb）' });
    return null;
  }
  return data;
}

function nameExistsInUploadDir(name: string): boolean {
  try {
    return existsSync(join(getUploadDir(), name));
  } catch {
    return false;
  }
}

/** assets/ 引用 → 平台上传地址（文件名带在 assets/ 后） */
function rewriteAssetRefs(
  content: string,
  assetNameMap: Map<string, string>,
  report: IngestReport,
  file: string
): string {
  return content.replace(/\(assets\/([^)\s]+)\)/g, (m, raw: string) => {
    let name: string;
    try {
      name = decodeURIComponent(raw);
    } catch {
      name = raw;
    }
    const stored = assetNameMap.get(name);
    if (!stored) {
      report.assetsMissing.push(`${file}: ${name}`);
      return m; // 附件缺失：保留相对路径（Obsidian 端仍可打开本地文件）
    }
    return `(/api/uploads/files/${encodeURIComponent(stored)})`;
  });
}

function loadExistingPage(pageId: string, spaceId: string): { id: string; title: string } | null {
  const row = db
    .prepare('SELECT id, title FROM pages WHERE id = ? AND space_id = ? AND deleted_at IS NULL')
    .get(pageId, spaceId) as { id: string; title: string } | undefined;
  return row ?? null;
}

/** 新建：visibility 仅此处参考（且值域校验），四道闸由 createPage 内聚 */
function ingestCreate(
  doc: ParsedFmDoc,
  content: string,
  file: string,
  spaceId: string,
  userId: string,
  userRole: string | undefined,
  report: IngestReport
) {
  try {
    const visibility = ['public', 'private', 'restricted', 'team'].includes(doc.visibility ?? '')
      ? (doc.visibility as 'public' | 'private' | 'restricted' | 'team')
      : 'public';
    const page = createPage({
      actorUserId: userId,
      actorUserRole: userRole,
      spaceId,
      title: doc.title,
      content,
      editorMode: 'markdown',
      collabMode: 'normal',
      pageType: doc.type,
      pageConfig: doc.pageConfig ?? undefined,
      visibility,
      published: true,
    });
    storeFmExtra(page.id, doc.fmExtra);
    report.created.push(`${file} → ${doc.title}`);
  } catch (e) {
    report.errors.push({ file, error: e instanceof Error ? e.message : String(e) });
  }
}

/** 更新：走三路合并（版本链可回滚）；409 冒泡为冲突报告项；内容一致 → no-op */
async function ingestUpdate(
  existing: { id: string; title: string },
  doc: ParsedFmDoc,
  content: string,
  file: string,
  userId: string,
  userRole: string | undefined,
  report: IngestReport
) {
  try {
    // 建页后版本链可能惰性未建（首次编辑才 ensure）：先补初始版本，取当前正文
    const { ensureInitialRevision } = await import('../collab/revision-writer.js');
    ensureInitialRevision(existing.id, userId);
    const row = db.prepare('SELECT content FROM pages WHERE id = ?').get(existing.id) as { content: string };
    const latestText = getLatestPageText(existing.id) ?? row.content;
    if (latestText.trim() === content.trim()) {
      report.unchanged.push(`${file}（内容一致）`);
      storeFmExtra(existing.id, doc.fmExtra);
      return;
    }
    const latestRev = getLatestRevNo(existing.id);
    // 基线取 FM 的 iwiki-rev（同步语义：上次确认同步的版本）；非法/未知退化为最新版
    const base = doc.iwikiRev > 0 && doc.iwikiRev <= latestRev ? doc.iwikiRev : latestRev;
    const result = await savePageWithMerge({
      pageId: existing.id,
      userId,
      userRole,
      baseRevNo: base,
      draftContent: content,
      ...(doc.pageConfig ? { pageConfig: doc.pageConfig, pageType: doc.type as PageType } : {}),
    });
    if (result.code === 409) {
      report.conflicts.push({
        file,
        pageId: existing.id,
        title: existing.title,
        reason: '基线落后且存在并发改动，需在网页端处理冲突（或以最新版为基线重新导出）',
      });
      return;
    }
    storeFmExtra(existing.id, doc.fmExtra);
    report.updated.push(`${file} → ${existing.title}（rev ${result.newRevNo}）`);
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status === 403) {
      report.errors.push({ file, error: '无权编辑该文档（对齐到已有页但无编辑权）' });
      return;
    }
    report.errors.push({ file, error: e instanceof Error ? e.message : String(e) });
  }
}

/** 未知 FM 字段透传存储（规范原则 7；导出时写回） */
function storeFmExtra(pageId: string, fmExtra: Record<string, string> | null) {
  if (!fmExtra) return;
  try {
    db.prepare('UPDATE pages SET fm_extra = ? WHERE id = ?').run(JSON.stringify(fmExtra), pageId);
  } catch {
    /* 透传失败不阻塞摄取（列缺失等极端情况） */
  }
}
