/**
 * 空间导出（FM 规范 §8 / M3）—— 现场从 DB 序列化 + 按查看者权限过滤。
 *
 * 不走投影树（投影是服务器内部全量视图，绝不能直接打包给用户）；
 * 现场序列化天然获得权限过滤，且永远与 DB 一致。
 * 产物：`<空间名>/…/<标题>.md` + `<空间名>/assets/`（正文引用的上传文件），
 * 可直接作为 Obsidian 文件夹打开（M3 验收标准）。
 */
import AdmZip from 'adm-zip';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { db } from '../../db/init.js';
import {
  buildAccessContext,
  canViewPageInContext,
  canViewSpace,
  mapPageForList,
  mapSpace,
  getSpaceRow,
} from '../permission.js';
import { getUploadDir } from '../upload-store.js';
import { serializePage, sanitizeFileName, collectUploadRefs, type FmPageRow } from './fm.js';
import type { Visibility } from '../../types.js';

type ExportPageRow = Omit<FmPageRow, 'visibility'> & {
  visibility: Visibility;
  deleted_at: string | null;
  published: number | null;
  editor_id: string;
  view_count: number;
  editor_mode: string | null;
  collab_mode: string | null;
  allow_all_edit: number | null;
};
/** 可见后代子空间（含根）：BFS 携带目录路径；不可见子空间整体剪枝 */
function visibleSubtree(spaceId: string, viewerId: string): { id: string; name: string; dir: string }[] {
  const spaces = (db.prepare('SELECT * FROM spaces').all() as Parameters<typeof mapSpace>[0][])
    .map(mapSpace)
    .filter((s) => canViewSpace(s, viewerId));
  const root = spaces.find((s) => s.id === spaceId);
  if (!root) return [];
  const byParent = new Map<string, typeof spaces>();
  for (const s of spaces) {
    const key = s.parentId ?? '';
    const list = byParent.get(key) ?? [];
    list.push(s);
    byParent.set(key, list);
  }
  const rootDir = sanitizeFileName(root.name);
  const out = [{ id: root.id, name: root.name, dir: rootDir }];
  const queue = [...out];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const child of byParent.get(cur.id) ?? []) {
      const node = { id: child.id, name: child.name, dir: `${cur.dir}/${sanitizeFileName(child.name)}` };
      out.push(node);
      queue.push(node);
    }
  }
  return out;
}

/** 页面在导出内的相对路径：父标题链目录化；不可见父页截断（不泄漏父标题） */
function exportRelPath(page: ExportPageRow, visiblePageIds: Set<string>): string {
  const dirs: string[] = [];
  let cur = page.parent_id;
  let guard = 0;
  while (cur && guard++ < 16) {
    if (!visiblePageIds.has(cur)) break;
    const parent = db
      .prepare('SELECT id, parent_id, title FROM pages WHERE id = ? AND deleted_at IS NULL')
      .get(cur) as { id: string; parent_id: string | null; title: string } | undefined;
    if (!parent) break;
    dirs.unshift(sanitizeFileName(parent.title));
    cur = parent.parent_id;
  }
  const base = dirs.length ? dirs.join('/') + '/' : '';
  return `${base}${sanitizeFileName(page.title)}.md`;
}

export type SpaceExportResult =
  | { ok: true; filename: string; buffer: Buffer; pageCount: number; assetCount: number }
  | { ok: false; error: string };

/** 构建空间导出 zip（权限过滤 + 同名去重 + assets 收集） */
export function buildSpaceExport(spaceId: string, viewerId: string): SpaceExportResult {
  const spaceRow = getSpaceRow(spaceId);
  if (!spaceRow) return { ok: false, error: '空间不存在' };
  const rootSpace = mapSpace(spaceRow);
  if (!canViewSpace(rootSpace, viewerId)) return { ok: false, error: '无权访问该空间' };

  const ctx = buildAccessContext({ id: viewerId });
  const subtree = visibleSubtree(spaceId, viewerId);
  const zip = new AdmZip();

  // 第一遍：收集全部可见页（父链目录化需要先知道哪些父页可见）
  type Visible = { page: ExportPageRow; spaceName: string; dir: string };
  const visible: Visible[] = [];
  const visiblePageIds = new Set<string>();
  for (const node of subtree) {
    const space = ctx.spaceMap.get(node.id);
    if (!space) continue;
    const rows = db
      .prepare(
        `SELECT id, space_id, parent_id, title, content, page_type, page_config, visibility,
                updated_at, latest_rev_no, deleted_at, published, editor_id, view_count, editor_mode,
                collab_mode, allow_all_edit, fm_extra
         FROM pages WHERE space_id = ? AND deleted_at IS NULL AND published = 1`
      )
      .all(node.id) as (ExportPageRow & { content: string | null })[];
    for (const row of rows) {
      const page = mapPageForList({ ...row, content: row.content ?? '' }, ctx);
      if (!canViewPageInContext(page, space, ctx)) continue;
      visiblePageIds.add(row.id);
      visible.push({ page: { ...row, content: row.content ?? '' }, spaceName: space.name, dir: node.dir });
    }
  }

  // 第二遍：序列化 + 同名去重 + assets 引用收集
  const usedPaths = new Set<string>();
  const assetNames = new Set<string>();
  let pageCount = 0;
  for (const { page, spaceName, dir } of visible) {
    let rel = `${dir}/${exportRelPath(page, visiblePageIds)}`;
    if (usedPaths.has(rel)) {
      const dot = rel.lastIndexOf('.');
      const suffix = `.${page.id.slice(-4)}`;
      rel = dot > 0 ? rel.slice(0, dot) + suffix + rel.slice(dot) : rel + suffix;
    }
    usedPaths.add(rel);
    zip.addFile(rel, Buffer.from(serializePage(page, spaceName), 'utf8'));
    pageCount += 1;
    for (const asset of collectUploadRefs(page.content ?? '')) assetNames.add(asset);
  }

  // assets：按引用名从上传目录收集（缺失引用跳过，不阻塞导出）
  let assetCount = 0;
  const uploadDir = getUploadDir();
  for (const name of assetNames) {
    try {
      zip.addFile(`${subtree[0]!.dir}/assets/${name}`, readFileSync(join(uploadDir, name)));
      assetCount += 1;
    } catch {
      /* 引用的文件已不在上传目录：跳过 */
    }
  }

  const date = new Date().toISOString().slice(0, 10);
  return {
    ok: true,
    filename: `${subtree[0]!.dir}-${date}.zip`,
    buffer: zip.toBuffer(),
    pageCount,
    assetCount,
  };
}
