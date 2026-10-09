import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { draft, fail, kind, object, version, type MilitaryResource } from './contracts.js';
export interface UploadRow { id: string; original_name: string; mime: string; size_bytes: number; sha256: string; uploaded_by: string; created_at: string; registration_json: string | null }
interface ResourceRow extends UploadRow { resource_id: string; title: string; kind: MilitaryResource['kind']; year: number | null; note: string; author_id: string; author_name: string; resource_created_at: string; updated_at: string; version: number; deleted_at: string | null }
const selection = `SELECT r.id AS resource_id,r.title,r.kind,r.year,r.note,r.author_id,u.name AS author_name,
  r.created_at AS resource_created_at,r.updated_at,r.version,r.deleted_at,f.* FROM military_resources r
  JOIN military_uploads f ON f.id=r.upload_id JOIN users u ON u.id=r.author_id`;
export class MilitaryService {
  constructor(readonly db: Database.Database, private nativeIsAdmin: (id: string) => boolean = () => false) {}
  requireActor(actor: string): void { if (!actor || !this.db.prepare('SELECT 1 FROM users WHERE id=?').get(actor)) fail(401, '未登录或用户不存在'); }
  private dto(actor: string, row: ResourceRow): MilitaryResource {
    return { id: row.resource_id, title: row.title, kind: row.kind, year: row.year, note: row.note, originalName: row.original_name, mime: row.mime, sizeBytes: row.size_bytes,
      authorId: row.author_id, authorName: row.author_name, createdAt: row.resource_created_at, updatedAt: row.updated_at, version: row.version,
      canManage: actor === row.author_id || this.nativeIsAdmin(actor), previewable: row.mime === 'application/pdf' || row.mime.startsWith('image/') || /\.(docx?|pptx?)$/i.test(row.original_name) };
  }
  resourceRow(actor: string, id: string): ResourceRow {
    this.requireActor(actor);
    const row = this.db.prepare(selection + ' WHERE r.id=? AND r.deleted_at IS NULL').get(id) as ResourceRow | undefined;
    if (!row) fail(404, '资料不存在');
    return row;
  }
  private requireOwner(actor: string, row: ResourceRow): void { if (actor !== row.author_id && !this.nativeIsAdmin(actor)) fail(403, '仅上传者或管理员可管理资料'); }
  list(actor: string, query: unknown): MilitaryResource[] {
    this.requireActor(actor);
    const data = object(query, ['kind', 'search', 'limit']); const args: (string | number)[] = [];
    let sql = selection + ' WHERE r.deleted_at IS NULL';
    if (data.kind !== undefined) { sql += ' AND r.kind=?'; args.push(kind(data.kind)); }
    if (data.search !== undefined) {
      if (typeof data.search !== 'string' || data.search.length > 200) fail(400, '搜索参数无效');
      const escaped = data.search.trim().replace(/[\\%_]/g, '\\$&');
      sql += " AND (r.title LIKE ? ESCAPE '\\' OR r.note LIKE ? ESCAPE '\\' OR f.original_name LIKE ? ESCAPE '\\')";
      args.push(...Array(3).fill('%' + escaped + '%'));
    }
    let limit = 100;
    if (data.limit !== undefined) {
      if (typeof data.limit !== 'string' || !/^[1-9]\d*$/.test(data.limit) || Number(data.limit) > 100) fail(400, 'limit 必须为 1–100');
      limit = Number(data.limit);
    }
    sql += ' ORDER BY r.created_at DESC,r.id LIMIT ?'; args.push(limit);
    return (this.db.prepare(sql).all(...args) as ResourceRow[]).map(row => this.dto(actor, row));
  }
  register(actor: string, input: unknown): MilitaryResource {
    return this.db.transaction(() => {
      this.requireActor(actor);
      const data = object(input, ['title', 'kind', 'year', 'note', 'uploadId']); const metadata = draft(data);
      if (typeof data.uploadId !== 'string' || !data.uploadId || data.uploadId.length > 100) fail(400, '上传凭证无效');
      const receipt = this.db.prepare('SELECT * FROM military_uploads WHERE id=? AND uploaded_by=?').get(data.uploadId, actor) as UploadRow | undefined;
      if (!receipt) fail(404, '上传凭证不存在');
      const snapshot = JSON.stringify(metadata);
      const bound = this.db.prepare('SELECT id,deleted_at FROM military_resources WHERE upload_id=?').get(receipt.id) as { id: string; deleted_at: string | null } | undefined;
      if (bound) {
        if (bound.deleted_at) fail(404, '资料已删除');
        if (receipt.registration_json !== snapshot) fail(409, '上传凭证已绑定其他资料信息');
        return this.dto(actor, this.resourceRow(actor, bound.id));
      }
      const id = randomUUID(), now = new Date().toISOString();
      this.db.prepare('INSERT INTO military_resources(id,title,kind,year,note,upload_id,author_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)').run(id, metadata.title, metadata.kind, metadata.year, metadata.note, receipt.id, actor, now, now);
      this.db.prepare('UPDATE military_uploads SET registration_json=? WHERE id=?').run(snapshot, receipt.id);
      return this.dto(actor, this.resourceRow(actor, id));
    }).immediate();
  }
  update(actor: string, id: string, input: unknown): MilitaryResource {
    return this.db.transaction(() => {
      const row = this.resourceRow(actor, id); this.requireOwner(actor, row);
      const data = object(input, ['title', 'kind', 'year', 'note', 'expectedVersion']); const metadata = draft(data);
      if (version(data.expectedVersion) !== row.version) fail(409, '资料已被修改，请刷新后重试');
      this.db.prepare('UPDATE military_resources SET title=?,kind=?,year=?,note=?,updated_at=?,version=version+1 WHERE id=?').run(metadata.title, metadata.kind, metadata.year, metadata.note, new Date().toISOString(), id);
      return this.dto(actor, this.resourceRow(actor, id));
    }).immediate();
  }
  remove(actor: string, id: string, expectedVersion: number): { success: true } {
    return this.db.transaction(() => {
      const row = this.resourceRow(actor, id); this.requireOwner(actor, row);
      if (version(expectedVersion) !== row.version) fail(409, '资料已被修改，请刷新后重试');
      const now = new Date().toISOString(); this.db.prepare('UPDATE military_resources SET deleted_at=?,updated_at=?,version=version+1 WHERE id=?').run(now, now, id);
      return { success: true as const };
    }).immediate();
  }
}
