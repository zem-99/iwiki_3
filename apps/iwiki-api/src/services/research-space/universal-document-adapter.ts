import { createHash } from 'node:crypto';
import { nanoid } from 'nanoid';
import { db } from '../../db/init.js';
import type { Page } from '../../types.js';
import { broadcastPageMetaChange } from '../../websocket-server-new.js';
import { createPageRecord, finalizeCreatedPage } from '../page-create.js';
import {
  canCreateInSpace,
  canEditPage,
  canViewPage,
  canViewSpace,
  getAllowedPageTeams,
  getGrantedPageIds,
  getSpaceRow,
  getUserById,
  mapPage,
  mapSpace,
  setAllowedPageTeams,
} from '../permission.js';
import { getPageEditInfo, savePageWithMerge } from '../collab/collab-service.js';
import type { ProfessorDocumentTargetDto } from './types.js';
import { ResearchSpaceError, validationError } from './errors.js';
import { getResearchDocumentConfig } from './config.js';
import { hasResearchRole } from './projects-competitions-common.js';

export const SECTION_HEADINGS = {
  recruitments: '在研课题与本科生招募',
  projects: '开放项目',
} as const;
const LEGACY_PROJECTS_HEADING = '项目与竞赛动态';

export type ManagedSectionKey = keyof typeof SECTION_HEADINGS;

export interface ManagedSectionBlockInput {
  /** Stable business entity kind, for example `recruitment` or `project`. */
  sourceType: string;
  /** Stable business primary key; a title is never an acceptable substitute. */
  sourceId: string;
  sourceVersion?: number;
  /** Existing Tiptap/StarterKit nodes only; level 1/2 headings are forbidden. */
  nodes: unknown[];
}

export interface ReplaceManagedSectionInput {
  professorId: string;
  sectionKey: ManagedSectionKey;
  actorUserId: string;
  blocks: ManagedSectionBlockInput[];
  sourceWatermark?: string | null;
}

export interface ReplaceManagedSectionResult {
  status: 'updated' | 'skipped';
  professorId: string;
  documentId: string;
  sectionKey: ManagedSectionKey;
  renderHash: string;
  sourceKeys: string[];
  newRevNo?: number;
}

interface ProfessorRow {
  id: string;
  user_id: string | null;
  name: string;
}

interface BindingRow {
  professor_id: string;
  document_id: string;
  status: 'active' | 'soft_deleted' | 'unavailable';
  created_at: string;
  updated_at: string;
}

interface ManagedNode {
  type: string;
  attrs?: Record<string, unknown>;
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
  text?: string;
  content?: ManagedNode[];
}

interface ManagedSectionMetadata {
  heading: string;
  renderHash: string;
  blocks: Array<{
    sourceType: string;
    sourceId: string;
    sourceVersion: number | null;
    startNode: number;
    nodeCount: number;
  }>;
}

interface ManagedSectionsConfig {
  version: 1;
  sections: Partial<Record<ManagedSectionKey, ManagedSectionMetadata>>;
}

function nowIso(): string {
  return new Date().toISOString();
}

function getProfessor(professorId: string): ProfessorRow {
  const row = db.prepare(
    'SELECT id, user_id, name FROM research_professors WHERE id = ?',
  ).get(professorId) as ProfessorRow | undefined;
  if (!row) throw new ResearchSpaceError('NOT_FOUND', '导师不存在');
  return row;
}

function getBinding(professorId: string): BindingRow | undefined {
  return db.prepare(
    `SELECT professor_id, document_id, status, created_at, updated_at
       FROM research_professor_document_bindings WHERE professor_id = ?`,
  ).get(professorId) as BindingRow | undefined;
}

function getPageRow(pageId: string): Parameters<typeof mapPage>[0] | undefined {
  return db.prepare('SELECT * FROM pages WHERE id = ?').get(pageId) as
    | Parameters<typeof mapPage>[0]
    | undefined;
}

function assertResearchAdmin(actorUserId: string): void {
  if (isResearchSpaceAdmin(actorUserId)) return;
  throw new ResearchSpaceError('FORBIDDEN', '需要科研空间管理员权限');
}

function assertProfessorManager(actorUserId: string): void {
  if (isResearchSpaceAdmin(actorUserId) || hasResearchRole(actorUserId, 'professor_manager')) return;
  throw new ResearchSpaceError('FORBIDDEN', '需要导师资料管理权限');
}

function assertDocumentProvisioner(actorUserId: string): void {
  const syncActorUserId = getResearchDocumentConfig().syncActorUserId;
  if (
    !isResearchSpaceAdmin(actorUserId) &&
    !hasResearchRole(actorUserId, 'professor_manager') &&
    actorUserId !== syncActorUserId
  ) {
    throw new ResearchSpaceError('FORBIDDEN', '需要导师资料管理权限或配置的 sync actor 权限');
  }
}

export function isResearchSpaceAdmin(userId: string): boolean {
  return Boolean(db.prepare("SELECT 1 FROM research_space_role_memberships WHERE user_id=? AND role='research_admin'").get(userId)) ||
    Boolean(db.prepare('SELECT 1 FROM research_space_admins WHERE user_id = ?').get(userId));
}

function assertSharedProfessorSpace(spaceId: string) {
  const { professorSpaceId } = getResearchDocumentConfig();
  if (!professorSpaceId) throw new ResearchSpaceError('DOCUMENT_PERMISSION_SYNC_FAILED', '缺少 RESEARCH_PROFESSOR_SPACE_ID 配置');
  if (spaceId !== professorSpaceId) throw new ResearchSpaceError('DOCUMENT_PERMISSION_SYNC_FAILED', '文档不在 RESEARCH_PROFESSOR_SPACE_ID 配置的科研范围内');
  const row = getSpaceRow(spaceId);
  if (!row) {
    throw new ResearchSpaceError('DOCUMENT_PERMISSION_SYNC_FAILED', '导师文档共享空间不存在');
  }
  const space = mapSpace(row);
  if (space.isPersonal) {
    throw new ResearchSpaceError(
      'DOCUMENT_PERMISSION_SYNC_FAILED',
      '导师文档不能放在个人空间',
    );
  }
  if (space.visibility !== 'public') {
    throw new ResearchSpaceError(
      'DOCUMENT_PERMISSION_SYNC_FAILED',
      '导师文档空间必须对已登录学生公开可见',
    );
  }
  return space;
}

function validateProfessorPage(page: Page): void {
  assertSharedProfessorSpace(page.spaceId);
  if (page.deletedAt) {
    throw new ResearchSpaceError('DOCUMENT_SOFT_DELETED', '已绑定的导师文档在回收站中');
  }
  if (page.visibility !== 'public') {
    throw new ResearchSpaceError(
      'DOCUMENT_PERMISSION_SYNC_FAILED',
      '导师文档本身必须对已登录学生公开可见',
    );
  }
  if (
    page.pageType !== 'universal' ||
    page.editorMode !== 'block' ||
    page.collabMode !== 'normal'
  ) {
    throw new ResearchSpaceError(
      'DOCUMENT_PERMISSION_SYNC_FAILED',
      '导师文档必须是 universal + block + normal',
    );
  }
  if (page.allowAllEdit) {
    throw new ResearchSpaceError(
      'DOCUMENT_PERMISSION_SYNC_FAILED',
      '导师文档禁止开启所有人可编辑',
    );
  }
}

function setBindingStatus(binding: BindingRow, status: BindingRow['status']): void {
  if (binding.status === status) return;
  db.prepare(
    `UPDATE research_professor_document_bindings
        SET status = ?, updated_at = ? WHERE professor_id = ?`,
  ).run(status, nowIso(), binding.professor_id);
}

function eligibleEditorIds(professor: ProfessorRow): string[] {
  const ids = new Set<string>();
  if (professor.user_id) ids.add(professor.user_id);
  const admins = db.prepare("SELECT user_id FROM research_space_admins UNION SELECT user_id FROM research_space_role_memberships WHERE role='research_admin'").all() as Array<{
    user_id: string;
  }>;
  for (const admin of admins) ids.add(admin.user_id);
  const syncActorUserId = getResearchDocumentConfig().syncActorUserId;
  if (syncActorUserId) ids.add(syncActorUserId);
  return [...ids];
}

/**
 * Materialize research identities into the existing Page ACL. This is intentionally
 * exact: stale professor/admin/sync grants are removed, and editor-level page-team
 * grants are downgraded to viewer. `canEditPage()` supplies the final fail-closed
 * research identity check for ambient space/team administrator privileges.
 */
function reconcileDocumentEditors(professor: ProfessorRow, page: Page): void {
  const space = assertSharedProfessorSpace(page.spaceId);
  const eligible = eligibleEditorIds(professor);
  for (const userId of eligible) {
    if (!getUserById(userId)) {
      throw new ResearchSpaceError(
        'DOCUMENT_PERMISSION_SYNC_FAILED',
        `文档编辑者用户不存在：${userId}`,
      );
    }
    if (!canViewSpace(space, userId)) {
      throw new ResearchSpaceError(
        'DOCUMENT_PERMISSION_SYNC_FAILED',
        `文档编辑者无法访问导师共享空间：${userId}`,
      );
    }
  }

  const deleteStale = eligible.length
    ? db.prepare(
        `DELETE FROM page_editors
          WHERE page_id = ? AND user_id NOT IN (${eligible.map(() => '?').join(',')})`,
      )
    : db.prepare('DELETE FROM page_editors WHERE page_id = ?');
  deleteStale.run(page.id, ...eligible);
  const insert = db.prepare(
    'INSERT OR IGNORE INTO page_editors (page_id, user_id) VALUES (?, ?)',
  );
  for (const userId of eligible) insert.run(page.id, userId);

  const pageTeams = getAllowedPageTeams(page.id).map((grant) => ({
    ...grant,
    role: 'viewer' as const,
  }));
  setAllowedPageTeams(page.id, pageTeams);
}

function professorTemplate(name: string): { content: string; pageConfig: Record<string, unknown> } {
  const headings = [
    '基本信息',
    '研究方向',
    '个人简介与履历',
    '代表成果',
    SECTION_HEADINGS.recruitments,
    '联系方式',
  ];
  const content = [
    `# ${name}`,
    '',
    ...headings.flatMap((heading) => [
      `## ${heading}`,
      '',
      heading === SECTION_HEADINGS.recruitments || heading === SECTION_HEADINGS.projects
        ? '暂无公开信息'
        : '',
      '',
    ]),
  ].join('\n').replace(/\n{4,}/g, '\n\n\n').trimEnd() + '\n';

  const nodes: ManagedNode[] = [{
    type: 'heading',
    attrs: { level: 1 },
    content: [{ type: 'text', text: name }],
  }];
  for (const heading of headings) {
    nodes.push({
      type: 'heading',
      attrs: { level: 2 },
      content: [{ type: 'text', text: heading }],
    });
    nodes.push(
      heading === SECTION_HEADINGS.recruitments || heading === SECTION_HEADINGS.projects
        ? { type: 'paragraph', content: [{ type: 'text', text: '暂无公开信息' }] }
        : { type: 'paragraph' },
    );
  }

  const managed: ManagedSectionsConfig = { version: 1, sections: {} };
  return {
    content,
    pageConfig: { doc: { type: 'doc', content: nodes }, researchManagedSections: managed },
  };
}

export function currentBoundPage(professorId: string): {
  professor: ProfessorRow;
  binding: BindingRow;
  page: Page;
} {
  const professor = getProfessor(professorId);
  const binding = getBinding(professorId);
  if (!binding) throw new ResearchSpaceError('NOT_FOUND', '导师尚未绑定文档');
  const row = getPageRow(binding.document_id);
  if (!row) {
    setBindingStatus(binding, 'unavailable');
    throw new ResearchSpaceError('DOCUMENT_PERMISSION_SYNC_FAILED', '绑定文档不存在');
  }
  const page = mapPage(row);
  if (page.deletedAt) {
    setBindingStatus(binding, 'soft_deleted');
    throw new ResearchSpaceError('DOCUMENT_SOFT_DELETED', '已绑定的导师文档在回收站中');
  }
  try {
    validateProfessorPage(page);
    setBindingStatus(binding, 'active');
  } catch (error) {
    if (error instanceof ResearchSpaceError && error.code !== 'DOCUMENT_SOFT_DELETED') {
      setBindingStatus(binding, 'unavailable');
    }
    throw error;
  }
  return { professor, binding, page };
}

export function getProfessorDocument(
  professorId: string,
  viewerUserId: string,
): ProfessorDocumentTargetDto {
  getProfessor(professorId);
  const binding = getBinding(professorId);
  if (!binding) {
    return {
      state: 'missing', clickable: false, pageId: null, spaceId: null, href: null, canEdit: false,
    };
  }
  const row = getPageRow(binding.document_id);
  if (!row) {
    setBindingStatus(binding, 'unavailable');
    return {
      state: 'unavailable', clickable: false, pageId: binding.document_id,
      spaceId: null, href: null, canEdit: false,
    };
  }
  const page = mapPage(row);
  if (page.deletedAt) {
    setBindingStatus(binding, 'soft_deleted');
    return {
      state: 'soft_deleted', clickable: false, pageId: page.id,
      spaceId: page.spaceId, href: null, canEdit: false,
    };
  }
  try {
    validateProfessorPage(page);
  } catch {
    setBindingStatus(binding, 'unavailable');
    return {
      state: 'unavailable', clickable: false, pageId: page.id,
      spaceId: page.spaceId, href: null, canEdit: false,
    };
  }
  setBindingStatus(binding, 'active');
  const spaceRow = getSpaceRow(page.spaceId);
  if (!spaceRow) {
    return {
      state: 'unavailable', clickable: false, pageId: page.id,
      spaceId: null, href: null, canEdit: false,
    };
  }
  const space = mapSpace(spaceRow);
  if (!canViewPage(page, space, viewerUserId, getGrantedPageIds(viewerUserId))) {
    return {
      state: 'forbidden', clickable: false, pageId: page.id,
      spaceId: page.spaceId, href: null, canEdit: false,
    };
  }
  return {
    state: 'ready',
    clickable: true,
    pageId: page.id,
    spaceId: page.spaceId,
    href: `/space/${encodeURIComponent(page.spaceId)}/page/${encodeURIComponent(page.id)}`,
    canEdit: canEditPage(page, space, viewerUserId),
  };
}

export const resolveProfessorDocumentUrl = getProfessorDocument;

export function bindProfessorDocument(
  professorId: string,
  documentId: string,
  actorUserId: string,
): { documentId: string } {
  assertProfessorManager(actorUserId);
  const professor = getProfessor(professorId);
  const row = getPageRow(documentId);
  if (!row) throw new ResearchSpaceError('NOT_FOUND', '万能文档不存在');
  const page = mapPage(row);
  validateProfessorPage(page);
  const spaceRow = getSpaceRow(page.spaceId)!;
  if (!canEditPage(page, mapSpace(spaceRow), actorUserId)) {
    throw new ResearchSpaceError('FORBIDDEN', '当前管理员没有该万能文档的现有编辑权限');
  }

  try {
    db.transaction(() => {
      const current = getBinding(professorId);
      if (current && current.document_id !== documentId) {
        throw new ResearchSpaceError('DOCUMENT_BINDING_CONFLICT', '导师已绑定其他文档');
      }
      const other = db.prepare(
        `SELECT professor_id FROM research_professor_document_bindings
          WHERE document_id = ? AND professor_id <> ?`,
      ).get(documentId, professorId) as { professor_id: string } | undefined;
      if (other) {
        throw new ResearchSpaceError('DOCUMENT_BINDING_CONFLICT', '该文档已绑定其他导师');
      }
      const now = nowIso();
      db.prepare(
        `INSERT INTO research_professor_document_bindings
          (professor_id, document_id, status, created_at, updated_at, created_by, updated_by)
         VALUES (?, ?, 'active', ?, ?, ?, ?)
         ON CONFLICT(professor_id) DO UPDATE SET
           status = 'active', updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      ).run(professorId, documentId, now, now, actorUserId, actorUserId);
      const insertSection = db.prepare(
        `INSERT OR IGNORE INTO research_managed_sections
          (id, professor_id, document_id, section_key, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      insertSection.run(`managed-${nanoid(8)}`, professorId, documentId, 'recruitments', now, now);
      insertSection.run(`managed-${nanoid(8)}`, professorId, documentId, 'projects', now, now);
      reconcileDocumentEditors(professor, page);
    }).immediate();
  } catch (error) {
    if (error instanceof ResearchSpaceError) throw error;
    if (error instanceof Error && /UNIQUE constraint failed/.test(error.message)) {
      throw new ResearchSpaceError('DOCUMENT_BINDING_CONFLICT', '导师或文档已被绑定', { cause: error });
    }
    throw error;
  }
  broadcastPageMetaChange(documentId);
  return { documentId };
}

export function unbindProfessorDocument(professorId: string, actorUserId: string): void {
  assertResearchAdmin(actorUserId);
  const professor = getProfessor(professorId);
  const binding = getBinding(professorId);
  if (!binding) return;
  const editors = eligibleEditorIds(professor);
  db.transaction(() => {
    db.prepare(
      'DELETE FROM research_managed_sections WHERE professor_id = ? AND document_id = ?',
    ).run(professorId, binding.document_id);
    db.prepare('DELETE FROM research_professor_document_bindings WHERE professor_id = ?')
      .run(professorId);
    if (editors.length) {
      db.prepare(
        `DELETE FROM page_editors
          WHERE page_id = ? AND user_id IN (${editors.map(() => '?').join(',')})`,
      ).run(binding.document_id, ...editors);
    }
  }).immediate();
  broadcastPageMetaChange(binding.document_id);
}

export function getOrCreateProfessorDocument(
  professorId: string,
  actorUserId: string,
): { documentId: string } {
  // Professor managers may provision the binding, while the resulting Page
  // ACL still grants document editing only to the bound professor, research
  // admins and the configured sync actor. The outbox consumer is also allowed
  // as that explicitly configured, ACL-checked sync actor.
  assertDocumentProvisioner(actorUserId);
  const professor = getProfessor(professorId);
  const existing = getBinding(professorId);
  if (existing) {
    const resolved = currentBoundPage(professorId);
    db.transaction(() => reconcileDocumentEditors(professor, resolved.page)).immediate();
    broadcastPageMetaChange(resolved.page.id);
    return { documentId: resolved.page.id };
  }

  const { professorSpaceId } = getResearchDocumentConfig();
  if (!professorSpaceId) {
    throw new ResearchSpaceError(
      'DOCUMENT_PERMISSION_SYNC_FAILED',
      '缺少 RESEARCH_PROFESSOR_SPACE_ID 配置',
    );
  }
  const space = assertSharedProfessorSpace(professorSpaceId);
  if (!canCreateInSpace(space, actorUserId)) {
    throw new ResearchSpaceError(
      'DOCUMENT_PERMISSION_SYNC_FAILED',
      '科研管理员没有在导师共享空间建页的权限',
    );
  }

  const template = professorTemplate(professor.name);
  let createdPage: Page | undefined;
  try {
    createdPage = db.transaction(() => {
      const winner = getBinding(professorId);
      if (winner) return undefined;
      const page = createPageRecord({
        actorUserId,
        spaceId: professorSpaceId,
        title: professor.name,
        visibility: 'public',
        allowedUserIds: [],
        allowedTeams: [],
        editorUserIds: eligibleEditorIds(professor),
        content: template.content,
        editorMode: 'block',
        collabMode: 'normal',
        pageType: 'universal',
        pageConfig: template.pageConfig,
        allowAllEdit: false,
        published: true,
      });
      const now = nowIso();
      db.prepare(
        `INSERT INTO research_professor_document_bindings
          (professor_id, document_id, status, created_at, updated_at, created_by, updated_by)
         VALUES (?, ?, 'active', ?, ?, ?, ?)`,
      ).run(professorId, page.id, now, now, actorUserId, actorUserId);
      const insertSection = db.prepare(
        `INSERT INTO research_managed_sections
          (id, professor_id, document_id, section_key, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      insertSection.run(`managed-${nanoid(8)}`, professorId, page.id, 'recruitments', now, now);
      insertSection.run(`managed-${nanoid(8)}`, professorId, page.id, 'projects', now, now);
      reconcileDocumentEditors(professor, page);
      return page;
    }).immediate();
  } catch (error) {
    if (!(error instanceof Error) || !/UNIQUE constraint failed/.test(error.message)) throw error;
  }

  if (createdPage) {
    finalizeCreatedPage(createdPage);
    broadcastPageMetaChange(createdPage.id);
    return { documentId: createdPage.id };
  }
  const winner = getBinding(professorId);
  if (!winner) {
    throw new ResearchSpaceError('DOCUMENT_BINDING_CONFLICT', '导师文档并发创建失败');
  }
  return { documentId: currentBoundPage(professorId).page.id };
}

export const createProfessorDocument = getOrCreateProfessorDocument;

export function grantProfessorEditor(
  professorId: string,
  professorUserId: string,
  actorUserId: string,
): void {
  assertResearchAdmin(actorUserId);
  const professor = getProfessor(professorId);
  if (professor.user_id !== professorUserId) {
    throw new ResearchSpaceError('FORBIDDEN', '只能授权当前导师绑定的用户');
  }
  const { page } = currentBoundPage(professorId);
  db.transaction(() => reconcileDocumentEditors(professor, page)).immediate();
  broadcastPageMetaChange(page.id);
}

export function revokeProfessorEditor(
  professorId: string,
  professorUserId: string,
  actorUserId: string,
): void {
  assertResearchAdmin(actorUserId);
  const professor = getProfessor(professorId);
  if (professor.user_id === professorUserId) {
    throw new ResearchSpaceError('FORBIDDEN', '导师账号仍与该导师绑定，不能撤销其文档编辑权');
  }
  const { page } = currentBoundPage(professorId);
  db.prepare('DELETE FROM page_editors WHERE page_id = ? AND user_id = ?')
    .run(page.id, professorUserId);
  broadcastPageMetaChange(page.id);
}

/** Validate the narrow manager capability and binding without mutating its status. */
export function assertProfessorDocumentReconciliationAllowed(
  professorId: string,
  actorUserId: string,
): Page | null {
  assertProfessorManager(actorUserId);
  getProfessor(professorId);
  const binding = getBinding(professorId);
  if (!binding) return null;
  const row = getPageRow(binding.document_id);
  if (!row) throw new ResearchSpaceError('DOCUMENT_PERMISSION_SYNC_FAILED', '绑定文档不存在');
  const page = mapPage(row);
  validateProfessorPage(page);
  return page;
}

/** Reconcile only the currently bound document; managers do not become editors. */
export function reconcileProfessorDocumentEditors(
  professorId: string,
  actorUserId: string,
  options: { broadcast?: boolean } = {},
): string | null {
  const page = assertProfessorDocumentReconciliationAllowed(professorId, actorUserId);
  if (!page) return null;
  const professor = getProfessor(professorId);
  db.transaction(() => reconcileDocumentEditors(professor, page)).immediate();
  if (options.broadcast !== false) broadcastPageMetaChange(page.id);
  return page.id;
}

export function reconcileResearchAdminEditors(actorUserId: string): void {
  assertResearchAdmin(actorUserId);
  const rows = db.prepare(
    `SELECT b.professor_id, b.document_id
       FROM research_professor_document_bindings b
       JOIN pages p ON p.id = b.document_id`,
  ).all() as Array<{ professor_id: string; document_id: string }>;
  db.transaction(() => {
    for (const row of rows) {
      const professor = getProfessor(row.professor_id);
      const pageRow = getPageRow(row.document_id);
      if (!pageRow) continue;
      reconcileDocumentEditors(professor, mapPage(pageRow));
    }
  }).immediate();
  for (const row of rows) broadcastPageMetaChange(row.document_id);
}

export function listResearchSpaceAdmins(): Array<{
  userId: string;
  name: string;
  addedBy: string | null;
  createdAt: string;
}> {
  const rows = db.prepare(
    `SELECT a.user_id, u.name, a.added_by, a.created_at
       FROM research_space_admins a JOIN users u ON u.id = a.user_id
      ORDER BY a.created_at, a.user_id`,
  ).all() as Array<{
    user_id: string;
    name: string;
    added_by: string | null;
    created_at: string;
  }>;
  return rows.map((row) => ({
    userId: row.user_id,
    name: row.name,
    addedBy: row.added_by,
    createdAt: row.created_at,
  }));
}

export function addResearchSpaceAdmin(
  userId: string,
  actorUserId: string,
): void {
  assertResearchAdmin(actorUserId);
  if (!getUserById(userId)) throw new ResearchSpaceError('NOT_FOUND', '用户不存在');
  const rows = db.prepare(
    'SELECT professor_id, document_id FROM research_professor_document_bindings',
  ).all() as Array<{ professor_id: string; document_id: string }>;
  db.transaction(() => {
    db.prepare(
      `INSERT OR IGNORE INTO research_space_admins (user_id, added_by, created_at)
       VALUES (?, ?, ?)`,
    ).run(userId, actorUserId, nowIso());
    db.prepare("INSERT OR IGNORE INTO research_space_role_memberships(user_id,role,added_by,created_at) VALUES(?,'research_admin',?,?)").run(userId,actorUserId,nowIso());
    for (const row of rows) {
      const pageRow = getPageRow(row.document_id);
      if (pageRow) reconcileDocumentEditors(getProfessor(row.professor_id), mapPage(pageRow));
    }
  }).immediate();
  for (const row of rows) broadcastPageMetaChange(row.document_id);
}

/** First-admin bootstrap primitive; the route enforces platform-admin identity and one-time eligibility. */
export function bootstrapResearchSpaceAdmin(userId: string): void {
  if (!getUserById(userId)) throw new ResearchSpaceError('NOT_FOUND', 'User not found');
  const count = (db.prepare("SELECT COUNT(*) AS count FROM (SELECT user_id FROM research_space_admins UNION SELECT user_id FROM research_space_role_memberships WHERE role='research_admin')").get() as { count: number }).count;
  if (count) throw new ResearchSpaceError('INVALID_TRANSITION', 'Research admin is already initialized');
  const rows = db.prepare('SELECT professor_id, document_id FROM research_professor_document_bindings').all() as Array<{ professor_id: string; document_id: string }>;
  db.transaction(() => {
    db.prepare("INSERT INTO research_space_role_memberships(user_id,role,added_by,created_at) VALUES(?,'research_admin',?,?)").run(userId,userId,nowIso());
    db.prepare('INSERT INTO research_space_admins(user_id,added_by,created_at) VALUES(?,?,?)').run(userId,userId,nowIso());
    for (const row of rows) {
      const pageRow=getPageRow(row.document_id);
      if(pageRow) reconcileDocumentEditors(getProfessor(row.professor_id),mapPage(pageRow));
    }
  }).immediate();
  for(const row of rows) broadcastPageMetaChange(row.document_id);
}

export function removeResearchSpaceAdmin(
  userId: string,
  actorUserId: string,
): void {
  assertResearchAdmin(actorUserId);
  const exists = isResearchSpaceAdmin(userId);
  if (!exists) throw new ResearchSpaceError('NOT_FOUND', '科研空间管理员不存在');
  const count = (db.prepare("SELECT COUNT(*) AS count FROM (SELECT user_id FROM research_space_admins UNION SELECT user_id FROM research_space_role_memberships WHERE role='research_admin')").get() as {
    count: number;
  }).count;
  if (count <= 1) {
    throw new ResearchSpaceError('INVALID_TRANSITION', '至少保留一名科研空间管理员');
  }
  const rows = db.prepare(
    'SELECT professor_id, document_id FROM research_professor_document_bindings',
  ).all() as Array<{ professor_id: string; document_id: string }>;
  db.transaction(() => {
    db.prepare('DELETE FROM research_space_admins WHERE user_id = ?').run(userId);
    db.prepare("DELETE FROM research_space_role_memberships WHERE user_id=? AND role='research_admin'").run(userId);
    for (const row of rows) {
      const pageRow = getPageRow(row.document_id);
      if (pageRow) reconcileDocumentEditors(getProfessor(row.professor_id), mapPage(pageRow));
    }
  }).immediate();
  for (const row of rows) broadcastPageMetaChange(row.document_id);
}

export async function updateTitle(
  professorId: string,
  title: string,
  actorUserId: string,
): Promise<void> {
  const nextTitle = title.trim();
  if (!nextTitle) throw validationError('文档标题不能为空');
  const { page } = currentBoundPage(professorId);
  const space = mapSpace(getSpaceRow(page.spaceId)!);
  if (!canEditPage(page, space, actorUserId)) {
    throw new ResearchSpaceError('FORBIDDEN', '无权修改导师文档标题');
  }
  const edit = getPageEditInfo(page.id, actorUserId);
  const result = await savePageWithMerge({
    pageId: page.id,
    userId: actorUserId,
    baseRevNo: edit.baseRevNo,
    draftContent: edit.content,
    title: nextTitle,
    pageType: 'universal',
    pageConfig: edit.pageConfig,
  });
  if (result.code === 409) {
    throw new ResearchSpaceError('VERSION_CONFLICT', result.msg);
  }
}

function sourceKey(block: Pick<ManagedSectionBlockInput, 'sourceType' | 'sourceId'>): string {
  return `${block.sourceType}:${block.sourceId}`;
}

function normalizeSourcePart(value: string, field: string): string {
  const normalized = value.trim();
  if (!normalized || normalized.length > 200) {
    throw validationError(`${field} 必须是 1～200 字符的稳定标识`);
  }
  return normalized;
}

function normalizeMark(value: unknown): NonNullable<ManagedNode['marks']>[number] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw validationError('managed block mark 非法');
  }
  const raw = value as { type?: unknown; attrs?: unknown };
  if (!['bold', 'italic', 'strike', 'code', 'link'].includes(String(raw.type))) {
    throw validationError(`managed block 不支持 mark：${String(raw.type)}`);
  }
  if (raw.type !== 'link') return { type: String(raw.type) };
  const href = (raw.attrs as { href?: unknown } | undefined)?.href;
  if (typeof href !== 'string' || !isSafeLink(href)) {
    throw validationError('managed block link href 非法');
  }
  return { type: 'link', attrs: { href } };
}

function isSafeLink(href: string): boolean {
  return /^https?:\/\//i.test(href) || (/^\/(?!\/)/.test(href) && !href.includes('\\'));
}

function normalizeManagedNode(value: unknown, depth = 0): ManagedNode {
  if (depth > 8 || !value || typeof value !== 'object' || Array.isArray(value)) {
    throw validationError('managed block 节点结构非法');
  }
  const raw = value as {
    type?: unknown;
    attrs?: unknown;
    marks?: unknown;
    text?: unknown;
    content?: unknown;
  };
  const type = String(raw.type ?? '');
  const allowed = new Set([
    'heading', 'paragraph', 'bulletList', 'orderedList', 'listItem', 'text', 'hardBreak',
  ]);
  if (!allowed.has(type)) throw validationError(`managed block 不支持节点：${type || '(empty)'}`);

  const node: ManagedNode = { type };
  if (type === 'text') {
    if (typeof raw.text !== 'string') throw validationError('text 节点缺少文本');
    node.text = raw.text;
    if (raw.marks !== undefined) {
      if (!Array.isArray(raw.marks)) throw validationError('text marks 必须是数组');
      node.marks = raw.marks.map(normalizeMark);
    }
    return node;
  }
  if (type === 'hardBreak') return node;

  if (type === 'heading') {
    const level = Number((raw.attrs as { level?: unknown } | undefined)?.level);
    if (!Number.isInteger(level) || level < 3 || level > 6) {
      throw validationError('managed block heading 只能使用 level 3～6');
    }
    node.attrs = { level };
  }
  if (type === 'orderedList') {
    const start = Number((raw.attrs as { start?: unknown } | undefined)?.start ?? 1);
    if (!Number.isInteger(start) || start < 1) throw validationError('orderedList start 非法');
    node.attrs = { start };
  }
  if (raw.content !== undefined) {
    if (!Array.isArray(raw.content)) throw validationError(`${type}.content 必须是数组`);
    node.content = raw.content.map((child) => normalizeManagedNode(child, depth + 1));
  }
  const childTypes = (node.content ?? []).map((child) => child.type);
  if (
    (type === 'heading' || type === 'paragraph') &&
    childTypes.some((childType) => childType !== 'text' && childType !== 'hardBreak')
  ) {
    throw validationError(`${type} 只能包含 text/hardBreak`);
  }
  if (
    (type === 'bulletList' || type === 'orderedList') &&
    childTypes.some((childType) => childType !== 'listItem')
  ) {
    throw validationError(`${type} 只能包含 listItem`);
  }
  if (
    type === 'listItem' &&
    childTypes.some((childType) =>
      childType !== 'paragraph' && childType !== 'bulletList' && childType !== 'orderedList',
    )
  ) {
    throw validationError('listItem 只能包含 paragraph/list');
  }
  return node;
}

function normalizeBlocks(blocks: ManagedSectionBlockInput[]): Array<{
  sourceType: string;
  sourceId: string;
  sourceVersion: number | null;
  nodes: ManagedNode[];
}> {
  if (!Array.isArray(blocks)) throw validationError('blocks 必须是数组');
  const seen = new Set<string>();
  return blocks.map((block) => {
    const sourceType = normalizeSourcePart(block.sourceType, 'sourceType');
    const sourceId = normalizeSourcePart(block.sourceId, 'sourceId');
    const key = sourceKey({ sourceType, sourceId });
    if (seen.has(key)) throw validationError(`managed block source 重复：${key}`);
    seen.add(key);
    const sourceVersion = block.sourceVersion ?? null;
    if (sourceVersion !== null && (!Number.isSafeInteger(sourceVersion) || sourceVersion < 1)) {
      throw validationError(`managed block sourceVersion 非法：${key}`);
    }
    if (!Array.isArray(block.nodes) || block.nodes.length === 0) {
      throw validationError(`managed block nodes 不能为空：${key}`);
    }
    const nodes = block.nodes.map((node) => normalizeManagedNode(node));
    if (nodes.some((node) => node.type === 'text' || node.type === 'hardBreak' || node.type === 'listItem')) {
      throw validationError(`managed block 顶层节点非法：${key}`);
    }
    return {
      sourceType,
      sourceId,
      sourceVersion,
      nodes,
    };
  });
}

function textOf(node: ManagedNode): string {
  if (node.type === 'text') return node.text ?? '';
  return (node.content ?? []).map(textOf).join('');
}

function patchDocSection(
  docValue: unknown,
  heading: string,
  replacement: ManagedNode[],
): { doc: Record<string, unknown>; before: ManagedNode[] } {
  if (!docValue || typeof docValue !== 'object' || Array.isArray(docValue)) {
    throw managedBoundaryError('pageConfig.doc 不存在');
  }
  const doc = structuredClone(docValue) as { type?: unknown; content?: unknown };
  if (doc.type !== 'doc' || !Array.isArray(doc.content)) {
    throw managedBoundaryError('pageConfig.doc 不是合法 doc');
  }
  const content = doc.content as ManagedNode[];
  const matches = content
    .map((node, index) => ({ node, index }))
    .filter(({ node }) =>
      node?.type === 'heading' && Number(node.attrs?.level) === 2 && textOf(node).trim() === heading,
    );
  if (matches.length !== 1) {
    throw managedBoundaryError(`保留标题“${heading}”必须恰好出现一次`);
  }
  const start = matches[0].index + 1;
  let end = content.length;
  for (let index = start; index < content.length; index += 1) {
    const node = content[index];
    if (node?.type === 'heading' && Number(node.attrs?.level) <= 2) {
      end = index;
      break;
    }
  }
  const before = content.slice(start, end);
  doc.content = [...content.slice(0, start), ...replacement, ...content.slice(end)];
  return { doc: doc as Record<string, unknown>, before };
}

function patchOptionalProjectsDocSection(
  docValue: unknown,
  replacement: ManagedNode[],
): { doc: Record<string, unknown>; before: ManagedNode[] } {
  if (!docValue || typeof docValue !== 'object' || Array.isArray(docValue)) {
    throw managedBoundaryError('pageConfig.doc 不存在');
  }
  const doc = structuredClone(docValue) as { type?: unknown; content?: unknown };
  if (doc.type !== 'doc' || !Array.isArray(doc.content)) {
    throw managedBoundaryError('pageConfig.doc 不是合法 doc');
  }
  const content = doc.content as ManagedNode[];
  const matches = content.map((node, index) => ({ node, index })).filter(({ node }) =>
    node?.type === 'heading' && Number(node.attrs?.level) === 2
      && [SECTION_HEADINGS.projects, LEGACY_PROJECTS_HEADING].includes(textOf(node).trim()),
  );
  if (matches.length > 1) throw managedBoundaryError('开放项目 managed section 出现重复标题');
  if (!matches.length) {
    if (!replacement.length) return { doc: doc as Record<string, unknown>, before: [] };
    const contactIndex = content.findIndex((node) => node?.type === 'heading' && Number(node.attrs?.level) === 2 && textOf(node).trim() === '联系方式');
    const insertAt = contactIndex >= 0 ? contactIndex : content.length;
    const headingNode: ManagedNode = { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: SECTION_HEADINGS.projects }] };
    doc.content = [...content.slice(0, insertAt), headingNode, ...replacement, ...content.slice(insertAt)];
    return { doc: doc as Record<string, unknown>, before: [] };
  }
  const headingIndex = matches[0].index;
  const start = headingIndex + 1;
  let end = content.length;
  for (let index = start; index < content.length; index += 1) {
    const node = content[index];
    if (node?.type === 'heading' && Number(node.attrs?.level) <= 2) { end = index; break; }
  }
  const before = content.slice(start, end);
  doc.content = replacement.length
    ? [...content.slice(0, headingIndex), { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: SECTION_HEADINGS.projects }] }, ...replacement, ...content.slice(end)]
    : [...content.slice(0, headingIndex), ...content.slice(end)];
  return { doc: doc as Record<string, unknown>, before };
}

function managedBoundaryError(message: string): ResearchSpaceError {
  return new ResearchSpaceError('SYNC_FAILED', message, {
    details: { reason: 'MANAGED_SECTION_BOUNDARY_INVALID' },
  });
}

function renderInline(node: ManagedNode): string {
  if (node.type === 'hardBreak') return '  \n';
  let text = node.type === 'text'
    ? (node.text ?? '').replace(/([\\`*_[\]<>])/g, '\\$1')
    : (node.content ?? []).map(renderInline).join('');
  for (const mark of node.marks ?? []) {
    if (mark.type === 'bold') text = `**${text}**`;
    else if (mark.type === 'italic') text = `*${text}*`;
    else if (mark.type === 'strike') text = `~~${text}~~`;
    else if (mark.type === 'code') text = `\`${text.replace(/`/g, '\\`')}\``;
    else if (mark.type === 'link') text = `[${text}](${String(mark.attrs?.href ?? '')})`;
  }
  return text;
}

function renderListItem(node: ManagedNode, marker: string): string {
  const children = node.content ?? [];
  const rendered = children.map(renderManagedNode).filter(Boolean);
  if (!rendered.length) return `${marker} `;
  const [first, ...rest] = rendered;
  return `${marker} ${first.replace(/\n/g, '\n  ')}${rest.length ? `\n  ${rest.join('\n  ')}` : ''}`;
}

function renderManagedNode(node: ManagedNode): string {
  if (node.type === 'heading') {
    return `${'#'.repeat(Number(node.attrs?.level ?? 3))} ${(node.content ?? []).map(renderInline).join('')}`;
  }
  if (node.type === 'paragraph') return (node.content ?? []).map(renderInline).join('');
  if (node.type === 'bulletList') {
    return (node.content ?? []).map((item) => renderListItem(item, '-')).join('\n');
  }
  if (node.type === 'orderedList') {
    const start = Number(node.attrs?.start ?? 1);
    return (node.content ?? []).map((item, index) => renderListItem(item, `${start + index}.`)).join('\n');
  }
  if (node.type === 'listItem') return renderListItem(node, '-');
  return renderInline(node);
}

function renderManagedNodes(nodes: ManagedNode[]): string {
  return nodes.map(renderManagedNode).filter((part) => part !== '').join('\n\n');
}

function patchMarkdownSection(markdown: string, heading: string, replacement: string): string {
  const hadTrailingNewline = markdown.endsWith('\n');
  const lines = markdown.split('\n');
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const headingPattern = new RegExp(`^##\\s+${escaped}\\s*$`);
  const matches = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => headingPattern.test(line));
  if (matches.length !== 1) {
    throw managedBoundaryError(`Markdown 保留标题“${heading}”必须恰好出现一次`);
  }
  const start = matches[0].index + 1;
  let end = lines.length;
  for (let index = start; index < lines.length; index += 1) {
    if (/^#{1,2}\s+/.test(lines[index])) {
      end = index;
      break;
    }
  }
  const replacementLines = replacement ? ['', ...replacement.split('\n'), ''] : ['', '暂无公开信息', ''];
  // Blank-line runs outside the reserved range are manual content. Avoid a
  // whole-document whitespace normalization while patching one managed range.
  const next = [...lines.slice(0, start), ...replacementLines, ...lines.slice(end)]
    .join('\n');
  return hadTrailingNewline && !next.endsWith('\n') ? `${next}\n` : next;
}

function patchOptionalProjectsMarkdownSection(markdown: string, replacement: string): string {
  const hadTrailingNewline = markdown.endsWith('\n');
  const lines = markdown.split('\n');
  const matches = lines.map((line, index) => ({ line, index })).filter(({ line }) =>
    /^##\s+开放项目\s*$/.test(line) || /^##\s+项目与竞赛动态\s*$/.test(line),
  );
  if (matches.length > 1) throw managedBoundaryError('Markdown 开放项目 managed section 出现重复标题');
  if (!matches.length) {
    if (!replacement) return markdown;
    const contactIndex = lines.findIndex((line) => /^##\s+联系方式\s*$/.test(line));
    const insertAt = contactIndex >= 0 ? contactIndex : lines.length;
    const inserted = [...lines.slice(0, insertAt), '## 开放项目', '', ...replacement.split('\n'), '', ...lines.slice(insertAt)].join('\n');
    return hadTrailingNewline && !inserted.endsWith('\n') ? `${inserted}\n` : inserted;
  }
  const headingIndex = matches[0].index;
  let end = lines.length;
  for (let index = headingIndex + 1; index < lines.length; index += 1) {
    if (/^#{1,2}\s+/.test(lines[index])) { end = index; break; }
  }
  const nextLines = replacement
    ? [...lines.slice(0, headingIndex), '## 开放项目', '', ...replacement.split('\n'), '', ...lines.slice(end)]
    : [...lines.slice(0, headingIndex), ...lines.slice(end)];
  const next = nextLines.join('\n');
  return hadTrailingNewline && !next.endsWith('\n') ? `${next}\n` : next;
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, child]) => `${JSON.stringify(key)}:${stableStringify(child)}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

function hashNodes(nodes: ManagedNode[]): string {
  return createHash('sha256').update(stableStringify(nodes)).digest('hex');
}

function readManagedConfig(config: Record<string, unknown>): ManagedSectionsConfig {
  const value = config.researchManagedSections;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { version: 1, sections: {} };
  }
  const sections = (value as { sections?: unknown }).sections;
  return {
    version: 1,
    sections: sections && typeof sections === 'object' && !Array.isArray(sections)
      ? structuredClone(sections) as ManagedSectionsConfig['sections']
      : {},
  };
}

function upsertManagedSectionMetadata(
  professorId: string,
  documentId: string,
  sectionKey: ManagedSectionKey,
  renderHash: string,
  sourceWatermark: string | null | undefined,
  synced: boolean,
): void {
  const now = nowIso();
  db.prepare(
    `INSERT INTO research_managed_sections
      (id, professor_id, document_id, section_key, last_render_hash,
       last_source_watermark, last_synced_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(professor_id, section_key) DO UPDATE SET
       document_id = excluded.document_id,
       last_render_hash = excluded.last_render_hash,
       last_source_watermark = excluded.last_source_watermark,
       last_synced_at = excluded.last_synced_at,
       updated_at = excluded.updated_at`,
  ).run(
    `managed-${nanoid(8)}`,
    professorId,
    documentId,
    sectionKey,
    renderHash,
    sourceWatermark ?? null,
    synced ? now : null,
    now,
    now,
  );
}

export async function replaceManagedSection(
  input: ReplaceManagedSectionInput,
): Promise<ReplaceManagedSectionResult> {
  if (!(input.sectionKey in SECTION_HEADINGS)) throw validationError('无效的 managed sectionKey');
  const configuredSyncActor = getResearchDocumentConfig().syncActorUserId;
  if (!configuredSyncActor || input.actorUserId !== configuredSyncActor) {
    throw new ResearchSpaceError('FORBIDDEN', 'managed section 只能由配置的 sync actor 更新');
  }
  const blocks = normalizeBlocks(input.blocks);
  const replacement = blocks.length
    ? blocks.flatMap((block) => block.nodes)
    : input.sectionKey === 'projects'
      ? []
      : [{ type: 'paragraph', content: [{ type: 'text', text: '暂无公开信息' }] } satisfies ManagedNode];
  const renderHash = hashNodes(replacement);
  const sourceKeys = blocks.map(sourceKey);
  const { page } = currentBoundPage(input.professorId);
  const space = mapSpace(getSpaceRow(page.spaceId)!);
  if (!canEditPage(page, space, input.actorUserId)) {
    throw new ResearchSpaceError('FORBIDDEN', 'sync actor 没有目标导师文档编辑权限');
  }

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const edit = getPageEditInfo(page.id, input.actorUserId);
      const config = structuredClone(edit.pageConfig) as Record<string, unknown>;
      const heading = SECTION_HEADINGS[input.sectionKey];
      const patched = input.sectionKey === 'projects'
        ? patchOptionalProjectsDocSection(config.doc, replacement)
        : patchDocSection(config.doc, heading, replacement);
      const beforeHash = hashNodes(patched.before);
      const managedConfig = readManagedConfig(config);
      const currentMeta = managedConfig.sections[input.sectionKey];
      const sameSources = stableStringify(currentMeta?.blocks ?? []) === stableStringify(
        blocks.reduce<ManagedSectionMetadata['blocks']>((items, block) => {
          const startNode = items.reduce((total, item) => total + item.nodeCount, 0);
          items.push({
            sourceType: block.sourceType,
            sourceId: block.sourceId,
            sourceVersion: block.sourceVersion,
            startNode,
            nodeCount: block.nodes.length,
          });
          return items;
        }, []),
      );
      if (beforeHash === renderHash && currentMeta?.renderHash === renderHash && sameSources) {
        upsertManagedSectionMetadata(
          input.professorId,
          page.id,
          input.sectionKey,
          renderHash,
          input.sourceWatermark,
          true,
        );
        return {
          status: 'skipped', professorId: input.professorId, documentId: page.id,
          sectionKey: input.sectionKey, renderHash, sourceKeys,
        };
      }

      const metadataBlocks: ManagedSectionMetadata['blocks'] = [];
      let offset = 0;
      for (const block of blocks) {
        metadataBlocks.push({
          sourceType: block.sourceType,
          sourceId: block.sourceId,
          sourceVersion: block.sourceVersion,
          startNode: offset,
          nodeCount: block.nodes.length,
        });
        offset += block.nodes.length;
      }
      managedConfig.sections[input.sectionKey] = {
        heading,
        renderHash,
        blocks: metadataBlocks,
      };
      config.doc = patched.doc;
      config.researchManagedSections = managedConfig;
      const managedMarkdown = renderManagedNodes(replacement);
      const draftContent = input.sectionKey === 'projects'
        ? patchOptionalProjectsMarkdownSection(edit.content, managedMarkdown)
        : patchMarkdownSection(edit.content, heading, managedMarkdown);

      const saved = await savePageWithMerge({
        pageId: page.id,
        userId: input.actorUserId,
        baseRevNo: edit.baseRevNo,
        draftContent,
        pageType: 'universal',
        editorMode: 'block',
        pageConfig: config,
      });
      if (saved.code === 409) continue;
      upsertManagedSectionMetadata(
        input.professorId,
        page.id,
        input.sectionKey,
        renderHash,
        input.sourceWatermark,
        true,
      );
      return {
        status: 'updated', professorId: input.professorId, documentId: page.id,
        sectionKey: input.sectionKey, renderHash, sourceKeys, newRevNo: saved.newRevNo,
      };
    } catch (error) {
      if (error instanceof ResearchSpaceError) throw error;
      const status = (error as Error & { status?: number }).status;
      if (status === 409 && attempt < 2) continue;
      if (status === 403) {
        throw new ResearchSpaceError('FORBIDDEN', 'sync actor 没有目标导师文档编辑权限', {
          cause: error,
        });
      }
      if (status === 409) {
        throw new ResearchSpaceError('VERSION_CONFLICT', 'managed section 更新发生版本冲突', {
          cause: error,
        });
      }
      throw new ResearchSpaceError('SYNC_FAILED', 'managed section 更新失败', { cause: error });
    }
  }
  throw new ResearchSpaceError('VERSION_CONFLICT', 'managed section 更新发生版本冲突');
}

export interface UniversalDocumentAdapter {
  getProfessorDocument: typeof getProfessorDocument;
  getOrCreateProfessorDocument: typeof getOrCreateProfessorDocument;
  resolveProfessorDocumentUrl: typeof resolveProfessorDocumentUrl;
  bindProfessorDocument: typeof bindProfessorDocument;
  grantProfessorEditor: typeof grantProfessorEditor;
  revokeProfessorEditor: typeof revokeProfessorEditor;
  reconcileProfessorDocumentEditors: typeof reconcileProfessorDocumentEditors;
  reconcileResearchAdminEditors: typeof reconcileResearchAdminEditors;
  updateTitle: typeof updateTitle;
  replaceManagedSection: typeof replaceManagedSection;
}

export const universalDocumentAdapter: UniversalDocumentAdapter = {
  getProfessorDocument,
  getOrCreateProfessorDocument,
  resolveProfessorDocumentUrl,
  bindProfessorDocument,
  grantProfessorEditor,
  revokeProfessorEditor,
  reconcileProfessorDocumentEditors,
  reconcileResearchAdminEditors,
  updateTitle,
  replaceManagedSection,
};
