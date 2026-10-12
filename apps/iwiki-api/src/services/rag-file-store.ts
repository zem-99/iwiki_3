/**
 * 多内容知识库 · 文件实体层（2026-10-12 设计方案 D2/D3）。
 *
 * rag_files（sha256 内容寻址）+ file_page_texts（OCR 逐页产物）的存取与生命周期：
 * - 同一 sha 全局复用：两门课传同一份课件 / 万能文档再引用，OCR 与 chunk 只做一次
 * - OCR 状态机 pending → running → done | failed（attempts 计数，失败可重试）
 * - file chunks 的宿主页（host page）：课程文件 = 资源登记页（course_resources.page_id），
 *   上传附件 = asset 文件页（rag_files.source_page）。chunk 挂宿主页 page_id，
 *   因此权限自动沿用 pages 全套 ACL，不需要任何新权限代码。
 */
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { db } from '../db/init.js';
import { nanoid } from 'nanoid';

export type RagFileRow = {
  file_sha: string;
  mime: string;
  ext: string;
  origin: 'course' | 'upload';
  store_key: string;
  source_page: string | null;
  display_name: string;
  size_bytes: number;
  page_count: number | null;
  ocr_state: 'pending' | 'running' | 'done' | 'failed';
  ocr_error: string | null;
  ocr_task: string | null;
  attempts: number;
  updated_at: string;
  created_at: string;
};

export type FilePageTextRow = {
  file_sha: string;
  page_no: number;
  page_count: number;
  text_md: string;
  text_hash: string;
  ocr_meta: string;
  updated_at: string;
};

const now = () => new Date().toISOString();

export function upsertRagFile(input: {
  fileSha: string;
  mime: string;
  ext: string;
  origin: 'course' | 'upload';
  storeKey: string;
  sourcePage?: string | null;
  displayName: string;
  sizeBytes: number;
}): RagFileRow {
  const existing = db.prepare('SELECT * FROM rag_files WHERE file_sha = ?').get(input.fileSha) as
    | RagFileRow
    | undefined;
  const ts = now();
  if (existing) {
    // 复用已有实体：更新展示信息/宿主页引用，绝不重置 OCR 状态（同文件不重跑）
    db.prepare(
      `UPDATE rag_files SET display_name = ?, size_bytes = ?, store_key = ?, source_page = COALESCE(?, source_page), updated_at = ?
       WHERE file_sha = ?`
    ).run(input.displayName, input.sizeBytes, input.storeKey, input.sourcePage ?? null, ts, input.fileSha);
  } else {
    db.prepare(
      `INSERT INTO rag_files (file_sha, mime, ext, origin, store_key, source_page, display_name, size_bytes, ocr_state, updated_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
    ).run(
      input.fileSha,
      input.mime,
      input.ext,
      input.origin,
      input.storeKey,
      input.sourcePage ?? null,
      input.displayName,
      input.sizeBytes,
      ts,
      ts
    );
  }
  return db.prepare('SELECT * FROM rag_files WHERE file_sha = ?').get(input.fileSha) as RagFileRow;
}

export function getRagFile(fileSha: string): RagFileRow | undefined {
  return db.prepare('SELECT * FROM rag_files WHERE file_sha = ?').get(fileSha) as
    | RagFileRow
    | undefined;
}

export function setOcrState(
  fileSha: string,
  state: RagFileRow['ocr_state'],
  extra: { ocrTask?: string | null; ocrError?: string | null; pageCount?: number | null } = {}
) {
  db.prepare(
    `UPDATE rag_files SET ocr_state = ?, ocr_task = COALESCE(?, ocr_task), ocr_error = ?,
       page_count = COALESCE(?, page_count), attempts = attempts + ?, updated_at = ?
     WHERE file_sha = ?`
  ).run(state, extra.ocrTask ?? null, extra.ocrError ?? null, extra.pageCount ?? null,
    state === 'running' ? 1 : 0, now(), fileSha);
}

export function resetForRetry(fileSha: string) {
  db.prepare(
    `UPDATE rag_files SET ocr_state = 'pending', ocr_error = NULL, updated_at = ? WHERE file_sha = ?`
  ).run(now(), fileSha);
}

export function listRagFilesByState(state: RagFileRow['ocr_state'], limit = 20): RagFileRow[] {
  return db
    .prepare(`SELECT * FROM rag_files WHERE ocr_state = ? ORDER BY updated_at ASC LIMIT ?`)
    .all(state, limit) as RagFileRow[];
}

/** 整文件替换页级产物（事务）；返回是否有实质变化（text_hash 逐页比对） */
export function putPageTexts(
  fileSha: string,
  pages: Array<{ pageNo: number; textMd: string; ocrMeta?: Record<string, unknown> }>
): boolean {
  const pagesSorted = [...pages].sort((a, b) => a.pageNo - b.pageNo);
  const pageCount = pagesSorted.length;
  const ts = now();
  let changed = false;

  db.transaction(() => {
    const old = db
      .prepare('SELECT page_no, text_hash FROM file_page_texts WHERE file_sha = ?')
      .all(fileSha) as Array<{ page_no: number; text_hash: string }>;
    const oldMap = new Map(old.map((r) => [r.page_no, r.text_hash]));

    for (const p of pagesSorted) {
      const textHash = hashText(p.textMd);
      if (oldMap.get(p.pageNo) !== textHash) changed = true;
      db.prepare(
        `INSERT INTO file_page_texts (file_sha, page_no, page_count, text_md, text_hash, ocr_meta, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(file_sha, page_no) DO UPDATE SET
           page_count = excluded.page_count, text_md = excluded.text_md,
           text_hash = excluded.text_hash, ocr_meta = excluded.ocr_meta, updated_at = excluded.updated_at`
      ).run(
        fileSha,
        p.pageNo,
        pageCount,
        p.textMd,
        textHash,
        JSON.stringify(p.ocrMeta ?? {}),
        ts
      );
    }
    // 页数收缩（重跑后变薄）：删除多余页
    if (old.length > pageCount) {
      db.prepare(
        `DELETE FROM file_page_texts WHERE file_sha = ? AND page_no > ?`
      ).run(fileSha, pageCount);
      changed = true;
    }
    if (changed) {
      // 逐页追加场景下页数取实际行数（MAX 防御旧行收缩竞态）
      db.prepare(
        `UPDATE rag_files SET page_count = (SELECT COUNT(*) FROM file_page_texts WHERE file_sha = ?), updated_at = ? WHERE file_sha = ?`
      ).run(fileSha, ts, fileSha);
    }
  })();
  return changed;
}

export function getPageTexts(fileSha: string): FilePageTextRow[] {
  return db
    .prepare('SELECT * FROM file_page_texts WHERE file_sha = ? ORDER BY page_no')
    .all(fileSha) as FilePageTextRow[];
}

function hashText(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

/** OCR 可处理的课程课件 mime（zip/rar/音频等登记但不 OCR） */
export const OCRABLE_MIME = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.ms-powerpoint',
  'image/png',
  'image/jpeg',
]);

/**
 * 课程文件发现：从 course_resources（登记表）播种 rag_files。
 * 幂等 —— 已登记的 sha 不会重复建、不会重置 OCR 状态；由 outbox 消费器与每日校准调用。
 */
export function discoverCourseFiles(): number {
  const rows = db
    .prepare(
      `SELECT r.filename, r.original_name, r.mime, r.size_bytes, r.page_id
       FROM course_resources r
       JOIN course_uploads u ON u.filename = r.filename
       WHERE r.status = 'active' AND r.mime IN (${[...OCRABLE_MIME].map(() => '?').join(',')})`
    )
    .all(...OCRABLE_MIME) as Array<{
    filename: string;
    original_name: string;
    mime: string;
    size_bytes: number;
    page_id: string | null;
  }>;

  let created = 0;
  for (const row of rows) {
    const sha = shaFromCourseFilename(row.filename);
    if (!sha || getRagFile(sha)) continue;
    upsertRagFile({
      fileSha: sha,
      mime: row.mime,
      ext: extOf(row.filename),
      origin: 'course',
      storeKey: row.filename,
      sourcePage: row.page_id,
      displayName: row.original_name || row.filename,
      sizeBytes: row.size_bytes,
    });
    created += 1;
  }
  return created;
}

/** 课程附件目录（容器内 /app/data/course-uploads；rag-outbox 文件通道共用） */
export function courseUploadsDir(): string {
  return (
    process.env.IWIKI_COURSE_UPLOAD_DIR?.trim() ||
    join(dirname(db.name === ':memory:' ? process.cwd() : db.name), 'course-uploads')
  );
}

/** cr-<hex>.<ext> → hex。课程附件文件名是 randomBytes(16)（attachment-platform 命名），
 *  即 file_sha 对 course 实体是「稳定唯一键」而非内容哈希；非该命名约定返回 null。 */
export function shaFromCourseFilename(filename: string): string | null {
  const m = filename.match(/^cr-([0-9a-f]{16,64})\.[a-z0-9]+$/i);
  return m ? m[1]!.toLowerCase() : null;
}

/**
 * R0 批量导入：读 OCR 跑批产物目录（/root/ocr-batch/results 结构：
 * 每文件一个子目录，内含 meta.json + page-NNNN.md + page-NNNN.json）。
 * 登记 rag_files（course 命名约定取 sha）→ 逐页写 file_page_texts → 置 done →
 * 后台生成 chunk（embedding 慢，不阻塞 HTTP）。幂等：重复导入跳过已 done 的文件。
 */
export async function importOcrBatchResults(
  resultsDir: string
): Promise<{ files: number; filesSkipped: number; pages: number; indexedInBackground: number }> {
  const { readdirSync, existsSync, readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  if (!existsSync(resultsDir)) throw new Error(`目录不存在: ${resultsDir}`);

  let files = 0;
  let filesSkipped = 0;
  let pages = 0;
  const toIndex: string[] = [];

  for (const entry of readdirSync(resultsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const metaPath = join(resultsDir, entry.name, 'meta.json');
    if (!existsSync(metaPath)) continue;
    try {
      const meta = JSON.parse(readFileSync(metaPath, 'utf-8')) as {
        file: { filename: string; original_name?: string; mime?: string; size?: number };
        key?: string;
        pages?: Array<{ page: number; status?: string }>;
      };
      const sha = shaFromCourseFilename(meta.file.filename);
      if (!sha) {
        filesSkipped += 1;
        continue;
      }
      // 优先用 DB 里的 course 登记信息（宿主页/展示名以库为准），不存在才用 meta 兜底
      const courseRow = db
        .prepare(
          `SELECT r.original_name, r.mime, r.size_bytes, r.page_id, u.sha256
           FROM course_resources r JOIN course_uploads u ON u.filename = r.filename
           WHERE r.filename = ? LIMIT 1`
        )
        .get(meta.file.filename) as
        | { original_name: string; mime: string; size_bytes: number; page_id: string | null; sha256: string }
        | undefined;
      if (courseRow) {
        // 完整性校验：cr- 文件名是 randomBytes(16) 随机串（attachment-platform 命名），不是内容哈希，
        // 不能与 course_uploads.sha256 直接比对。跑批产物来自 driver 读该路径的文件——
        // 对盘上文件实算 sha256 与登记值核对，字节一致才认这批产物。
        const filePath = join(courseUploadsDir(), meta.file.filename);
        if (!existsSync(filePath)) {
          filesSkipped += 1; // 登记文件不在盘上：数据异常，保守跳过
          continue;
        }
        const realSha = createHash('sha256').update(readFileSync(filePath)).digest('hex');
        if (realSha !== courseRow.sha256.toLowerCase()) {
          filesSkipped += 1; // 盘上文件与登记 sha256 不一致：数据异常，保守跳过
          continue;
        }
      }

      const dir = join(resultsDir, entry.name);
      const pageFiles = readdirSync(dir).filter((f) => /^page-\d{4}\.json$/.test(f)).sort();
      const pageTexts: Array<{ pageNo: number; textMd: string; ocrMeta: Record<string, unknown> }> = [];
      for (const pf of pageFiles) {
        try {
          const raw = JSON.parse(readFileSync(join(dir, pf), 'utf-8')) as {
            markdown?: string;
            warnings?: string[];
            quality?: string;
          };
          const pageNo = Number(pf.match(/page-(\d{4})/)![1]);
          if (typeof raw.markdown === 'string' && raw.markdown.trim()) {
            pageTexts.push({
              pageNo,
              textMd: raw.markdown,
              ocrMeta: { warnings: raw.warnings ?? [], quality: raw.quality, source: 'batch-import' },
            });
          }
        } catch {
          /* 单页损坏跳过，不阻断整文件 */
        }
      }
      if (!pageTexts.length) {
        filesSkipped += 1;
        continue;
      }

      upsertRagFile({
        fileSha: sha,
        mime: courseRow?.mime ?? meta.file.mime ?? 'application/pdf',
        ext: extOf(meta.file.filename),
        origin: 'course',
        storeKey: meta.file.filename,
        sourcePage: courseRow?.page_id ?? null,
        displayName: courseRow?.original_name ?? meta.file.original_name ?? meta.file.filename,
        sizeBytes: courseRow?.size_bytes ?? meta.file.size ?? 0,
      });
      putPageTexts(sha, pageTexts);
      setOcrState(sha, 'done', { ocrError: null, pageCount: pageTexts.length });
      files += 1;
      pages += pageTexts.length;
      toIndex.push(sha);
    } catch (e) {
      filesSkipped += 1;
      console.warn(`[rag-import] 跳过 ${entry.name}:`, e instanceof Error ? e.message : e);
    }
  }

  // chunk 生成放后台（embedding 网络耗时；失败由每日校准的 done-无-chunk 规则兜底）
  let indexedInBackground = 0;
  void (async () => {
    const { indexFilePage } = await import('./rag-index.js');
    for (const sha of toIndex) {
      try {
        indexedInBackground += await indexFilePage(sha);
      } catch (e) {
        console.warn(`[rag-import] chunk 生成失败 ${sha.slice(0, 8)}:`, e instanceof Error ? e.message : e);
      }
    }
  })();

  return { files, filesSkipped, pages, indexedInBackground: toIndex.length };
}

function extOf(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx >= 0 ? filename.slice(idx + 1).toLowerCase() : '';
}

/**
 * 创建 asset 文件页（万能文档附件入口，D2）。
 * 私有 + 仅创建者白名单（与 Agent 笔记同策略）：文件页是派生资产，
 * 默认不公开；挂到公开目录与分享是用户显式操作。
 */
export function createAssetPage(input: {
  userId: string;
  spaceId: string;
  fileSha: string;
  fileName: string;
  mime: string;
  sizeBytes: number;
}): { pageId: string } {
  const id = `page-${nanoid(8)}`;
  const sizeMb = (input.sizeBytes / 1048576).toFixed(1);
  const content = [
    `> 📎 文件页（asset）：由附件上传自动创建。本页正文为登记信息，文件内容以预览/下载为准；`,
    `> OCR 文本按页挂载在本页名下，可通过 AI 检索命中并定位到页。`,
    ``,
    `- 文件名：${input.fileName}`,
    `- 类型：${input.mime}`,
    `- 大小：${sizeMb} MB`,
    `- 内容指纹：\`${input.fileSha.slice(0, 16)}\``,
  ].join('\n');

  const today = new Date().toISOString().slice(0, 10);
  db.prepare(
    `INSERT INTO pages (id, space_id, parent_id, title, content, visibility, editor_id, view_count, updated_at, editor_mode, published, collab_mode, page_type, page_config)
     VALUES (?, ?, NULL, ?, ?, 'private', ?, 0, ?, 'rich', 0, 'collab', 'asset', ?)`
  ).run(
    id,
    input.spaceId,
    input.fileName.slice(0, 200),
    content,
    input.userId,
    today,
    JSON.stringify({ fileSha: input.fileSha, fileName: input.fileName, mime: input.mime })
  );
  db.prepare('INSERT OR IGNORE INTO page_allowed_users (page_id, user_id) VALUES (?, ?)').run(
    id,
    input.userId
  );
  db.prepare('UPDATE pages SET published = 1 WHERE id = ?').run(id);
  return { pageId: id };
}
