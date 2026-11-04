import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { activityTypes, hosts } from './schema.js';
import { fail, object, text, nullableId, version, year, date } from './contracts.js';
import type { Item, Activity, FileDto, Section } from './contracts.js';
type Row = Record<string, any>;
const sections = ['plans', 'methods', 'notices', 'media'];
const itemFields = ['section', 'title', 'body', 'activityType', 'hostId', 'departmentId', 'methodTypeId', 'activityId', 'activityDate', 'fileIds', 'packageFileId', 'expectedVersion'];
const activityFields = ['name', 'description', 'activityType', 'hostId', 'departmentId', 'activityDate', 'expectedVersion'];
export class OrganizationService {
    constructor(readonly db: Database.Database, private nativeIsAdmin?: (id: string) => boolean) { }
    isAdmin(userId: string): boolean { return this.nativeIsAdmin ? this.nativeIsAdmin(userId) : Boolean(this.db.prepare('SELECT 1 FROM users u JOIN platform_admins a ON a.oauth_id=u.oauth_id WHERE u.id=?').get(userId)); }
    access(userId: string) { const canManage = this.isAdmin(userId); return { allowed: canManage || Boolean(this.db.prepare('SELECT 1 FROM organization_members WHERE user_id=? AND enabled=1').get(userId)), canManage }; }
    requireAccess(userId: string) { if (!this.access(userId).allowed)
        fail(403, '需要组织工作传承库成员认证'); }
    requireAdmin(userId: string) { if (!this.isAdmin(userId))
        fail(403, '需要平台管理员权限'); }
    members(userId: string) { this.requireAdmin(userId); return (this.db.prepare('SELECT u.id,u.name,u.oauth_id,m.enabled FROM users u LEFT JOIN organization_members m ON m.user_id=u.id ORDER BY u.name,u.id').all() as Row[]).map(r => ({ id: r.id, name: r.name, ...(r.oauth_id ? { oauthId: r.oauth_id } : {}), enabled: Boolean(r.enabled) })); }
    setMember(actor: string, id: string, input: unknown) { this.requireAdmin(actor); const data = object(input, ['enabled']); if (typeof data.enabled !== 'boolean')
        fail(400, 'enabled 必须是布尔值'); const user = this.db.prepare('SELECT id,name FROM users WHERE id=?').get(id) as Row | undefined; if (!user)
        fail(404, '用户不存在'); return this.db.transaction(() => {
            const now = new Date().toISOString();
            this.db.prepare('INSERT INTO organization_members(user_id,enabled,updated_by,updated_at) VALUES (?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET enabled=excluded.enabled,updated_by=excluded.updated_by,updated_at=excluded.updated_at').run(id, Number(data.enabled), actor, now);
            this.db.prepare("UPDATE organization_access_requests SET status=?,decided_at=?,decided_by=? WHERE user_id=? AND status='pending'").run(data.enabled ? 'approved' : 'rejected', now, actor, id);
            return { ...user, enabled: data.enabled };
        })(); }
    catalog() { return { activityTypes, hosts, methodTypes: this.db.prepare('SELECT id,name FROM organization_method_types ORDER BY position,id').all() }; }
    createMethod(input: unknown) { const data = object(input, ['name']); const name = text(data.name, '方法类型', 100); if (this.db.prepare('SELECT 1 FROM organization_method_types WHERE name=?').get(name))
        fail(409, '方法类型已存在'); const id = randomUUID(); this.db.prepare('INSERT INTO organization_method_types(id,name,position) VALUES (?,?,(SELECT COALESCE(MAX(position),-1)+1 FROM organization_method_types))').run(id, name); return { id, name }; }
    classification(data: Row, required = true) {
        const activityType = data.activityType === undefined || data.activityType === null || data.activityType === '' ? null : text(data.activityType, '活动类型', 100);
        const hostId = nullableId(data.hostId), departmentId = nullableId(data.departmentId);
        if ((required && (!activityType || !hostId)) || (activityType && !activityTypes.includes(activityType)))
            fail(400, '请选择有效活动类型和主办方');
        if (hostId && !hosts.some(h => h.id === hostId))
            fail(400, '主办方无效');
        if (departmentId && (!hostId || !hosts.find(h => h.id === hostId)?.departments.some(d => d.id === departmentId)))
            fail(400, '部门不属于所选主办方');
        return { activityType, hostId, departmentId };
    }
    fileDto(row: Row): FileDto { return { id: row.id, name: row.name, type: row.type, size: row.size, sha256: row.sha256, previewable: row.type === 'application/pdf' || row.type.startsWith('image/') || row.type.startsWith('video/') || /\.(docx?|pptx?)$/i.test(row.name) }; }
    fileRow(id: string): Row { const row = this.db.prepare('SELECT * FROM organization_files WHERE id=?').get(id) as Row | undefined; if (!row)
        fail(404, '文件不存在'); return row; }
    authorizedFile(actor: string, id: string): Row { this.requireAccess(actor); const row = this.fileRow(id); if (row.bound_item_id) {
        const linked = this.db.prepare('SELECT 1 FROM organization_item_files f JOIN organization_items i ON i.id=f.item_id WHERE f.file_id=? AND i.deleted_at IS NULL').get(id);
        if (!linked)
            fail(404, '文件不存在');
    }
    else if (row.uploaded_by !== actor && !this.isAdmin(actor))
        fail(404, '文件不存在'); return row; }
    private itemDto(row: Row): Item {
        const files = this.db.prepare('SELECT f.*,j.role FROM organization_item_files j JOIN organization_files f ON f.id=j.file_id WHERE j.item_id=? ORDER BY j.position').all(row.id) as Row[];
        return { id: row.id, section: row.section, title: row.title, body: row.body, activityType: row.activity_type, hostId: row.host_id, departmentId: row.department_id, methodTypeId: row.method_type_id, activityId: row.activity_id, activityDate: row.activity_date, files: files.filter(f => f.role === 'primary').map(f => this.fileDto(f)), packageFile: files.some(f => f.role === 'package') ? this.fileDto(files.find(f => f.role === 'package')!) : null, authorName: row.author_name ?? '', createdAt: row.created_at, updatedAt: row.updated_at, version: row.version };
    }
    item(id: string): Item { const row = this.db.prepare('SELECT i.*,u.name AS author_name FROM organization_items i JOIN users u ON u.id=i.author_id WHERE i.id=? AND i.deleted_at IS NULL').get(id) as Row | undefined; if (!row)
        fail(404, '资料不存在'); return this.itemDto(row); }
    filters(query: unknown, allowed: string[]) {
        const data = object(query, allowed);
        const values: Record<string, string | number> = {};
        for (const [key, value] of Object.entries(data)) {
            if (typeof value !== 'string' || !value)
                fail(400, '筛选参数无效');
            if (key === 'year') {
                if (!/^\d{4}$/.test(value))
                    fail(400, '年份无效');
                values[key] = year(Number(value));
            }
            else if (key === 'section') {
                if (!sections.includes(value))
                    fail(400, '板块无效');
                values[key] = value;
            }
            else if (key === 'activityType') {
                if (!activityTypes.includes(value))
                    fail(400, '活动类型无效');
                values[key] = value;
            }
            else {
                values[key] = nullableId(value)!;
            }
        }
        if (values.hostId || values.departmentId)
            this.classification({ hostId: values.hostId, departmentId: values.departmentId }, false);
        if (values.methodTypeId && !this.db.prepare('SELECT 1 FROM organization_method_types WHERE id=?').get(values.methodTypeId))
            fail(400, '方法类型无效');
        return values;
    }
    items(query: unknown): Item[] { const f = this.filters(query, ['section', 'activityType', 'hostId', 'departmentId', 'methodTypeId', 'year']); let sql = 'SELECT i.*,u.name AS author_name FROM organization_items i JOIN users u ON u.id=i.author_id WHERE i.deleted_at IS NULL'; const args: (string | number)[] = []; const columns: Record<string, string> = { section: 'section', activityType: 'activity_type', hostId: 'host_id', departmentId: 'department_id', methodTypeId: 'method_type_id' }; for (const [k, v] of Object.entries(f)) {
        sql += k === 'year' ? ' AND substr(i.activity_date,1,4)=?' : ` AND i.${columns[k]}=?`;
        args.push(String(v));
    } sql += ' ORDER BY i.created_at DESC,i.id'; return (this.db.prepare(sql).all(...args) as Row[]).map(r => this.itemDto(r)); }
    saveItem(actor: string, input: unknown, id?: string): Item {
        return this.db.transaction(() => {
            const data = object(input, itemFields);
            const current = id ? this.item(id) : null;
            if (current && version(data.expectedVersion) !== current.version)
                fail(409, '资料已被修改，请刷新后重试');
            if (!current && data.expectedVersion !== undefined)
                fail(400, '新资料不需要版本号');
            const section = (data.section === undefined ? current?.section : data.section) as Section;
            if (!sections.includes(section) || (current && section !== current.section))
                fail(400, '板块无效');
            const title = text(data.title === undefined ? current?.title : data.title, '标题', 200);
            const body = text(data.body === undefined ? (current?.body ?? '') : data.body, '正文', 200000, section === 'notices');
            let classification = this.classification({ ...current, ...data }, false);
            let activityId = nullableId(data.activityId === undefined ? current?.activityId : data.activityId), activityDate = data.activityDate === undefined ? current?.activityDate ?? null : data.activityDate === null ? null : date(data.activityDate);
            const methodTypeId = nullableId(data.methodTypeId === undefined ? current?.methodTypeId : data.methodTypeId);
            if (activityId) {
                if (!['plans', 'media'].includes(section))
                    fail(400, '只有策划案和影像可关联活动');
                const activity = this.activity(activityId);
                classification = { activityType: activity.activityType, hostId: activity.hostId, departmentId: activity.departmentId };
                activityDate = activity.activityDate;
            }
            if (['plans', 'media'].includes(section))
                classification = this.classification(classification);
            if (section === 'methods' && (!methodTypeId || !this.db.prepare('SELECT 1 FROM organization_method_types WHERE id=?').get(methodTypeId)))
                fail(400, '请选择有效工作方法类型');
            if (section !== 'methods' && methodTypeId)
                fail(400, '该板块不使用工作方法类型');
            if (section === 'notices' && (activityId || activityDate || classification.activityType || classification.hostId || classification.departmentId))
                fail(400, '注意事项不使用活动分类');
            if (section === 'methods' && (activityId || activityDate || classification.activityType || classification.hostId || classification.departmentId))
                fail(400, '工作方法只使用方法类型');
            const fileIds = data.fileIds === undefined ? current?.files.map(f => f.id) ?? [] : data.fileIds;
            if (!Array.isArray(fileIds) || fileIds.length > 100 || fileIds.some(f => typeof f !== 'string' || !nullableId(f)) || new Set(fileIds).size !== fileIds.length)
                fail(400, '文件列表无效');
            const packageId = nullableId(data.packageFileId === undefined ? current?.packageFile?.id : data.packageFileId);
            if (packageId && fileIds.includes(packageId))
                fail(400, '资料和压缩包必须不同');
            if (section === 'notices' && (fileIds.length || packageId))
                fail(400, '注意事项不支持附件');
            if (section !== 'notices' && !fileIds.length)
                fail(400, '请至少上传一个资料文件');
            if (section === 'media' && !activityId)
                fail(400, '影像记录需要关联活动');
            const files = fileIds.map(fileId => this.registrationFile(actor, fileId, id));
            const packageFile = packageId ? this.registrationFile(actor, packageId, id) : null;
            if (packageFile && packageFile.type !== 'application/zip')
                fail(400, '可选资料包必须是 ZIP');
            if (section === 'media') {
                if (files.some(f => !f.type.startsWith('image/') && !f.type.startsWith('video/')))
                    fail(400, '影像仅支持图片或视频');
                const existing = this.db.prepare(`SELECT COUNT(*) AS count FROM organization_item_files j JOIN organization_files f ON f.id=j.file_id JOIN organization_items i ON i.id=j.item_id WHERE i.activity_id=? AND i.section='media' AND i.deleted_at IS NULL AND i.id!=? AND j.role='primary' AND f.type LIKE 'image/%'`).get(activityId, id ?? '') as {
                    count: number;
                };
                if (existing.count + files.filter(f => f.type.startsWith('image/')).length > 3)
                    fail(400, '每个活动最多三张代表照片');
            }
            const itemId = id ?? randomUUID(), now = new Date().toISOString(), { activityType, hostId, departmentId } = classification;
            const bind = this.db.prepare('UPDATE organization_files SET bound_item_id=? WHERE id=?');
            const insert = this.db.prepare('INSERT INTO organization_item_files(item_id,file_id,role,position) VALUES (?,?,?,?)');
            const kept = new Set<string>([...files.map(f => String(f.id)), ...(packageFile ? [String(packageFile.id)] : [])]);
            if (current) {
                const changed = this.db.prepare('UPDATE organization_items SET title=?,body=?,activity_type=?,host_id=?,department_id=?,method_type_id=?,activity_id=?,activity_date=?,updated_at=?,version=version+1 WHERE id=? AND version=? AND deleted_at IS NULL').run(title, body, activityType, hostId, departmentId, methodTypeId, activityId, activityDate, now, itemId, current.version);
                if (!changed.changes)
                    fail(409, '资料已被修改，请刷新后重试');
                const previousIds = (this.db.prepare('SELECT file_id FROM organization_item_files WHERE item_id=?').all(itemId) as Row[]).map(r => String(r.file_id));
                this.db.prepare('DELETE FROM organization_item_files WHERE item_id=?').run(itemId);
                // 换绑后释放不再引用的文件，让上传者可以复用；只解绑仍指向本条目的行。
                const unbind = this.db.prepare('UPDATE organization_files SET bound_item_id=NULL WHERE id=? AND bound_item_id=?');
                for (const fileId of previousIds)
                    if (!kept.has(fileId))
                        unbind.run(fileId, itemId);
            }
            else
                this.db.prepare('INSERT INTO organization_items(id,section,title,body,activity_type,host_id,department_id,method_type_id,activity_id,activity_date,author_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').run(itemId, section, title, body, activityType, hostId, departmentId, methodTypeId, activityId, activityDate, actor, now, now);
            files.forEach((f, index) => { bind.run(itemId, f.id); insert.run(itemId, f.id, 'primary', index); });
            if (packageFile) {
                bind.run(itemId, packageFile.id);
                insert.run(itemId, packageFile.id, 'package', files.length);
            }
            return this.item(itemId);
        })();
    }
    private registrationFile(actor: string, id: string, itemId?: string): Row { const row = this.db.prepare('SELECT * FROM organization_files WHERE id=?').get(id) as Row | undefined; if (!row || (row.bound_item_id ? row.bound_item_id !== itemId : row.uploaded_by !== actor))
        fail(400, '附件不是你的上传记录或已绑定其他资料'); return row; }
    deleteItem(id: string, expected: unknown) { const current = this.item(id); if (version(expected) !== current.version)
        fail(409, '资料已被修改，请刷新后重试'); const now = new Date().toISOString(); if (!this.db.prepare('UPDATE organization_items SET deleted_at=?,updated_at=?,version=version+1 WHERE id=? AND version=? AND deleted_at IS NULL').run(now, now, id, current.version).changes)
        fail(409, '资料已被修改，请刷新后重试'); return { ok: true }; }
    private activityDto(row: Row): Activity { const first = this.db.prepare(`SELECT f.* FROM organization_item_files j JOIN organization_files f ON f.id=j.file_id JOIN organization_items i ON i.id=j.item_id WHERE i.activity_id=? AND i.section='media' AND i.deleted_at IS NULL AND j.role='primary' AND f.type LIKE 'image/%' ORDER BY i.created_at,i.id,j.position LIMIT 1`).get(row.id) as Row | undefined; return { id: row.id, name: row.name, description: row.description, activityType: row.activity_type, hostId: row.host_id, departmentId: row.department_id, activityDate: row.activity_date, version: row.version, coverFile: first ? this.fileDto(first) : null }; }
    activity(id: string): Activity { const row = this.db.prepare('SELECT * FROM organization_activities WHERE id=?').get(id) as Row | undefined; if (!row)
        fail(404, '活动不存在'); return this.activityDto(row); }
    activityDetail(id: string) { return { ...this.activity(id), items: (this.db.prepare('SELECT i.*,u.name AS author_name FROM organization_items i JOIN users u ON u.id=i.author_id WHERE i.activity_id=? AND i.deleted_at IS NULL ORDER BY i.created_at DESC,i.id').all(id) as Row[]).map(r => this.itemDto(r)) }; }
    activities(query: unknown): Activity[] { const f = this.filters(query, ['activityType', 'hostId', 'departmentId', 'year']); let sql = 'SELECT * FROM organization_activities WHERE 1=1'; const args: string[] = []; const cols: Record<string, string> = { activityType: 'activity_type', hostId: 'host_id', departmentId: 'department_id' }; for (const [k, v] of Object.entries(f)) {
        sql += k === 'year' ? ' AND substr(activity_date,1,4)=?' : ` AND ${cols[k]}=?`;
        args.push(String(v));
    } sql += ' ORDER BY activity_date DESC,id'; return (this.db.prepare(sql).all(...args) as Row[]).map(r => this.activityDto(r)); }
    saveActivity(input: unknown, id?: string): Activity {
        return this.db.transaction(() => {
            const data = object(input, activityFields);
            const current = id ? this.activity(id) : null;
            if (current && version(data.expectedVersion) !== current.version)
                fail(409, '活动已被修改，请刷新后重试');
            if (!current && data.expectedVersion !== undefined)
                fail(400, '新活动不需要版本号');
            const name = text(data.name === undefined ? current?.name : data.name, '活动名称', 200), description = text(data.description === undefined ? (current?.description ?? '') : data.description, '活动概述', 200000, false), activityDate = date(data.activityDate === undefined ? current?.activityDate : data.activityDate);
            const { activityType, hostId, departmentId } = this.classification({ ...current, ...data });
            const activityId = id ?? randomUUID();
            if (current) {
                if (!this.db.prepare('UPDATE organization_activities SET name=?,description=?,activity_type=?,host_id=?,department_id=?,activity_date=?,version=version+1 WHERE id=? AND version=?').run(name, description, activityType, hostId, departmentId, activityDate, activityId, current.version).changes)
                    fail(409, '活动已被修改，请刷新后重试');
                this.db.prepare('UPDATE organization_items SET activity_type=?,host_id=?,department_id=?,activity_date=?,updated_at=?,version=version+1 WHERE activity_id=? AND deleted_at IS NULL').run(activityType, hostId, departmentId, activityDate, new Date().toISOString(), activityId);
            }
            else
                this.db.prepare('INSERT INTO organization_activities(id,name,description,activity_type,host_id,department_id,activity_date) VALUES (?,?,?,?,?,?,?)').run(activityId, name, description, activityType, hostId, departmentId, activityDate);
            return this.activity(activityId);
        })();
    }
    leaders(query: unknown) { const f = this.filters(query, ['hostId', 'departmentId']); let sql = 'SELECT id,host_id AS hostId,department_id AS departmentId,year,name FROM organization_leaders WHERE 1=1'; const args: string[] = []; if (f.hostId) {
        sql += ' AND host_id=?';
        args.push(String(f.hostId));
    } if (f.departmentId) {
        sql += ' AND department_id=?';
        args.push(String(f.departmentId));
    } sql += ' ORDER BY year DESC,name,id'; return this.db.prepare(sql).all(...args); }
    createLeader(input: unknown) { const d = object(input, ['hostId', 'departmentId', 'year', 'name']); const c = this.classification(d, false); if (!c.hostId || !c.departmentId)
        fail(400, '请先选择主办方及部门'); const result = { id: randomUUID(), hostId: c.hostId, departmentId: c.departmentId, year: year(d.year), name: text(d.name, '负责人姓名', 100) }; if (this.db.prepare('SELECT 1 FROM organization_leaders WHERE host_id=? AND department_id=? AND year=? AND name=?').get(result.hostId, result.departmentId, result.year, result.name))
        fail(409, '负责人记录已存在'); this.db.prepare('INSERT INTO organization_leaders(id,host_id,department_id,year,name) VALUES (?,?,?,?,?)').run(result.id, result.hostId, result.departmentId, result.year, result.name); return result; }
    deleteLeader(id: string) { if (!this.db.prepare('DELETE FROM organization_leaders WHERE id=?').run(id).changes)
        fail(404, '负责人记录不存在'); return { ok: true }; }
}
