import type Database from 'better-sqlite3';
import { createHash, randomInt } from 'node:crypto';
import { nanoid } from 'nanoid';
import {
  displayAnswer,
  fail,
  normalizeAnswers,
  normalizeQuestions,
  normalizeSettings,
  optionalText,
  text,
  type Answers,
  type AnswerValue,
  type AttachmentAnswer,
  type FormQuestion,
  type FormSettings,
} from './contracts.js';
import { FORM_TEMPLATES, templateMode, templateQuestions } from './templates.js';
import { createXlsx, readTable } from './xlsx.js';

type Row = Record<string, any>;
type Actor = { id: string; organizationId?: string };
type ResponseQuery = { q?: string; fieldId?: string; value?: string; sort?: string; order?: string; ids?: string };
type FormPermissions = { export: boolean; attachments: boolean; manageFields: boolean; questionIds: string[] | null; managementFieldIds: string[] | null };

/** 表单提交成功事件：business 关联的业务方（如竞赛组队）据此登记申请。 */
export type FormSubmittedEvent = {
  formId: string;
  formTitle: string;
  businessType: string;
  businessId: string;
  responseId: string;
  submitterId: string | null;
  applicantName: string;
};

export function hashFormToken(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function json<T>(value: string, fallback: T): T {
  try { return JSON.parse(value) as T; } catch { return fallback; }
}

function now(): string { return new Date().toISOString(); }

export class FormService {
  constructor(readonly db: Database.Database, private hooks: { onSubmitted?: (event: FormSubmittedEvent) => void } = {}) {}

  templates() { return FORM_TEMPLATES; }

  private form(id: string): Row {
    const row = this.db.prepare('SELECT * FROM form_forms WHERE id=? AND archived=0').get(id) as Row | undefined;
    if (!row) fail(404, '表单不存在');
    return row;
  }

  private owner(id: string, actorId: string): Row {
    const row = this.form(id);
    if (row.owner_id !== actorId) fail(403, '只有创建者可以执行此操作');
    return row;
  }

  private permissions(formId: string, actorId: string): FormPermissions {
    const form = this.form(formId);
    if (form.owner_id === actorId) return { export: true, attachments: true, manageFields: true, questionIds: null, managementFieldIds: null };
    const row = this.db.prepare('SELECT permissions_json FROM form_collaborators WHERE form_id=? AND user_id=?').get(formId, actorId) as Row | undefined;
    if (!row) fail(403, '你没有查看或管理该表单的权限');
    const value = json<Partial<FormPermissions>>(row.permissions_json, {});
    return {
      export: value.export ?? true,
      attachments: value.attachments ?? true,
      manageFields: value.manageFields ?? true,
      questionIds: Array.isArray(value.questionIds) ? value.questionIds : null,
      managementFieldIds: Array.isArray(value.managementFieldIds) ? value.managementFieldIds : null,
    };
  }

  private manager(id: string, actorId: string, capability?: 'export' | 'attachments' | 'manageFields'): Row {
    const row = this.form(id);
    const permissions = this.permissions(id, actorId);
    if (capability && !permissions[capability]) fail(403, '你没有执行此操作的权限');
    return row;
  }

  private accessibleFields(formId: string, actorId: string) {
    const permissions = this.permissions(formId, actorId);
    const fields = this.managementFields(formId).filter((field) => !permissions.managementFieldIds || permissions.managementFieldIds.includes(field.id));
    return { fields, permissions };
  }

  private settings(row: Row): FormSettings {
    const value = json<Partial<FormSettings>>(row.settings, {});
    return {
      successMessage: value.successMessage ?? '提交成功，感谢你的填写！',
      deadline: value.deadline ?? null,
      identityMode: value.identityMode ?? (value.realNameQuestionId || value.studentIdQuestionId ? 'identified' : 'anonymous'),
      realNameQuestionId: value.realNameQuestionId ?? '',
      studentIdQuestionId: value.studentIdQuestionId ?? '',
    };
  }

  private questions(row: Row): FormQuestion[] { return json<FormQuestion[]>(row.draft_schema, []); }

  private versionSettings(version: Row): FormSettings {
    return this.settings({ settings: version.settings_json });
  }

  private publishedSettings(form: Row): FormSettings {
    const version = this.db.prepare('SELECT * FROM form_versions WHERE form_id=? AND version=?').get(form.id, form.published_version) as Row;
    return this.versionSettings(version);
  }

  private responseQuestions(formId: string, responses: Row[]): FormQuestion[] {
    const versionIds = new Set<string>(responses.map((response) => response.version_id));
    const latest = this.db.prepare('SELECT id FROM form_versions WHERE form_id=? ORDER BY version DESC LIMIT 1').get(formId) as Row | undefined;
    if (latest) versionIds.add(latest.id);
    const merged = new Map<string, FormQuestion>();
    if (!versionIds.size) return [];
    const versions = this.db.prepare(`SELECT * FROM form_versions WHERE id IN (${[...versionIds].map(() => '?').join(',')}) ORDER BY version`).all(...versionIds) as Row[];
    for (const version of versions) {
      for (const question of json<FormQuestion[]>(version.schema_json, [])) {
        const previous = merged.get(question.id);
        merged.set(question.id, { ...question, options: [...new Set([...(previous?.options ?? []), ...question.options])] });
      }
    }
    return [...merged.values()];
  }

  private userName(id: string | null | undefined): string {
    if (!id) return '系统';
    return (this.db.prepare('SELECT name FROM users WHERE id=?').get(id) as Row | undefined)?.name ?? '未知用户';
  }

  private requireOrgUser(actor: Actor, userId: string, organizationId: string): void {
    if (actor.organizationId && actor.organizationId !== organizationId) fail(403, '表单与当前组织不一致');
    const user = this.db.prepare(`SELECT u.id FROM users u JOIN org_members m ON m.user_id=u.id WHERE u.id=? AND m.org_id=?`).get(userId, organizationId);
    if (!user) fail(400, '所选用户不在表单所属组织中');
  }

  users(actor: Actor, query = '') {
    if (!actor.organizationId) return [];
    const q = `%${query.trim().slice(0, 50)}%`;
    return (this.db.prepare(`SELECT u.id,u.name FROM users u JOIN org_members m ON m.user_id=u.id WHERE m.org_id=? AND u.id<>? AND (u.name LIKE ? OR u.id LIKE ?) ORDER BY u.name LIMIT 50`).all(actor.organizationId, actor.id, q, q) as Row[]).map((row) => ({ id: row.id, name: row.name }));
  }

  list(actor: Actor) {
    const rows = this.db.prepare(`SELECT f.*,
      (SELECT COUNT(*) FROM form_responses r WHERE r.form_id=f.id) AS response_count,
      CASE WHEN f.owner_id=? THEN 'owner' ELSE 'collaborator' END AS access_role
      FROM form_forms f WHERE f.archived=0 AND (f.owner_id=? OR EXISTS(SELECT 1 FROM form_collaborators c WHERE c.form_id=f.id AND c.user_id=?))
      ORDER BY f.updated_at DESC`).all(actor.id, actor.id, actor.id) as Row[];
    return rows.map((row) => this.summary(row));
  }

  private summary(row: Row) {
    return {
      id: row.id, title: row.title, description: row.description, status: row.status, mode: row.mode,
      responseCount: Number(row.response_count ?? 0), createdAt: row.created_at, updatedAt: row.updated_at,
      publishedVersion: Number(row.published_version), shareToken: row.share_token, accessRole: row.access_role ?? 'owner',
      businessType: row.business_type, businessId: row.business_id,
    };
  }

  create(actor: Actor, body: Row) {
    if (!actor.organizationId) fail(403, '请先加入组织');
    const template = optionalText(body.template, '模板', 30) || 'blank';
    if (!FORM_TEMPLATES.some((item) => item.id === template)) fail(400, '模板不存在');
    const id = nanoid(12);
    const timestamp = now();
    const questions = templateQuestions(template);
    const settings: FormSettings = { successMessage: '提交成功，感谢你的填写！', deadline: null, identityMode: template === 'registration' || template === 'approval' ? 'identified' : 'anonymous', realNameQuestionId: '', studentIdQuestionId: '' };
    if (template === 'registration' || template === 'approval') {
      settings.realNameQuestionId = questions[0]?.id ?? '';
      settings.studentIdQuestionId = questions[1]?.id ?? '';
    }
    const businessType = optionalText(body.businessType, '关联业务类型', 50);
    const businessId = optionalText(body.businessId, '关联业务 ID', 100);
    if (Boolean(businessType) !== Boolean(businessId)) fail(400, '关联业务类型和 ID 需要同时填写');
    this.db.prepare(`INSERT INTO form_forms(id,owner_id,organization_id,title,description,status,mode,draft_schema,settings,share_token,business_type,business_id,created_at,updated_at)
      VALUES(?,?,?,?,?,'draft',?,?,?,?,?,?,?,?)`).run(id, actor.id, actor.organizationId, text(body.title || '未命名表单', '表单标题', 200), optionalText(body.description, '表单简介', 2000), templateMode(template), JSON.stringify(questions), JSON.stringify(settings), nanoid(24), businessType, businessId, timestamp, timestamp);
    return this.detail(id, actor.id);
  }

  detail(id: string, actorId: string) {
    const row = this.manager(id, actorId);
    const count = (this.db.prepare('SELECT COUNT(*) count FROM form_responses WHERE form_id=?').get(id) as Row).count;
    const collaborators = (this.db.prepare(`SELECT c.user_id,c.permissions_json,u.name,c.created_at FROM form_collaborators c JOIN users u ON u.id=c.user_id WHERE c.form_id=? ORDER BY c.created_at`).all(id) as Row[]).map((item) => ({ userId: item.user_id, name: item.name, createdAt: item.created_at, permissions: { export: true, attachments: true, manageFields: true, questionIds: null, managementFieldIds: null, ...json(item.permissions_json, {}) } }));
    return {
      ...this.summary({ ...row, response_count: count, access_role: row.owner_id === actorId ? 'owner' : 'collaborator' }),
      questions: this.questions(row), settings: this.settings(row), collaborators,
      approvalNodes: this.approvalNodes(id), canEdit: row.owner_id === actorId,
      permissions: this.permissions(id, actorId), managementFields: this.managementFields(id),
    };
  }

  private approvalNodes(formId: string) {
    return (this.db.prepare(`SELECT n.id,n.name,n.approver_id,n.position,u.name approver_name FROM form_approval_nodes n JOIN users u ON u.id=n.approver_id WHERE n.form_id=? ORDER BY n.position`).all(formId) as Row[]).map((row) => ({ id: row.id, name: row.name, approverId: row.approver_id, approverName: row.approver_name, position: row.position }));
  }

  update(actor: Actor, id: string, body: Row) {
    const row = this.owner(id, actor.id);
    const questions = normalizeQuestions(body.questions);
    const settings = normalizeSettings(body.settings, questions);
    const title = text(body.title, '表单标题', 200);
    const description = optionalText(body.description, '表单简介', 2000);
    const mode = body.mode ?? row.mode;
    if (!['collect', 'manage', 'approval'].includes(mode)) fail(400, '表单模式无效');
    const nodes = body.approvalNodes ?? [];
    if (!Array.isArray(nodes) || nodes.length > 20) fail(400, '审批节点数量无效');
    if (mode === 'approval' && !nodes.length) fail(400, '开启审批后至少需要一个审批节点');
    const normalizedNodes = nodes.map((node: Row, index: number) => {
      const approverId = text(node.approverId, '审批人', 64);
      this.requireOrgUser(actor, approverId, row.organization_id);
      return { id: nanoid(12), name: text(node.name, `第 ${index + 1} 个节点名称`, 100), approverId, position: index };
    });
    const businessType = optionalText(body.businessType, '关联业务类型', 50);
    const businessId = optionalText(body.businessId, '关联业务 ID', 100);
    if (Boolean(businessType) !== Boolean(businessId)) fail(400, '关联业务类型和 ID 需要同时填写');
    this.db.transaction(() => {
      this.db.prepare(`UPDATE form_forms SET title=?,description=?,mode=?,draft_schema=?,settings=?,business_type=?,business_id=?,updated_at=? WHERE id=?`).run(title, description, mode, JSON.stringify(questions), JSON.stringify(settings), businessType, businessId, now(), id);
      this.db.prepare('DELETE FROM form_approval_nodes WHERE form_id=?').run(id);
      const insert = this.db.prepare('INSERT INTO form_approval_nodes(id,form_id,name,approver_id,position) VALUES(?,?,?,?,?)');
      for (const node of normalizedNodes) insert.run(node.id, id, node.name, node.approverId, node.position);
      const upsert = this.db.prepare(`INSERT INTO form_question_library(id,owner_id,source_form_id,question_json,created_at,updated_at) VALUES(?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET question_json=excluded.question_json,source_form_id=excluded.source_form_id,updated_at=excluded.updated_at`);
      for (const question of questions) upsert.run(question.id, actor.id, id, JSON.stringify(question), now(), now());
    })();
    return this.detail(id, actor.id);
  }

  publish(actorId: string, id: string) {
    const row = this.owner(id, actorId);
    const questions = this.questions(row);
    if (!questions.length) fail(400, '至少添加一道题目后才能发布');
    if (row.mode === 'approval' && !this.approvalNodes(id).length) fail(400, '请先配置审批节点');
    const timestamp = now();
    return this.db.transaction(() => {
      const version = Number(row.published_version) + 1;
      const versionId = nanoid(12);
      this.db.prepare('INSERT INTO form_versions(id,form_id,version,schema_json,settings_json,created_by,created_at) VALUES(?,?,?,?,?,?,?)').run(versionId, id, version, row.draft_schema, row.settings, actorId, timestamp);
      this.db.prepare(`UPDATE form_forms SET published_version=?,status='collecting',updated_at=? WHERE id=?`).run(version, timestamp, id);
      return { version, shareToken: row.share_token, status: 'collecting' };
    })();
  }

  setStatus(actorId: string, id: string, status: string) {
    const row = this.owner(id, actorId);
    if (!['collecting', 'paused', 'ended'].includes(status)) fail(400, '状态无效');
    if (!row.published_version) fail(400, '表单尚未发布');
    this.db.prepare('UPDATE form_forms SET status=?,updated_at=? WHERE id=?').run(status, now(), id);
    return { status };
  }

  duplicate(actor: Actor, id: string) {
    const row = this.manager(id, actor.id);
    const timestamp = now();
    const newId = nanoid(12);
    this.db.transaction(() => {
      this.db.prepare(`INSERT INTO form_forms(id,owner_id,organization_id,title,description,status,mode,draft_schema,settings,share_token,business_type,business_id,created_at,updated_at)
        VALUES(?,?,?,?,?,'draft',?,?,?,?,?,?,?,?)`).run(newId, actor.id, row.organization_id, `${row.title}（副本）`, row.description, row.mode, row.draft_schema, row.settings, nanoid(24), row.business_type, row.business_id, timestamp, timestamp);
      const nodes = this.db.prepare('SELECT * FROM form_approval_nodes WHERE form_id=?').all(id) as Row[];
      const insert = this.db.prepare('INSERT INTO form_approval_nodes(id,form_id,name,approver_id,position) VALUES(?,?,?,?,?)');
      for (const node of nodes) insert.run(nanoid(12), newId, node.name, node.approver_id, node.position);
    })();
    return this.detail(newId, actor.id);
  }

  archive(actorId: string, id: string) {
    this.owner(id, actorId);
    this.db.prepare('UPDATE form_forms SET archived=1,updated_at=? WHERE id=?').run(now(), id);
    return { ok: true };
  }

  addCollaborator(actor: Actor, id: string, userId: string) {
    const row = this.owner(id, actor.id);
    this.requireOrgUser(actor, text(userId, '协作管理者', 64), row.organization_id);
    if (userId === row.owner_id) fail(400, '创建者无需添加为协作管理者');
    this.db.prepare('INSERT OR IGNORE INTO form_collaborators(form_id,user_id,created_at) VALUES(?,?,?)').run(id, userId, now());
    return this.detail(id, actor.id).collaborators;
  }

  updateCollaborator(actorId: string, id: string, userId: string, body: Row) {
    this.owner(id, actorId);
    if (!this.db.prepare('SELECT 1 FROM form_collaborators WHERE form_id=? AND user_id=?').get(id, userId)) fail(404, '协作管理者不存在');
    const value = body.permissions && typeof body.permissions === 'object' ? body.permissions : body;
    const ids = (input: unknown, label: string): string[] | null => {
      if (input === null || input === undefined) return null;
      if (!Array.isArray(input) || input.some((item) => typeof item !== 'string' || !item || item.length > 64)) fail(400, `${label}格式无效`);
      return [...new Set(input)] as string[];
    };
    const permissions: FormPermissions = {
      export: value.export !== false,
      attachments: value.attachments !== false,
      manageFields: value.manageFields !== false,
      questionIds: ids(value.questionIds, '原始题目权限'),
      managementFieldIds: ids(value.managementFieldIds, '管理字段权限'),
    };
    this.db.prepare('UPDATE form_collaborators SET permissions_json=? WHERE form_id=? AND user_id=?').run(JSON.stringify(permissions), id, userId);
    return this.detail(id, actorId).collaborators;
  }

  removeCollaborator(actorId: string, id: string, userId: string) {
    this.owner(id, actorId);
    this.db.prepare('DELETE FROM form_collaborators WHERE form_id=? AND user_id=?').run(id, userId);
    return { ok: true };
  }

  private version(id: string): Row {
    const row = this.db.prepare('SELECT * FROM form_versions WHERE id=?').get(id) as Row | undefined;
    if (!row) fail(404, '发布版本不存在');
    return row;
  }

  private managementFields(formId: string) {
    return (this.db.prepare('SELECT * FROM form_management_fields WHERE form_id=? ORDER BY position').all(formId) as Row[]).map((row) => ({ id: row.id, name: row.name, type: row.type, options: json<string[]>(row.options_json, []), defaultValue: row.default_value, position: row.position, createdAt: row.created_at }));
  }

  private managementMap(responseId: string): Record<string, string> {
    const result: Record<string, string> = {};
    for (const row of this.db.prepare('SELECT field_id,value FROM form_management_values WHERE response_id=?').all(responseId) as Row[]) result[row.field_id] = row.value;
    return result;
  }

  private responseDto(row: Row, fields = this.managementFields(row.form_id), questionIds: string[] | null = null) {
    const values = this.managementMap(row.id);
    const management: Record<string, string> = {};
    for (const field of fields) management[field.id] = values[field.id] ?? field.defaultValue;
    const answers = json<Answers>(row.answers_json, {});
    if (questionIds) for (const key of Object.keys(answers)) if (!questionIds.includes(key)) delete answers[key];
    const attachments = (this.db.prepare('SELECT id,question_id,original_name,mime_type,size FROM form_attachments WHERE response_id=?').all(row.id) as Row[]).filter((file) => !questionIds || questionIds.includes(file.question_id));
    for (const questionId of new Set(attachments.map((file) => file.question_id as string))) answers[questionId] = [];
    for (const file of attachments) (answers[file.question_id] as AttachmentAnswer[]).push({ id: file.id, uploadToken: '', name: file.original_name, type: file.mime_type, size: file.size });
    return {
      id: row.id, formId: row.form_id, versionId: row.version_id, answers, management,
      matchStatus: row.match_status, approvalStatus: row.approval_status, currentNode: row.current_node,
      createdAt: row.created_at, updatedAt: row.updated_at,
    };
  }

  responses(actorId: string, formId: string, query: ResponseQuery = {}) {
    this.manager(formId, actorId);
    const { fields, permissions } = this.accessibleFields(formId, actorId);
    const rows = this.db.prepare('SELECT * FROM form_responses WHERE form_id=? ORDER BY created_at DESC LIMIT 10000').all(formId) as Row[];
    const questions = this.responseQuestions(formId, rows).filter((question) => !permissions.questionIds || permissions.questionIds.includes(question.id));
    let items = rows.map((row) => this.responseDto(row, fields, permissions.questionIds));
    const ids = query.ids?.split(',').filter(Boolean);
    if (ids?.length) items = items.filter((item) => ids.includes(item.id));
    const q = query.q?.trim().toLowerCase();
    if (q) items = items.filter((item) => `${item.id} ${Object.values(item.answers).map((value) => displayAnswer(value)).join(' ')} ${Object.values(item.management).join(' ')}`.toLowerCase().includes(q));
    if (query.fieldId && query.value !== undefined && query.value !== '') {
      items = items.filter((item) => {
        const value = query.fieldId === 'approvalStatus' ? item.approvalStatus : query.fieldId === 'matchStatus' ? item.matchStatus : item.management[query.fieldId!] ?? displayAnswer(item.answers[query.fieldId!]);
        return String(value) === query.value;
      });
    }
    if (query.sort) {
      const direction = query.order === 'asc' ? 1 : -1;
      const key = query.sort;
      items.sort((a, b) => {
        const av = key === 'createdAt' ? a.createdAt : key === 'updatedAt' ? a.updatedAt : a.management[key] ?? displayAnswer(a.answers[key]);
        const bv = key === 'createdAt' ? b.createdAt : key === 'updatedAt' ? b.updatedAt : b.management[key] ?? displayAnswer(b.answers[key]);
        return String(av).localeCompare(String(bv), 'zh-CN', { numeric: true }) * direction;
      });
    }
    return { items, fields, questions, total: items.length };
  }

  responseDetail(actorId: string, formId: string, responseId: string) {
    this.manager(formId, actorId);
    const row = this.db.prepare('SELECT * FROM form_responses WHERE id=? AND form_id=?').get(responseId, formId) as Row | undefined;
    if (!row) fail(404, '答卷不存在');
    return this.fullResponse(row, this.accessibleFields(formId, actorId));
  }

  private fullResponse(row: Row, access?: { fields: ReturnType<FormService['managementFields']>; permissions: FormPermissions }) {
    const version = this.version(row.version_id);
    const fields = access?.fields ?? this.managementFields(row.form_id);
    const permissions = access?.permissions;
    const attachments = permissions?.attachments === false ? [] : (this.db.prepare('SELECT id,question_id,original_name,mime_type,size FROM form_attachments WHERE response_id=?').all(row.id) as Row[]).filter((file) => !permissions?.questionIds || permissions.questionIds.includes(file.question_id)).map((file) => ({ id: file.id, questionId: file.question_id, name: file.original_name, type: file.mime_type, size: file.size }));
    const audit = (this.db.prepare(`SELECT a.*,f.name field_name,u.name actor_name FROM form_management_audit a JOIN form_management_fields f ON f.id=a.field_id LEFT JOIN users u ON u.id=a.actor_id WHERE a.response_id=? ORDER BY a.created_at DESC`).all(row.id) as Row[]).filter((item) => !permissions?.managementFieldIds || permissions.managementFieldIds.includes(item.field_id)).map((item) => ({ id: item.id, fieldId: item.field_id, fieldName: item.field_name, actorName: item.actor_name ?? '系统', oldValue: item.old_value, newValue: item.new_value, createdAt: item.created_at }));
    return {
      ...this.responseDto(row, fields, permissions?.questionIds ?? null), questions: json<FormQuestion[]>(version.schema_json, []).filter((question) => !permissions?.questionIds || permissions.questionIds.includes(question.id)), attachments,
      managementAudit: audit, approvalLogs: this.approvalLogs(row.id),
    };
  }

  private approvalLogs(responseId: string) {
    return (this.db.prepare(`SELECT l.*,u.name actor_name FROM form_approval_logs l LEFT JOIN users u ON u.id=l.actor_id WHERE l.response_id=? ORDER BY l.created_at,l.rowid`).all(responseId) as Row[]).map((row) => ({ id: row.id, nodeId: row.node_id, nodeName: row.node_name, actorName: row.actor_name ?? (row.action === 'submit' || row.action === 'resubmit' ? '填写者' : '系统'), action: row.action, comment: row.comment, createdAt: row.created_at }));
  }

  addField(actorId: string, formId: string, body: Row) {
    this.manager(formId, actorId, 'manageFields');
    const name = text(body.name, '管理字段名称', 100);
    const type = body.type;
    if (!['text', 'number', 'single', 'date'].includes(type)) fail(400, '管理字段类型无效');
    const options = type === 'single' ? (Array.isArray(body.options) ? body.options.map((v: unknown) => text(v, '选项', 100)) : []) : [];
    if (type === 'single' && (options.length < 2 || options.length > 50 || new Set(options).size !== options.length)) fail(400, '单选字段需要 2–50 个不重复选项');
    const defaultValue = this.validateManagementValue({ type, options }, body.defaultValue ?? '', false);
    const id = nanoid(12);
    const count = (this.db.prepare('SELECT COUNT(*) count FROM form_management_fields WHERE form_id=?').get(formId) as Row).count;
    const position = body.position === undefined || body.position === 'end' ? count : Number(body.position);
    if (!Number.isSafeInteger(position) || position < 0 || position > count) fail(400, '管理字段插入位置无效');
    this.db.transaction(() => {
      this.db.prepare('UPDATE form_management_fields SET position=position+1 WHERE form_id=? AND position>=?').run(formId, position);
      this.db.prepare('INSERT INTO form_management_fields(id,form_id,name,type,options_json,default_value,position,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(id, formId, name, type, JSON.stringify(options), defaultValue, position, actorId, now());
    })();
    return this.accessibleFields(formId, actorId).fields;
  }

  private validateManagementValue(field: Row, raw: unknown, required = false): string {
    const value = raw === undefined || raw === null ? '' : String(raw).trim();
    if (!value) { if (required) fail(400, '管理字段值不能为空'); return ''; }
    if (value.length > 2000) fail(400, '管理字段值过长');
    if (field.type === 'number' && !Number.isFinite(Number(value))) fail(400, '管理字段应为数字');
    if (field.type === 'date' && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(`${value}T00:00:00Z`)))) fail(400, '管理字段日期无效');
    if (field.type === 'single' && !field.options.includes(value)) fail(400, '管理字段选项无效');
    return value;
  }

  updateManagement(actorId: string, formId: string, responseIds: string[], fieldId: string, rawValue: unknown) {
    this.manager(formId, actorId, 'manageFields');
    if (!Array.isArray(responseIds) || !responseIds.length || responseIds.length > 500 || new Set(responseIds).size !== responseIds.length) fail(400, '请选择要修改的答卷');
    const { fields } = this.accessibleFields(formId, actorId);
    if (!fields.some((item) => item.id === fieldId)) fail(403, '你没有修改该管理字段的权限');
    const field = this.db.prepare('SELECT * FROM form_management_fields WHERE id=? AND form_id=?').get(fieldId, formId) as Row | undefined;
    if (!field) fail(404, '管理字段不存在');
    field.options = json<string[]>(field.options_json, []);
    const value = this.validateManagementValue(field, rawValue);
    const timestamp = now();
    this.db.transaction(() => {
      const get = this.db.prepare('SELECT value FROM form_management_values WHERE response_id=? AND field_id=?');
      const response = this.db.prepare('SELECT id FROM form_responses WHERE id=? AND form_id=?');
      const upsert = this.db.prepare(`INSERT INTO form_management_values(response_id,field_id,value,updated_by,updated_at) VALUES(?,?,?,?,?)
        ON CONFLICT(response_id,field_id) DO UPDATE SET value=excluded.value,updated_by=excluded.updated_by,updated_at=excluded.updated_at`);
      const audit = this.db.prepare('INSERT INTO form_management_audit(id,response_id,field_id,actor_id,old_value,new_value,created_at) VALUES(?,?,?,?,?,?,?)');
      for (const responseId of responseIds) {
        if (!response.get(responseId, formId)) fail(404, '部分答卷不存在');
        const oldValue = (get.get(responseId, fieldId) as Row | undefined)?.value ?? field.default_value;
        if (oldValue === value) continue;
        upsert.run(responseId, fieldId, value, actorId, timestamp);
        audit.run(nanoid(12), responseId, fieldId, actorId, oldValue, value, timestamp);
      }
    })();
    return this.responses(actorId, formId);
  }

  statistics(actorId: string, formId: string) {
    this.manager(formId, actorId);
    const { fields, permissions } = this.accessibleFields(formId, actorId);
    const responseRows = this.db.prepare('SELECT * FROM form_responses WHERE form_id=?').all(formId) as Row[];
    const responses = responseRows.map((item) => this.responseDto(item, fields, permissions.questionIds));
    const dailyMap = new Map<string, number>();
    for (const response of responses) dailyMap.set(response.createdAt.slice(0, 10), (dailyMap.get(response.createdAt.slice(0, 10)) ?? 0) + 1);
    const questions = this.responseQuestions(formId, responseRows).filter((question) => !permissions.questionIds || permissions.questionIds.includes(question.id));
    const questionStats = questions.map((question) => {
      const values = responses.map((response) => response.answers[question.id]);
      if (question.type === 'single' || question.type === 'multiple') {
        return { questionId: question.id, title: question.title, type: question.type, options: question.options.map((option) => { const count = values.filter((value) => Array.isArray(value) ? (value as string[]).includes(option) : value === option).length; return { option, count, percent: responses.length ? Math.round(count / responses.length * 1000) / 10 : 0 }; }) };
      }
      if (question.type === 'rating') {
        const ratings = values.map(Number).filter((value) => value >= 1 && value <= 5);
        return { questionId: question.id, title: question.title, type: question.type, average: ratings.length ? Math.round(ratings.reduce((a, b) => a + b, 0) / ratings.length * 100) / 100 : 0, distribution: [1, 2, 3, 4, 5].map((score) => ({ score, count: ratings.filter((value) => value === score).length })) };
      }
      return { questionId: question.id, title: question.title, type: question.type, answered: values.filter((value) => displayAnswer(value)).length };
    });
    const managementStats = fields.filter((field) => field.type === 'single').map((field) => ({ fieldId: field.id, name: field.name, options: field.options.map((option) => ({ option, count: responses.filter((response) => response.management[field.id] === option).length })) }));
    return { total: responses.length, daily: [...dailyMap].sort(([a], [b]) => a.localeCompare(b)).map(([date, count]) => ({ date, count })), questions: questionStats, management: managementStats };
  }

  exportResponses(actorId: string, formId: string, query: ResponseQuery) {
    this.manager(formId, actorId, 'export');
    const { items, fields, questions } = this.responses(actorId, formId, query);
    const headers = ['回执编号', '提交时间', '更新时间', '审批状态', '名单匹配状态', ...questions.map((q) => q.title), ...fields.map((field) => `[管理] ${field.name}`)];
    const rows = items.map((item) => [item.id, item.createdAt, item.updatedAt, item.approvalStatus, item.matchStatus, ...questions.map((q) => displayAnswer(item.answers[q.id])), ...fields.map((field) => item.management[field.id] ?? '')]);
    return createXlsx('答卷数据', [headers, ...rows]);
  }

  importTargets(actorId: string, formId: string, bytes: Buffer, filename: string) {
    this.owner(formId, actorId);
    if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > 5 * 1024 * 1024) fail(400, '名单文件为空或超过 5MB');
    const table = readTable(bytes, filename).filter((row) => row.some(Boolean));
    if (table.length < 2) fail(400, '名单应包含表头和 1–5000 条记录');
    const detectedHeader = table.findIndex((row) => row.some((value) => /姓名|名字|name/i.test(value)) && row.some((value) => /学号|student/i.test(value)));
    const headerIndex = detectedHeader >= 0 ? detectedHeader : 0;
    const header = table[headerIndex]!.map((value) => value.trim());
    const nameIndex = Math.max(0, header.findIndex((value) => /姓名|名字|name/i.test(value)));
    const studentIndex = header.findIndex((value) => /学号|student/i.test(value));
    const idIndex = studentIndex >= 0 ? studentIndex : nameIndex === 0 ? 1 : 0;
    const dataRows = table.slice(headerIndex + 1)
      .map((row, index) => ({ row, lineNumber: headerIndex + index + 2 }))
      .filter(({ row }) => Boolean(row[nameIndex]?.trim() || row[idIndex]?.trim()));
    if (!dataRows.length || dataRows.length > 5000) fail(400, '名单应包含表头和 1–5000 条记录');
    const seen = new Set<string>();
    const rows = dataRows.map(({ row, lineNumber }) => {
      const name = text(row[nameIndex], `第 ${lineNumber} 行姓名`, 50);
      const studentId = text(row[idIndex], `第 ${lineNumber} 行学号`, 30);
      if (seen.has(studentId)) fail(400, `学号 ${studentId} 重复`);
      seen.add(studentId);
      return { id: nanoid(12), name, studentId };
    });
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM form_targets WHERE form_id=?').run(formId);
      const insert = this.db.prepare('INSERT INTO form_targets(id,form_id,name,student_id,created_at) VALUES(?,?,?,?,?)');
      for (const row of rows) insert.run(row.id, formId, row.name, row.studentId, now());
      this.db.prepare(`UPDATE form_responses SET target_id=NULL,match_status='none' WHERE form_id=?`).run(formId);
      for (const response of this.db.prepare('SELECT * FROM form_responses WHERE form_id=?').all(formId) as Row[]) {
        this.matchTarget(this.form(formId), response, false, this.versionSettings(this.version(response.version_id)));
      }
    })();
    return this.targets(actorId, formId);
  }

  targets(actorId: string, formId: string, status = '') {
    this.manager(formId, actorId);
    const rows = this.db.prepare(`SELECT t.*,r.id response_id,r.created_at submitted_at FROM form_targets t LEFT JOIN form_responses r ON r.target_id=t.id AND r.match_status='matched' WHERE t.form_id=? ORDER BY t.student_id`).all(formId) as Row[];
    let items = rows.map((row) => ({ id: row.id, name: row.name, studentId: row.student_id, status: row.response_id ? 'filled' : 'unfilled', responseId: row.response_id ?? null, submittedAt: row.submitted_at ?? null }));
    if (status) items = items.filter((item) => item.status === status);
    const all = rows.length;
    const filled = rows.filter((row) => row.response_id).length;
    const pending = (this.db.prepare(`SELECT COUNT(*) count FROM form_responses WHERE form_id=? AND match_status IN ('unmatched','duplicate')`).get(formId) as Row).count;
    return { items, summary: { total: all, filled, unfilled: all - filled, completionRate: all ? Math.round(filled / all * 1000) / 10 : 0, pendingReview: pending } };
  }

  exportTargets(actorId: string, formId: string) {
    this.manager(formId, actorId, 'export');
    const { items } = this.targets(actorId, formId, 'unfilled');
    return createXlsx('未填名单', [['姓名', '学号'], ...items.map((item) => [item.name, item.studentId])]);
  }

  private publicForm(token: string): Row {
    const row = this.db.prepare('SELECT * FROM form_forms WHERE share_token=? AND archived=0').get(token) as Row | undefined;
    if (!row || !row.published_version) fail(404, '表单不存在或尚未发布');
    return row;
  }

  publicDetail(token: string) {
    const row = this.publicForm(token);
    const version = this.db.prepare('SELECT * FROM form_versions WHERE form_id=? AND version=?').get(row.id, row.published_version) as Row;
    return { id: row.id, title: row.title, description: row.description, status: row.status, mode: row.mode, questions: json<FormQuestion[]>(version.schema_json, []), settings: this.versionSettings(version) };
  }

  private ensureAccepting(row: Row, settings = this.publishedSettings(row)): void {
    if (row.status !== 'collecting') fail(409, row.status === 'paused' ? '表单已暂停收集' : '表单已结束收集');
    const deadline = settings.deadline;
    if (deadline && Date.parse(deadline) <= Date.now()) fail(409, '表单已超过截止时间');
  }

  uploadMeta(token: string, questionId: string, responseId?: string, receiptToken?: string) {
    const row = this.publicForm(token);
    let version: Row;
    if (responseId) {
      const response = this.db.prepare('SELECT * FROM form_responses WHERE id=? AND form_id=?').get(responseId, row.id) as Row | undefined;
      if (!response || !receiptToken || hashFormToken(receiptToken) !== response.receipt_hash || response.approval_status !== 'returned') fail(403, '当前答卷不允许补交附件');
      version = this.version(response.version_id);
    } else {
      version = this.db.prepare('SELECT * FROM form_versions WHERE form_id=? AND version=?').get(row.id, row.published_version) as Row;
    }
    this.ensureAccepting(row, this.versionSettings(version));
    const question = json<FormQuestion[]>(version.schema_json, []).find((item) => item.id === questionId);
    if (!question || question.type !== 'file') fail(400, '附件题目不存在');
    return { form: row, question };
  }

  private claimAttachments(formId: string, responseId: string | null, questions: FormQuestion[], answers: Answers): void {
    const claimed = new Set<string>();
    for (const question of questions.filter((item) => item.type === 'file')) {
      const files = (answers[question.id] ?? []) as AttachmentAnswer[];
      for (const file of files) {
        if (claimed.has(file.id)) fail(400, '同一附件不能重复使用');
        claimed.add(file.id);
        const row = this.db.prepare('SELECT * FROM form_attachments WHERE id=? AND form_id=? AND question_id=?').get(file.id, formId, question.id) as Row | undefined;
        if (!row) fail(400, '附件不存在或不属于该题目');
        const existing = responseId && row.response_id === responseId;
        if (!existing) {
          if (row.response_id || !file.uploadToken || hashFormToken(file.uploadToken) !== row.upload_token_hash) fail(400, '附件上传凭证无效');
        }
      }
    }
    if (responseId) {
      const previous = this.db.prepare('SELECT id FROM form_attachments WHERE response_id=?').all(responseId) as Row[];
      for (const file of previous) if (!claimed.has(file.id)) this.db.prepare('UPDATE form_attachments SET response_id=NULL WHERE id=?').run(file.id);
    }
    const update = this.db.prepare('UPDATE form_attachments SET response_id=? WHERE id=?');
    for (const id of claimed) update.run(responseId, id);
  }

  submit(token: string, body: Row, submitterId?: string) {
    const row = this.publicForm(token);
    this.ensureAccepting(row);
    const idempotencyKey = optionalText(body.idempotencyKey, '提交标识', 100) || nanoid(20);
    const existing = this.db.prepare('SELECT id FROM form_responses WHERE form_id=? AND idempotency_key=?').get(row.id, idempotencyKey) as Row | undefined;
    if (existing) return { id: existing.id, duplicate: true };
    const version = this.db.prepare('SELECT * FROM form_versions WHERE form_id=? AND version=?').get(row.id, row.published_version) as Row;
    const questions = json<FormQuestion[]>(version.schema_json, []);
    const settings = this.versionSettings(version);
    const answers = normalizeAnswers(questions, body.answers);
    const id = nanoid(14);
    const receiptToken = nanoid(36);
    const queryCode = String(randomInt(0, 1000000)).padStart(6, '0');
    const timestamp = now();
    const nodes = this.approvalNodes(row.id);
    const approval = row.mode === 'approval';
    if (approval && !nodes.length) fail(409, '审批流程尚未配置，暂不能提交');
    this.db.transaction(() => {
      this.db.prepare(`INSERT INTO form_responses(id,form_id,version_id,answers_json,submitter_id,receipt_hash,query_code_hash,idempotency_key,approval_status,current_node,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, row.id, version.id, JSON.stringify(answers), settings.identityMode === 'identified' ? submitterId || null : null, hashFormToken(receiptToken), hashFormToken(queryCode), idempotencyKey, approval ? 'pending' : 'none', approval ? 0 : null, timestamp, timestamp);
      this.claimAttachments(row.id, id, questions, answers);
      this.matchTarget(row, this.db.prepare('SELECT * FROM form_responses WHERE id=?').get(id) as Row, true, settings);
      this.db.prepare('INSERT INTO form_approval_logs(id,response_id,node_id,node_name,actor_id,action,comment,created_at) VALUES(?,?,?,?,?,?,?,?)').run(nanoid(12), id, approval ? nodes[0]!.id : null, approval ? nodes[0]!.name : '提交', null, 'submit', '', timestamp);
    })();
    // 业务钩子（竞赛组队报名等）：提交已落库后触发，业务侧自行容错，不影响本次提交结果。
    this.hooks.onSubmitted?.({
      formId: row.id, formTitle: row.title, businessType: row.business_type ?? '', businessId: row.business_id ?? '',
      responseId: id, submitterId: settings.identityMode === 'identified' ? submitterId || null : null,
      applicantName: settings.realNameQuestionId ? String(answers[settings.realNameQuestionId] ?? '').trim().slice(0, 50) : '',
    });
    return { id, receiptToken, queryCode, duplicate: false, approvalStatus: approval ? 'pending' : 'none', successMessage: settings.successMessage };
  }

  private matchTarget(form: Row, response: Row, persist: boolean, settings: FormSettings): void {
    const answers = json<Answers>(response.answers_json, {});
    const hasTargets = Boolean((this.db.prepare('SELECT 1 FROM form_targets WHERE form_id=? LIMIT 1').get(form.id)));
    if (!hasTargets || !settings.studentIdQuestionId) { if (persist) this.db.prepare(`UPDATE form_responses SET match_status='none' WHERE id=?`).run(response.id); return; }
    const studentId = String(answers[settings.studentIdQuestionId] ?? '').trim();
    const name = String(settings.realNameQuestionId ? answers[settings.realNameQuestionId] ?? '' : '').trim();
    const target = this.db.prepare('SELECT * FROM form_targets WHERE form_id=? AND student_id=?').get(form.id, studentId) as Row | undefined;
    let status = 'unmatched';
    let targetId: string | null = null;
    if (target && (!settings.realNameQuestionId || target.name === name)) {
      const duplicate = this.db.prepare(`SELECT id FROM form_responses WHERE form_id=? AND target_id=? AND match_status='matched' AND id<>?`).get(form.id, target.id, response.id);
      if (duplicate) status = 'duplicate';
      else { status = 'matched'; targetId = target.id; }
    }
    this.db.prepare('UPDATE form_responses SET target_id=?,match_status=? WHERE id=?').run(targetId, status, response.id);
  }

  receipt(responseId: string, token: string) {
    const row = this.db.prepare('SELECT * FROM form_responses WHERE id=?').get(responseId) as Row | undefined;
    if (!row || !token || hashFormToken(token) !== row.receipt_hash) fail(404, '回执不存在或凭证无效');
    const form = this.form(row.form_id);
    const result = this.fullResponse(row);
    return { ...result, formTitle: form.title, shareToken: form.share_token, mode: form.mode, canEdit: row.approval_status === 'returned' && form.status === 'collecting', management: undefined, managementAudit: undefined };
  }

  queryReceipt(body: Row) {
    const responseId = text(body.responseId, '回执编号', 64);
    const code = text(body.queryCode, '查询码', 6);
    const row = this.db.prepare('SELECT id FROM form_responses WHERE id=? AND query_code_hash=?').get(responseId, hashFormToken(code)) as Row | undefined;
    if (!row) fail(404, '回执编号或查询码不正确');
    const receiptToken = nanoid(36);
    this.db.prepare('UPDATE form_responses SET receipt_hash=? WHERE id=?').run(hashFormToken(receiptToken), responseId);
    return { receiptToken };
  }

  updateReceipt(responseId: string, token: string, body: Row) {
    const row = this.db.prepare('SELECT * FROM form_responses WHERE id=?').get(responseId) as Row | undefined;
    if (!row || hashFormToken(token) !== row.receipt_hash) fail(404, '回执不存在或凭证无效');
    if (row.approval_status !== 'returned') fail(409, '当前答卷无需退回修改');
    const form = this.form(row.form_id);
    const version = this.version(row.version_id);
    const settings = this.versionSettings(version);
    this.ensureAccepting(form, settings);
    const questions = json<FormQuestion[]>(version.schema_json, []);
    const answers = normalizeAnswers(questions, body.answers);
    const timestamp = now();
    const node = this.db.prepare('SELECT * FROM form_approval_nodes WHERE form_id=? AND position=?').get(form.id, row.current_node) as Row;
    this.db.transaction(() => {
      this.db.prepare('INSERT INTO form_response_revisions(id,response_id,answers_json,created_at) VALUES(?,?,?,?)').run(nanoid(12), responseId, row.answers_json, timestamp);
      this.db.prepare(`UPDATE form_responses SET answers_json=?,approval_status='pending',updated_at=? WHERE id=?`).run(JSON.stringify(answers), timestamp, responseId);
      this.claimAttachments(form.id, responseId, questions, answers);
      this.matchTarget(form, { ...row, answers_json: JSON.stringify(answers) }, true, settings);
      this.db.prepare('INSERT INTO form_approval_logs(id,response_id,node_id,node_name,actor_id,action,comment,created_at) VALUES(?,?,?,?,?,?,?,?)').run(nanoid(12), responseId, node.id, node.name, null, 'resubmit', '', timestamp);
    })();
    return this.receipt(responseId, token);
  }

  applications(actorId: string) {
    const rows = this.db.prepare(`SELECT r.id,r.form_id,r.approval_status,r.current_node,r.created_at,r.updated_at,f.title,f.mode FROM form_responses r JOIN form_forms f ON f.id=r.form_id WHERE r.submitter_id=? ORDER BY r.updated_at DESC`).all(actorId) as Row[];
    return rows.map((row) => ({ id: row.id, formId: row.form_id, formTitle: row.title, mode: row.mode, approvalStatus: row.approval_status, currentNode: row.current_node, createdAt: row.created_at, updatedAt: row.updated_at }));
  }

  applicationReceipt(actorId: string, responseId: string) {
    const row = this.db.prepare('SELECT id FROM form_responses WHERE id=? AND submitter_id=?').get(responseId, actorId);
    if (!row) fail(404, '申请不存在或不属于当前账号');
    const receiptToken = nanoid(36);
    this.db.prepare('UPDATE form_responses SET receipt_hash=? WHERE id=?').run(hashFormToken(receiptToken), responseId);
    return { receiptToken };
  }

  approvals(actorId: string, box: string) {
    if (box === 'done') {
      const rows = this.db.prepare(`SELECT r.*,f.title,l.created_at handled_at,l.action handled_action FROM form_approval_logs l JOIN form_responses r ON r.id=l.response_id JOIN form_forms f ON f.id=r.form_id WHERE l.actor_id=? AND l.action IN ('approve','reject','return') ORDER BY l.created_at DESC LIMIT 500`).all(actorId) as Row[];
      return rows.map((row) => this.approvalTask(row));
    }
    const nodes = this.db.prepare('SELECT * FROM form_approval_nodes WHERE approver_id=?').all(actorId) as Row[];
    const result: Row[] = [];
    for (const node of nodes) {
      const rows = this.db.prepare(`SELECT r.*,f.title FROM form_responses r JOIN form_forms f ON f.id=r.form_id WHERE r.form_id=? AND r.approval_status='pending' AND r.current_node=? ORDER BY r.created_at`).all(node.form_id, node.position) as Row[];
      result.push(...rows);
    }
    return result.sort((a, b) => a.created_at.localeCompare(b.created_at)).map((row) => this.approvalTask(row));
  }

  private approvalTask(row: Row) {
    return { id: row.id, formId: row.form_id, formTitle: row.title, approvalStatus: row.approval_status, currentNode: row.current_node, createdAt: row.created_at, updatedAt: row.updated_at, handledAt: row.handled_at ?? null, handledAction: row.handled_action ?? null };
  }

  approvalDetail(actorId: string, responseId: string) {
    const row = this.db.prepare('SELECT * FROM form_responses WHERE id=?').get(responseId) as Row | undefined;
    if (!row) fail(404, '审批任务不存在');
    const node = this.db.prepare('SELECT * FROM form_approval_nodes WHERE form_id=? AND position=?').get(row.form_id, row.current_node) as Row | undefined;
    const handled = this.db.prepare(`SELECT 1 FROM form_approval_logs WHERE response_id=? AND actor_id=? AND action IN ('approve','reject','return')`).get(responseId, actorId);
    if ((!node || node.approver_id !== actorId || row.approval_status !== 'pending') && !handled) fail(403, '你没有查看该审批任务的权限');
    const form = this.form(row.form_id);
    return { ...this.fullResponse(row), formTitle: form.title, canProcess: Boolean(node && node.approver_id === actorId && row.approval_status === 'pending'), currentNodeName: node?.name ?? '', management: undefined, managementAudit: undefined };
  }

  processApproval(actorId: string, responseId: string, body: Row) {
    const row = this.db.prepare('SELECT * FROM form_responses WHERE id=?').get(responseId) as Row | undefined;
    if (!row || row.approval_status !== 'pending') fail(409, '任务已处理或当前不可审批');
    const node = this.db.prepare('SELECT * FROM form_approval_nodes WHERE form_id=? AND position=?').get(row.form_id, row.current_node) as Row | undefined;
    if (!node || node.approver_id !== actorId) fail(403, '当前节点不由你审批');
    const action = body.action;
    if (!['approve', 'reject', 'return'].includes(action)) fail(400, '审批动作无效');
    const comment = optionalText(body.comment, '审批意见', 1000);
    if (action !== 'approve' && !comment) fail(400, '驳回或退回修改时请填写审批意见');
    const timestamp = now();
    this.db.transaction(() => {
      let status = 'pending';
      let currentNode = row.current_node;
      if (action === 'reject') status = 'rejected';
      if (action === 'return') status = 'returned';
      if (action === 'approve') {
        const next = this.db.prepare('SELECT 1 FROM form_approval_nodes WHERE form_id=? AND position=?').get(row.form_id, row.current_node + 1);
        if (next) currentNode += 1;
        else { status = 'approved'; currentNode = null; }
      }
      this.db.prepare('UPDATE form_responses SET approval_status=?,current_node=?,updated_at=? WHERE id=?').run(status, currentNode, timestamp, responseId);
      this.db.prepare('INSERT INTO form_approval_logs(id,response_id,node_id,node_name,actor_id,action,comment,created_at) VALUES(?,?,?,?,?,?,?,?)').run(nanoid(12), responseId, node.id, node.name, actorId, action, comment, timestamp);
    })();
    return this.approvalDetail(actorId, responseId);
  }

  canDownloadAttachment(actorId: string, attachmentId: string): Row {
    const file = this.db.prepare('SELECT * FROM form_attachments WHERE id=? AND response_id IS NOT NULL').get(attachmentId) as Row | undefined;
    if (!file) fail(404, '附件不存在');
    try {
      this.manager(file.form_id, actorId, 'attachments');
      const permissions = this.permissions(file.form_id, actorId);
      if (permissions.questionIds && !permissions.questionIds.includes(file.question_id)) fail(403, '你没有下载该附件的权限');
      return file;
    } catch (error) {
      const response = this.db.prepare('SELECT * FROM form_responses WHERE id=?').get(file.response_id) as Row;
      const node = this.db.prepare('SELECT * FROM form_approval_nodes WHERE form_id=? AND position=?').get(file.form_id, response.current_node) as Row | undefined;
      const handled = this.db.prepare(`SELECT 1 FROM form_approval_logs WHERE response_id=? AND actor_id=? AND action IN ('approve','reject','return')`).get(file.response_id, actorId);
      if ((!node || node.approver_id !== actorId || response.approval_status !== 'pending') && !handled) throw error;
      return file;
    }
  }

  receiptAttachment(responseId: string, attachmentId: string, token: string): Row {
    const row = this.db.prepare('SELECT receipt_hash FROM form_responses WHERE id=?').get(responseId) as Row | undefined;
    if (!row || hashFormToken(token) !== row.receipt_hash) fail(404, '回执不存在或凭证无效');
    const file = this.db.prepare('SELECT * FROM form_attachments WHERE id=? AND response_id=?').get(attachmentId, responseId) as Row | undefined;
    if (!file) fail(404, '附件不存在');
    return file;
  }
}
