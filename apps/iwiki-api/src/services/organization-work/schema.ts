import type Database from 'better-sqlite3';
export const activityTypes = ['社会实践活动', '文艺演出活动', '体育活动', '技术竞赛活动', '讲座活动', '会议活动', '休闲娱乐活动', '其他活动'];
export const hosts = [
    { id: 'student-union', name: '学生会主办', departments: [{ id: 'practice', name: '实践部主办' }, { id: 'technology', name: '技术部主办' }, { id: 'career', name: '学职部主办' }, { id: 'culture-sports', name: '文体部主办' }, { id: 'media', name: '青媒部主办' }, { id: 'other', name: '其他部主办' }] },
    { id: 'turing', name: '图灵科竞协会主办', departments: [{ id: 'organization', name: '组织部主办' }, { id: 'technology', name: '技术部主办' }, { id: 'publicity', name: '宣传部主办' }, { id: 'other', name: '其他部主办' }] },
    { id: 'bluehub', name: 'bluehub逸创社主办', departments: [{ id: 'membership', name: '会员板块主办' }, { id: 'salon', name: '会客厅板块主办' }, { id: 'ai-so-easy', name: 'ai so easy板块主办' }, { id: 'publicity', name: '宣传板块主办' }, { id: 'other', name: '其他板块主办' }] },
];
const methods = [['reimbursement', '资金报销流程'], ['volunteer-hours', '志愿时上报流程'], ['venue', '场地申请流程'], ['guest', '嘉宾对接流程'], ['photography', '活动拍摄方法'], ['training', '其他培训内容']];
export function initOrganizationSchema(db: Database.Database): void {
    db.exec(`
 CREATE TABLE IF NOT EXISTS organization_members(user_id TEXT PRIMARY KEY REFERENCES users(id),enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),updated_by TEXT REFERENCES users(id),updated_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS organization_access_requests(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),message TEXT NOT NULL DEFAULT '',status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected')),created_at TEXT NOT NULL,decided_at TEXT,decided_by TEXT REFERENCES users(id));
 CREATE UNIQUE INDEX IF NOT EXISTS idx_organization_request_pending ON organization_access_requests(user_id) WHERE status='pending';
 CREATE INDEX IF NOT EXISTS idx_organization_request_user ON organization_access_requests(user_id,created_at DESC);
 CREATE TABLE IF NOT EXISTS organization_method_types(id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE,position INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS organization_blobs(sha256 TEXT PRIMARY KEY,size INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS organization_files(id TEXT PRIMARY KEY,name TEXT NOT NULL,type TEXT NOT NULL,size INTEGER NOT NULL,sha256 TEXT NOT NULL REFERENCES organization_blobs(sha256),uploaded_by TEXT NOT NULL REFERENCES users(id),created_at TEXT NOT NULL,bound_item_id TEXT);
 CREATE TABLE IF NOT EXISTS organization_activities(id TEXT PRIMARY KEY,name TEXT NOT NULL,description TEXT NOT NULL,activity_type TEXT NOT NULL,host_id TEXT NOT NULL,department_id TEXT,activity_date TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1);
 CREATE TABLE IF NOT EXISTS organization_items(id TEXT PRIMARY KEY,section TEXT NOT NULL CHECK(section IN ('plans','methods','notices','media')),title TEXT NOT NULL,body TEXT NOT NULL,activity_type TEXT,host_id TEXT,department_id TEXT,method_type_id TEXT REFERENCES organization_method_types(id),activity_id TEXT REFERENCES organization_activities(id),activity_date TEXT,author_id TEXT NOT NULL REFERENCES users(id),created_at TEXT NOT NULL,updated_at TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1,deleted_at TEXT);
 CREATE TABLE IF NOT EXISTS organization_item_files(item_id TEXT NOT NULL REFERENCES organization_items(id),file_id TEXT NOT NULL REFERENCES organization_files(id),role TEXT NOT NULL CHECK(role IN ('primary','package')),position INTEGER NOT NULL,PRIMARY KEY(item_id,file_id));
 CREATE TABLE IF NOT EXISTS organization_leaders(id TEXT PRIMARY KEY,host_id TEXT NOT NULL,department_id TEXT NOT NULL,year INTEGER NOT NULL,name TEXT NOT NULL,UNIQUE(host_id,department_id,year,name));
 CREATE INDEX IF NOT EXISTS idx_organization_items_activity ON organization_items(activity_id,deleted_at);
 CREATE INDEX IF NOT EXISTS idx_organization_items_section ON organization_items(section,deleted_at);
 CREATE INDEX IF NOT EXISTS idx_organization_uploads_actor ON organization_files(uploaded_by,created_at);
 `);
    const seed = db.prepare('INSERT OR IGNORE INTO organization_method_types(id,name,position) VALUES (?,?,?)');
    db.transaction(() => methods.forEach(([id, name], i) => seed.run(id, name, i)))();
}
