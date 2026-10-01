/**
 * 公共词库（术语表）：全站共用的术语 + 解释 + 关联文档。
 * 读接口对所有登录用户开放；增删改只对平台管理员开放（路由层 requirePlatformAdmin）。
 */
import { nanoid } from 'nanoid';
import { db } from '../db/init.js';
import {
  canViewPage,
  getGrantedPageIds,
  getSpaceRow,
  mapPage,
  mapSpace,
} from './permission.js';

/** 字段上限：与前端表单校验保持一致（超限直接 400，不静默截断） */
export const GLOSSARY_TERM_MAX = 100;
export const GLOSSARY_ALIAS_MAX = 20;
export const GLOSSARY_ALIAS_LENGTH_MAX = 100;
export const GLOSSARY_DEFINITION_MAX = 2000;

export type GlossaryTermRow = {
  id: string;
  term: string;
  aliases: string;
  definition: string;
  doc_id: string | null;
  created_at: string;
  updated_at: string;
  created_by: string | null;
};

export type GlossaryTermInput = {
  term?: unknown;
  aliases?: unknown;
  definition?: unknown;
  docId?: unknown;
  doc_id?: unknown;
};

/**
 * 对外返回的词条。关联文档只在「当前用户可读」时才带标题与空间：
 * 无权访问 / 已删除的文档仅返回 docId（供管理员编辑回填），前端据此只展示解释、不给跳转。
 */
export type GlossaryTermView = {
  id: string;
  term: string;
  aliases: string[];
  definition: string;
  docId: string | null;
  docTitle: string | null;
  docSpaceId: string | null;
  docReadable: boolean;
  createdAt: string;
  updatedAt: string;
  createdBy: string | null;
};

type DocRef = { docId: string; docTitle: string; docSpaceId: string };

function asText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function truncate(text: string, max = 20): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** 库中别名是 JSON 数组字符串；历史/脏数据兜底为空数组 */
function parseAliases(raw: string): string[] {
  if (!raw?.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

/** 关联文档解析：文档存在、未删除、且当前用户可读时才算「可关联」 */
function resolveDocRef(docId: string, userId: string): DocRef | null {
  const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(docId) as
    | Parameters<typeof mapPage>[0]
    | undefined;
  if (!row) return null;
  const page = mapPage(row);
  if (page.deletedAt) return null;
  const spaceRow = getSpaceRow(page.spaceId);
  if (!spaceRow) return null;
  if (!canViewPage(page, mapSpace(spaceRow), userId, getGrantedPageIds(userId))) return null;
  return { docId: page.id, docTitle: page.title, docSpaceId: page.spaceId };
}

function toView(row: GlossaryTermRow, userId: string, docCache?: Map<string, DocRef | null>): GlossaryTermView {
  let doc: DocRef | null = null;
  if (row.doc_id) {
    if (docCache?.has(row.doc_id)) {
      doc = docCache.get(row.doc_id) ?? null;
    } else {
      doc = resolveDocRef(row.doc_id, userId);
      docCache?.set(row.doc_id, doc);
    }
  }
  return {
    id: row.id,
    term: row.term,
    aliases: parseAliases(row.aliases),
    definition: row.definition,
    docId: row.doc_id,
    docTitle: doc?.docTitle ?? null,
    docSpaceId: doc?.docSpaceId ?? null,
    docReadable: Boolean(doc),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    createdBy: row.created_by,
  };
}

function getTermRow(id: string): GlossaryTermRow | undefined {
  return db.prepare('SELECT * FROM glossary_terms WHERE id = ?').get(id) as
    | GlossaryTermRow
    | undefined;
}

function normalizeAliases(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  const list = Array.isArray(value) ? value : [value];
  const out: string[] = [];
  for (const item of list) {
    const alias = asText(item).trim();
    if (!alias) continue;
    if (alias.length > GLOSSARY_ALIAS_LENGTH_MAX) {
      throw new Error(`别名「${truncate(alias)}」超过 ${GLOSSARY_ALIAS_LENGTH_MAX} 个字符`);
    }
    if (!out.includes(alias)) out.push(alias);
  }
  if (out.length > GLOSSARY_ALIAS_MAX) {
    throw new Error(`别名最多 ${GLOSSARY_ALIAS_MAX} 个`);
  }
  return out;
}

function normalizeInput(
  input: GlossaryTermInput,
  userId: string
): { term: string; aliases: string[]; definition: string; docId: string | null } {
  const term = asText(input.term).trim();
  if (!term) throw new Error('原词（term）不能为空');
  if (term.length > GLOSSARY_TERM_MAX) {
    throw new Error(`原词最长 ${GLOSSARY_TERM_MAX} 个字符`);
  }

  const definition = asText(input.definition).trim();
  if (definition.length > GLOSSARY_DEFINITION_MAX) {
    throw new Error(`解释最长 ${GLOSSARY_DEFINITION_MAX} 个字符`);
  }

  // 兼容 docId / doc_id 两种写法；空字符串与 null 都表示「不关联文档」
  const docIdRaw = input.docId ?? input.doc_id;
  const docId = docIdRaw === null || docIdRaw === undefined ? '' : asText(docIdRaw).trim();
  if (docId && !resolveDocRef(docId, userId)) {
    throw new Error('关联文档不存在、已删除或无权访问');
  }

  return { term, aliases: normalizeAliases(input.aliases), definition, docId: docId || null };
}

/** 词条列表：所有登录用户可读；q 对原词与别名做模糊匹配 */
export function listGlossaryTerms(params: { q?: string; userId: string }): GlossaryTermView[] {
  const keyword = (params.q ?? '').trim().toLowerCase();
  const rows = (
    keyword
      ? db
          .prepare(
            `SELECT * FROM glossary_terms
             WHERE lower(term) LIKE ? OR lower(aliases) LIKE ?
             ORDER BY term COLLATE NOCASE ASC`
          )
          .all(`%${keyword}%`, `%${keyword}%`)
      : db.prepare('SELECT * FROM glossary_terms ORDER BY term COLLATE NOCASE ASC').all()
  ) as GlossaryTermRow[];

  // 关联文档解析可能触发权限查询：同一次列表内按 doc_id 去重复用结果
  const docCache = new Map<string, DocRef | null>();
  return rows.map((row) => toView(row, params.userId, docCache));
}

export function createGlossaryTerm(input: GlossaryTermInput, userId: string): GlossaryTermView {
  const normalized = normalizeInput(input, userId);
  const id = `glo-${nanoid(8)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO glossary_terms (id, term, aliases, definition, doc_id, created_at, updated_at, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    normalized.term,
    JSON.stringify(normalized.aliases),
    normalized.definition,
    normalized.docId,
    now,
    now,
    userId
  );
  return toView(getTermRow(id)!, userId);
}

/** 词条不存在返回 null（路由据此回 404） */
export function updateGlossaryTerm(
  id: string,
  input: GlossaryTermInput,
  userId: string
): GlossaryTermView | null {
  if (!getTermRow(id)) return null;
  const normalized = normalizeInput(input, userId);
  db.prepare(
    `UPDATE glossary_terms
     SET term = ?, aliases = ?, definition = ?, doc_id = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    normalized.term,
    JSON.stringify(normalized.aliases),
    normalized.definition,
    normalized.docId,
    new Date().toISOString(),
    id
  );
  return toView(getTermRow(id)!, userId);
}

/** 删除词条；不存在返回 false */
export function deleteGlossaryTerm(id: string): boolean {
  return db.prepare('DELETE FROM glossary_terms WHERE id = ?').run(id).changes > 0;
}
