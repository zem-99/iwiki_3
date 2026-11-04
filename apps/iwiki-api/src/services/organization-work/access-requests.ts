import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { fail, object, text } from './contracts.js';
import type { OrganizationService } from './service.js';

interface RequestRow {
    id: string;
    user_id: string;
    user_name: string;
    message: string;
    status: 'pending' | 'approved' | 'rejected';
    created_at: string;
    decided_at: string | null;
    decided_by: string | null;
}
const select = 'SELECT r.*,u.name AS user_name FROM organization_access_requests r JOIN users u ON u.id=r.user_id';
function dto(row: RequestRow) {
    return { id: row.id, userId: row.user_id, userName: row.user_name, message: row.message,
        status: row.status, createdAt: row.created_at, decidedAt: row.decided_at, decidedBy: row.decided_by };
}

export class OrganizationAccessRequests {
    constructor(private db: Database.Database, private service: OrganizationService) {}

    own(actor: string) {
        const row = this.db.prepare(select + ' WHERE r.user_id=? ORDER BY r.created_at DESC,r.rowid DESC LIMIT 1').get(actor) as RequestRow | undefined;
        if (!row) return null;
        // The applicant needs the outcome, not the administrator's account ID.
        const { decidedBy: _privateActor, ...request } = dto(row);
        return request;
    }

    submit(actor: string, input: unknown) {
        const data = object(input, ['message']);
        const message = text(data.message, '申请说明', 500, false);
        return this.db.transaction(() => {
            if (this.service.access(actor).allowed) fail(409, '你已拥有组织库成员权限，无需申请');
            const pending = this.db.prepare(select + " WHERE r.user_id=? AND r.status='pending'").get(actor) as RequestRow | undefined;
            if (pending) return { request: dto(pending), created: false };
            const id = randomUUID();
            this.db.prepare("INSERT INTO organization_access_requests(id,user_id,message,status,created_at) VALUES (?,?,?,'pending',?)")
                .run(id, actor, message, new Date().toISOString());
            return { request: dto(this.db.prepare(select + ' WHERE r.id=?').get(id) as RequestRow), created: true };
        })();
    }

    list(actor: string) {
        this.service.requireAdmin(actor);
        // Pending applications precede recent history, so older requests stay visible.
        return (this.db.prepare(select + " ORDER BY CASE r.status WHEN 'pending' THEN 0 ELSE 1 END,r.created_at DESC,r.rowid DESC LIMIT 200").all() as RequestRow[]).map(dto);
    }

    decide(actor: string, id: string, decision: 'approve' | 'reject', input: unknown) {
        this.service.requireAdmin(actor);
        object(input, []);
        return this.db.transaction(() => {
            const row = this.db.prepare(select + ' WHERE r.id=?').get(id) as RequestRow | undefined;
            if (!row) fail(404, '申请不存在');
            if (row.status !== 'pending') fail(409, '该申请已处理，请刷新列表');
            const now = new Date().toISOString();
            this.db.prepare("UPDATE organization_access_requests SET status=?,decided_at=?,decided_by=? WHERE id=? AND status='pending'")
                .run(decision === 'approve' ? 'approved' : 'rejected', now, actor, id);
            if (decision === 'approve') {
                this.db.prepare('INSERT INTO organization_members(user_id,enabled,updated_by,updated_at) VALUES (?,1,?,?) ON CONFLICT(user_id) DO UPDATE SET enabled=1,updated_by=excluded.updated_by,updated_at=excluded.updated_at')
                    .run(row.user_id, actor, now);
            }
            return dto(this.db.prepare(select + ' WHERE r.id=?').get(id) as RequestRow);
        })();
    }
}
