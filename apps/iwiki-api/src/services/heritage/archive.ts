import { HeritageAccess } from './access.js';
import { choice, fail, nullable, object, text, version } from './contracts.js';

/** People and their evidence have stable identities, with an optional login-account link. */
export class HeritageArchive {
  constructor(private access: HeritageAccess) {}
  get db() { return this.access.db; }
  private person(personId: string) {
    const p = this.db.prepare(`SELECT p.id,p.name,p.organizationId,p.departmentId,p.contextLabel,
      p.roleTitle,p.termLabel,p.linkedUserId,p.version,u.name linkedUserName
      FROM heritage_archived_people p LEFT JOIN users u ON u.id=p.linkedUserId WHERE p.id=?`).get(personId) as any;
    if (!p) fail(404,'成员档案不存在');
    return p;
  }
  private canRead(user: string, person: any) {
    return person.linkedUserId === user || this.access.teacher(user) || this.access.isAdmin(user)
      || this.access.leads(user, person.organizationId, person.departmentId);
  }
  private canBind(user: string, person: any) {
    return this.access.teacher(user) || this.access.isAdmin(user) || this.access.orgLeader(user,person.organizationId);
  }
  list(user: string, organizationId: string) {
    this.access.user(user);
    this.access.organization(organizationId);
    const linked = this.db.prepare('SELECT 1 FROM heritage_archived_people WHERE organizationId=? AND linkedUserId=?').get(organizationId,user);
    if (!this.access.teacher(user) && !this.access.isAdmin(user) && !this.access.member(user,organizationId) && !linked)
      fail(403,'加入组织后可查看组织成员');
    // Basic roster is visible to organization members; full timelines remain independently scoped.
    return (this.db.prepare(`SELECT p.id,p.name,p.organizationId,p.departmentId,p.contextLabel,
      p.roleTitle,p.termLabel,p.linkedUserId,p.version,u.name linkedUserName,count(e.id) recordCount
      FROM heritage_archived_people p LEFT JOIN users u ON u.id=p.linkedUserId
      LEFT JOIN heritage_archived_entries e ON e.personId=p.id
      WHERE p.organizationId=? GROUP BY p.id ORDER BY p.name,p.id`).all(organizationId) as any[])
      .map(p => ({...p,canViewTimeline:this.canRead(user,p),canBind:this.canBind(user,p)}));
  }
  detail(user: string, personId: string) {
    this.access.user(user);
    const person = this.person(personId);
    if (!this.canRead(user,person)) fail(404,'档案不存在或无权查看');
    const entries = (this.db.prepare(`SELECT id,personId,title,date,dateLabel,evidenceKind,content,sources,createdAt
      FROM heritage_archived_entries WHERE personId=? ORDER BY date IS NULL,date DESC,id`).all(personId) as any[])
      .map(e => ({...e,sources:JSON.parse(e.sources)}));
    return {person:{...person,canViewTimeline:true,canBind:this.canBind(user,person)},entries};
  }
  bindingCandidates(user: string, personId: string, input: unknown) {
    this.access.user(user);
    const person=this.person(personId);
    if (!this.canBind(user,person)) fail(403,'需要教师、平台管理员或本组织负责人权限');
    const q=text(object(input,['q']).q,100);
    if (q.length<2) fail(400,'请输入至少两个字的昵称或账号ID');
    return this.db.prepare('SELECT id,name FROM users WHERE instr(name,?)>0 OR instr(id,?)>0 ORDER BY name,id LIMIT 20').all(q,q);
  }
  bind(user: string, personId: string, input: unknown) {
    this.access.user(user);
    const b=object(input,['userId','expectedVersion']);
    const userId=text(b.userId), expected=version(b.expectedVersion);
    return this.db.transaction(() => {
      const p=this.person(personId);
      if (!this.canBind(user,p)) fail(403,'需要教师、平台管理员或本组织负责人权限');
      if (p.version!==expected) fail(409,'成员状态已变化，请刷新后重试');
      if (p.linkedUserId) fail(409,'该成员已经绑定账号，请先核实身份');
      this.access.targetUser(userId);
      if (this.db.prepare('SELECT 1 FROM heritage_archived_people WHERE organizationId=? AND linkedUserId=?').get(p.organizationId,userId))
        fail(409,'该账号已经关联本组织的另一份成员档案');
      this.db.prepare('UPDATE heritage_archived_people SET linkedUserId=?,version=version+1 WHERE id=?').run(userId,personId);
      return {...this.person(personId),canViewTimeline:true,canBind:true};
    })();
  }
  /** Maintenance import only: no public write route, no account creation, no role grants. */
  importBatch(user: string, input: unknown) {
    this.access.user(user);
    if (!this.access.isAdmin(user)) fail(403,'需要平台管理员权限');
    const b = object(input,['batchId','people','entries']);
    const batchId = text(b.batchId,100);
    if (!Array.isArray(b.people) || b.people.length > 1000 || !Array.isArray(b.entries) || b.entries.length > 10000)
      fail(400,'导入档案数量无效');
    const safeId = (value: unknown) => {
      const id = text(value,100);
      if (!/^[a-zA-Z0-9_-]+$/.test(id)) fail(400,'档案编号无效');
      return id;
    };
    const people = b.people.map(value => {
      const p = object(value,['id','name','organizationId','departmentId','contextLabel']);
      const organizationId=text(p.organizationId),departmentId=nullable(p.departmentId);
      this.access.scope(organizationId,departmentId);
      return {id:safeId(p.id),organizationId,departmentId,name:text(p.name,50),contextLabel:text(p.contextLabel,200)};
    });
    const entries = b.entries.map(value => {
      const e=object(value,['id','personId','title','date','dateLabel','evidenceKind','content','sources']);
      const date=nullable(e.date);
      if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10)!==date))
        fail(400,'日期必须是有效的年月日；不确定时留空');
      if (!Array.isArray(e.sources) || e.sources.length===0 || e.sources.length>20) fail(400,'需要文件来源');
      const sources=e.sources.map(value => {
        const s=object(value,['file','sha256','locator']);
        const sha256=text(s.sha256,64);
        if (!/^[a-f0-9]{64}$/.test(sha256)) fail(400,'来源校验值无效');
        return {file:text(s.file,300),sha256,locator:text(s.locator,300)};
      });
      return {id:safeId(e.id),personId:safeId(e.personId),title:text(e.title,200),date,dateLabel:text(e.dateLabel,100),
        evidenceKind:choice(e.evidenceKind,['planned','reported','authored']),content:text(e.content,20000),sources:JSON.stringify(sources)};
    });
    return this.db.transaction(() => {
      let peopleInserted=0,entriesInserted=0;
      const createdAt=new Date().toISOString();
      const add=(table:string,row:Record<string,unknown>) => {
        const old=this.db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(row.id) as any;
        if (old) {
          if (Object.entries(row).some(([key,value])=>old[key]!==value)) fail(409,'导入内容与已有档案冲突，请人工复核');
          return 0;
        }
        const keys=[...Object.keys(row),'importedBy','batchId','createdAt'];
        this.db.prepare(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(()=>'?').join(',')})`)
          .run(...Object.values(row),user,batchId,createdAt);
        return 1;
      };
      for (const p of people) peopleInserted+=add('heritage_archived_people',p);
      for (const e of entries) {
        if (!this.db.prepare('SELECT 1 FROM heritage_archived_people WHERE id=?').get(e.personId)) fail(400,'记录对应的成员档案不存在');
        entriesInserted+=add('heritage_archived_entries',e);
      }
      return {peopleInserted,entriesInserted};
    })();
  }
}
