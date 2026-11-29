import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PartyAccess } from './access.js';
import { CLASS_MATERIALS_MAX_BYTES as MAX_BYTES, packClassMaterialsZip, type ClassMaterial } from './class-materials.js';
import { date, fail, now, object, PartyError, text } from './contracts.js';
import { PERSONAL_FORM_VERSION, personalFormNames, PersonalFormInputError, renderPersonalDocx, type PersonalFormInput } from './personal-recommendation.js';
import { SavedPartySignatures, type MaterialActor, type SavedSignature } from './saved-signatures.js';

export type SignoffPart = { id: string; split?: { axis: 'x' | 'y'; fraction: number } };
type MaterialInput = {
  classId: string; meetingId: string; reviewerId: string; classLabel: string;
  photos: string[]; attendance: SignoffPart[]; recommendedOn: string;
  meeting: { branch: string; meetingTime: string; location: string; totalMembers: number; attendance: number; news: string;
    members: Array<{ name: string; id: string; date: string; votes: string; result: string }> };
  candidates: Array<{ id: string; passed: boolean; profile: PersonalFormInput['profile'] }>;
  passedCount?: number;
};
type Phase = 'building' | 'failed' | 'draft' | 'archiving' | 'archived' | 'revoked';
type ReleaseRow = {
  id: string; organizationId: string; ownerId: string; classId: string; meetingId: string; reviewerId: string;
  state: Phase; requestId: string; fingerprint: string; input: string; secretaryId: string; teacherId: string | null;
  draft: string | null; archive: string | null; updatedAt: string; createdAt: string; message: string | null;
};
type FileInfo = { id: string; name: string; sha256: string; size: number };
type Manifest = { revision: string; files: FileInfo[]; personalFormVersion?: string };
type Rendered = { word: Buffer; pdf: Buffer };

export interface MaterialRenderers {
  meeting(input: MaterialInput, secretary: SavedSignature): Promise<Rendered>;
  personal(word: Buffer): Promise<Buffer>;
}

const idPattern = /^[a-zA-Z0-9_-]{1,80}$/;
const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const parsed = (value: string) => JSON.parse(value) as MaterialInput;
const manifestOf = (value: string) => JSON.parse(value) as Manifest;
const profileFields = ['sex', 'ethnicity', 'major', 'birthMonth', 'education', 'nativePlace', 'leaguePosition'];
const LEASE_MS = 90_000;
const LEGACY_STALE_MS = 60 * 60_000;

function reference(value: unknown) {
  if (typeof value !== 'string' || !idPattern.test(value)) fail(400, '会议、班级或人员标识无效。');
  return value;
}

function numberField(value: unknown, min: number, max: number, label: string) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    fail(400, label + '无效。');
  }
  return value;
}

function named(value: string) {
  const name = value.normalize('NFC').replace(/[\\/:*?"<>|\p{Cc}\p{Cf}]/gu, '＿').trim();
  if (!name || /^\./.test(name) || Buffer.byteLength(name) > 180) fail(422, '材料文件名超长或无效。');
  return name;
}

export class PartyMaterialReleases {
  readonly signatures: SavedPartySignatures;
  private nextRetentionCheck = 0;
  private retentionRunning = false;

  constructor(private readonly access: PartyAccess, readonly root: string) {
    this.signatures = new SavedPartySignatures(access, join(root, '..'));
    access.db.exec(`
      CREATE TABLE IF NOT EXISTS party_material_releases (
        id TEXT PRIMARY KEY, organizationId TEXT NOT NULL, ownerId TEXT NOT NULL REFERENCES users(id),
        classId TEXT NOT NULL REFERENCES party_classes(id), meetingId TEXT NOT NULL, reviewerId TEXT NOT NULL REFERENCES users(id),
        requestId TEXT NOT NULL, fingerprint TEXT NOT NULL, input TEXT NOT NULL, secretaryId TEXT NOT NULL,
        teacherId TEXT, state TEXT NOT NULL, draft TEXT, archive TEXT, message TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL,
        leaseUntil TEXT,
        UNIQUE(organizationId, ownerId, requestId)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS party_material_one_build ON party_material_releases((1))
        WHERE state IN ('building','archiving');
      CREATE INDEX IF NOT EXISTS party_material_scope ON party_material_releases(organizationId,classId,meetingId);
      CREATE TABLE IF NOT EXISTS party_material_editors (
        organizationId TEXT NOT NULL, ownerId TEXT NOT NULL REFERENCES users(id), classId TEXT NOT NULL REFERENCES party_classes(id),
        version INTEGER NOT NULL, content BLOB NOT NULL,
        PRIMARY KEY (organizationId, ownerId, classId)
      );
    `);
    this.db.transaction(() => {
      const columns = this.db.pragma('table_info(party_material_releases)') as Array<{ name: string }>;
      if (!columns.some(column => column.name === 'leaseUntil')) {
        this.db.exec('ALTER TABLE party_material_releases ADD COLUMN leaseUntil TEXT');
      }
      if (!columns.some(column => column.name === 'purgedAt')) {
        this.db.exec('ALTER TABLE party_material_releases ADD COLUMN purgedAt TEXT');
      }
    }).immediate();
    this.recoverInterrupted();
    this.checkRetention();
    const retention = process.env.IWIKI_PARTY_REVOKED_RETENTION_DAYS;
    if (retention && /^\d{1,4}$/.test(retention)) {
      setInterval(() => this.checkRetention(), 300_000).unref();
    } else {
      console.warn('[party materials] archived-file cleanup disabled: configure IWIKI_PARTY_REVOKED_RETENTION_DAYS');
    }
  }

  private get db() { return this.access.db; }

  private member(org: string, user: string) {
    return !!this.db.prepare('SELECT 1 FROM org_members WHERE org_id=? AND user_id=?').get(org, user);
  }

  reviewers(actor: MaterialActor) {
    const rows = this.db.prepare(`
      SELECT t.userId AS id,p.realName AS name FROM party_teachers t
      JOIN org_members m ON t.userId=m.user_id JOIN party_profiles p ON t.userId=p.userId
      WHERE m.org_id=? AND t.userId<>? ORDER BY p.realName,t.userId
    `).all(actor.organizationId, actor.userId) as Array<{ id: string; name: string }>;
    return rows.filter(user => this.access.role(user.id) === 'teacher');
  }

  private accessAs(actor: MaterialActor, release: ReleaseRow) {
    if (release.organizationId !== actor.organizationId || !this.member(actor.organizationId, actor.userId) ||
        this.access.role(actor.userId) !== actor.role) return false;
    if (actor.role === 'teacher') return release.reviewerId === actor.userId;
    return actor.role === 'secretary' && release.ownerId === actor.userId &&
      this.access.secretaryClassIds(actor.userId).includes(release.classId);
  }

  private get(id: string, actor: MaterialActor) {
    const row = this.db.prepare('SELECT * FROM party_material_releases WHERE id=?').get(id) as ReleaseRow | undefined;
    if (!row || !this.accessAs(actor, row)) fail(404, '材料批次不存在或不可访问。');
    return row;
  }

  private present(row: ReleaseRow, actor: MaterialActor) {
    const input = parsed(row.input);
    const available = actor.role === 'teacher' && row.state === 'archived' ? row.archive : row.draft;
    const manifest = available && row.state !== 'revoked' ? manifestOf(available) : undefined;
    return { id: row.id, state: row.state, classLabel: input.classLabel, meetingId: row.meetingId,
      recommendedOn: input.recommendedOn, message: row.message, createdAt: row.createdAt,
      passed: input.passedCount ?? input.candidates.filter(item => item.passed).length, revision: manifest?.revision,
      files: manifest?.files.map(({ id, name, size }) => ({ id, name, size })) ?? [] };
  }

  list(actor: MaterialActor) {
    this.recoverInterrupted();
    this.checkRetention();
    const column = actor.role === 'teacher' ? 'reviewerId' : 'ownerId';
    const rows = this.db.prepare(`
      SELECT * FROM party_material_releases WHERE organizationId=? AND ${column}=? ORDER BY rowid DESC LIMIT 40
    `).all(actor.organizationId, actor.userId) as ReleaseRow[];
    return rows.filter(row => this.accessAs(actor, row)).map(row => this.present(row, actor));
  }

  status(actor: MaterialActor, id: string) {
    const row = this.get(id, actor);
    if (row.state !== 'building' && row.state !== 'archiving') return this.present(row, actor);
    this.recoverInterrupted();
    return this.present(this.get(id, actor), actor);
  }

  prepareMeeting(actor: MaterialActor, value: unknown, photos: string[], attendance: SignoffPart[]) {
    return this.validate(actor, value, photos, attendance, false);
  }

  private editorScope(actor: MaterialActor, classId: string) {
    if (actor.role !== 'secretary' || !this.access.secretaryClassIds(actor.userId).includes(classId)) {
      fail(404, '本班草稿不可访问。');
    }
    return [actor.organizationId, actor.userId, classId];
  }

  editor(actor: MaterialActor, classId: string) {
    const row = this.db.prepare(`
      SELECT version,content FROM party_material_editors WHERE organizationId=? AND ownerId=? AND classId=?
    `).get(...this.editorScope(actor, classId)) as { version: number; content: Buffer | string } | undefined;
    if (!row) return { version: 0, data: null };
    const data = typeof row.content === 'string' ? JSON.parse(row.content) as unknown :
      this.signatures.readEditor(actor, classId, row.content);
    return { version: row.version, data };
  }

  saveEditor(actor: MaterialActor, classId: string, input: unknown) {
    const key = this.editorScope(actor, classId);
    const { expectedVersion, data } = object(input, ['expectedVersion', 'data']);
    const version = numberField(expectedVersion, 0, Number.MAX_SAFE_INTEGER - 1, '草稿版本');
    const { form, candidates } = object(data, ['form', 'candidates']);
    const strings = ['meetingId', 'reviewerId', 'meetingDate', 'time', 'location', 'news'];
    const counts = ['totalMembers', 'attendance'];
    const values = object(form, [...strings, ...counts]);
    if (strings.some(field => typeof values[field] !== 'string') ||
        counts.some(field => values[field] !== '' && !Number.isSafeInteger(values[field]))) {
      fail(400, '会议草稿字段格式无效。');
    }
    if (!Array.isArray(candidates) || candidates.length > 24) fail(400, '候选人草稿格式无效。');
    for (const item of candidates) {
      const fields = object(item, ['userId', 'applicationDate', 'votes', 'passed', 'profile']);
      reference(fields.userId);
      const profile = object(fields.profile, profileFields);
      if (typeof fields.applicationDate !== 'string' || typeof fields.passed !== 'boolean' ||
          (fields.votes !== '' && !Number.isSafeInteger(fields.votes)) ||
          Object.values(profile).some(value => typeof value !== 'string')) fail(400, '候选人草稿字段格式无效。');
    }
    const content = this.signatures.protectEditor(actor, classId, JSON.stringify(data));
    return this.db.transaction(() => {
      const row = this.db.prepare(`
        SELECT version FROM party_material_editors WHERE organizationId=? AND ownerId=? AND classId=?
      `).get(...key) as { version: number } | undefined;
      if ((row?.version ?? 0) !== version) fail(409, '草稿已在其他页面更新，请重新打开核对。');
      this.db.prepare(`
        INSERT INTO party_material_editors(organizationId,ownerId,classId,version,content) VALUES(?,?,?,?,?)
        ON CONFLICT(organizationId,ownerId,classId) DO UPDATE SET version=excluded.version,content=excluded.content
      `).run(...key, version + 1, content);
      return { version: version + 1 };
    }).immediate();
  }

  private validate(actor: MaterialActor, value: unknown, photos: string[], attendance: SignoffPart[], requireReviewer = true): MaterialInput {
    const b = object(value, ['classId', 'meetingId', 'reviewerId', 'meetingDate', 'time',
      'location', 'totalMembers', 'attendance', 'news', 'candidates']);
    const classId = reference(b.classId);
    const reviewerId = requireReviewer ? reference(b.reviewerId) : '';
    if (actor.role !== 'secretary' || !this.access.secretaryClassIds(actor.userId).includes(classId)) {
      fail(403, '团支书只能提交本班的会议材料。');
    }
    if (requireReviewer && !this.reviewers(actor).some(reviewer => reviewer.id === reviewerId)) fail(403, '请选择本组织的指导老师。');
    const klass = this.access.class(classId);
    const classLabel = named(klass.grade + klass.name);
    const totalMembers = numberField(b.totalMembers, 1, 1000, '团员总数');
    const attended = numberField(b.attendance, 1, totalMembers, '实到人数');
    if (attended * 3 <= totalMembers * 2) fail(422, '出席人数须严格超过团员总数的三分之二。');
    const recommendedOn = date(b.meetingDate);
    const time = text(b.time, 5);
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) fail(400, '会议时间应为 HH:mm。');
    if (!Array.isArray(b.candidates) || !b.candidates.length || b.candidates.length > 24) fail(400, '会议名单应包含 1 至 24 人。');
    const ids = new Set<string>();
    const numbers = new Set<string>();
    const candidates: MaterialInput['candidates'] = [];
    const members: MaterialInput['meeting']['members'] = [];
    for (const [index, value] of b.candidates.entries()) {
      const c = object(value, ['userId', 'applicationDate', 'votes', 'passed', 'profile']);
      const id = reference(c.userId);
      const membership = this.access.membership(id);
      if (!membership || membership.classId !== classId || !this.member(actor.organizationId, id)) {
        fail(422, '第 ' + (index + 1) + ' 位候选人不属于该班。');
      }
      const studentNo = membership.studentNo as string;
      const name = this.access.realName(id);
      if (!name || !studentNo || ids.has(id) || numbers.has(studentNo)) fail(422, '候选人实名或学号缺失或重复。');
      ids.add(id);
      numbers.add(studentNo);
      if (typeof c.passed !== 'boolean') fail(400, '请填写每人的投票结果。');
      const fields = object(c.profile ?? {}, profileFields);
      const profile: PersonalFormInput['profile'] = { name };
      for (const field of profileFields as Array<keyof typeof profile>) {
        if (fields[field] !== undefined) profile[field] = text(fields[field], 100);
      }
      const applied = date(c.applicationDate);
      if (applied > recommendedOn) fail(422, name + '的申请入党日期晚于会议日期。');
      const [year, month, day] = applied.split('-');
      candidates.push({ id, passed: c.passed, profile });
      members.push({ name, id: studentNo, date: year + '年' + Number(month) + '月' + Number(day) + '日',
        votes: String(numberField(c.votes, 0, attended, '票数')), result: c.passed ? '同意' : '不同意' });
    }
    const location = text(b.location, 48);
    const news = text(b.news, 1800).replace(/\r\n?/g, '\n');
    if (/[\p{Cc}\p{Cf}]/u.test(news.replace(/\n/g, '')) ||
        /[\p{Cc}\p{Cf}]/u.test(location)) fail(400, '会议文字包含不支持的字符。');
    return { classId, meetingId: reference(b.meetingId), reviewerId, classLabel, recommendedOn, photos, attendance, candidates,
      meeting: { branch: '软件工程学院' + classLabel + '团支部', meetingTime: recommendedOn + ' ' + time,
        location, totalMembers, attendance: attended, news, members } };
  }

  private recoverInterrupted() {
    const stale = new Date(Date.now() - LEGACY_STALE_MS).toISOString();
    const at = now();
    this.db.prepare(`
      UPDATE party_material_releases SET state=CASE state WHEN 'archiving' THEN 'draft' ELSE 'failed' END,
        message='生成进程中断，请重试。',updatedAt=?,leaseUntil=NULL
      WHERE state IN ('building','archiving')
        AND (leaseUntil <= ? OR (leaseUntil IS NULL AND updatedAt < ?))
    `).run(at, at, stale);
  }

  private requireIdle() {
    if (this.db.prepare("SELECT 1 FROM party_material_releases WHERE state IN ('building','archiving')").get()) {
      fail(409, '已有材料正在生成，请稍后重试。');
    }
  }

  submit(actor: MaterialActor, requestId: unknown, value: unknown, photos: string[], attendance: SignoffPart[],
    authorizeAssets: () => void, render: MaterialRenderers) {
    const key = reference(requestId);
    const input = this.validate(actor, value, photos, attendance);
    const serialized = JSON.stringify(input);
    const fingerprint = hash(serialized);
    const start = this.db.transaction(() => {
      this.recoverInterrupted();
      const existing = this.db.prepare(`
        SELECT * FROM party_material_releases WHERE organizationId=? AND ownerId=? AND requestId=?
      `).get(actor.organizationId, actor.userId, key) as ReleaseRow | undefined;
      if (existing && existing.fingerprint !== fingerprint) fail(409, '提交编号已经用于另一份材料，请创建新版本。');
      if (existing && existing.state !== 'failed') return { row: existing, run: false };
      this.requireIdle();
      authorizeAssets();
      const signature = this.signatures.current(actor);
      if (!signature) fail(422, '请先在签字照片页面保存本人的电子签名。');
      const id = existing?.id ?? randomUUID();
      const at = now();
      this.db.prepare(`
        INSERT INTO party_material_releases(id,organizationId,ownerId,classId,meetingId,reviewerId,requestId,
          fingerprint,input,secretaryId,state,createdAt,updatedAt,leaseUntil)
        VALUES (?,?,?,?,?,?,?,?,?,?,'building',?,?,?)
        ON CONFLICT(id) DO UPDATE SET state='building',secretaryId=excluded.secretaryId,
          message=NULL,updatedAt=excluded.updatedAt,leaseUntil=excluded.leaseUntil
      `).run(id, actor.organizationId, actor.userId, input.classId, input.meetingId, input.reviewerId, key,
        fingerprint, serialized, signature.id, at, at, new Date(Date.now() + LEASE_MS).toISOString());
      this.access.audit(actor.userId, 'materials.freeze', 'materialRelease', id, { classId: input.classId, signatureId: signature.id });
      return { row: this.get(id, actor), run: true };
    }).immediate();
    if (start.run) void this.build(start.row, actor, render, false);
    return this.present(start.row, actor);
  }

  approve(actor: MaterialActor, id: string, revision: unknown, render: MaterialRenderers) {
    if (actor.role !== 'teacher') fail(403, '仅指定指导老师可确认归档。');
    const start = this.db.transaction(() => {
      this.recoverInterrupted();
      const row = this.get(id, actor);
      if (!row.draft || manifestOf(row.draft).revision !== revision) fail(409, '草稿版本已变化，请刷新后重新核对。');
      if (row.state === 'archived' || row.state === 'archiving') return { row, run: false };
      if (row.state !== 'draft') fail(409, '当前批次没有可确认的草稿。');
      const draft = manifestOf(row.draft);
      if (draft.files.some(file => file.id.startsWith('person-')) && draft.personalFormVersion !== PERSONAL_FORM_VERSION) {
        fail(409, '个人表模板已更新，请团支书重新生成草稿后再确认。');
      }
      this.requireIdle();
      const signature = this.signatures.current(actor);
      if (!signature) fail(422, '请先在签字照片页面保存本人的电子签名。');
      this.db.prepare("UPDATE party_material_releases SET teacherId=?,state='archiving',updatedAt=?,message=NULL,leaseUntil=? WHERE id=?")
        .run(signature.id, now(), new Date(Date.now() + LEASE_MS).toISOString(), id);
      this.access.audit(actor.userId, 'materials.approve', 'materialRelease', id, { signatureId: signature.id });
      return { row: this.get(id, actor), run: true };
    }).immediate();
    if (start.run) void this.build(start.row, actor, render, true);
    return this.present(start.row, actor);
  }

  revoke(actor: MaterialActor, id: string) {
    this.db.transaction(() => {
      const row = this.get(id, actor);
      if (actor.role !== 'teacher' || row.state !== 'archived') fail(409, '仅指定指导老师可撤回已归档材料。');
      this.db.prepare("UPDATE party_material_releases SET state='revoked',updatedAt=? WHERE id=?").run(now(), id);
      this.access.audit(actor.userId, 'materials.revoke', 'materialRelease', id, {});
    }).immediate();
    this.checkRetention(true);
  }

  private checkRetention(force = false) {
    const days = process.env.IWIKI_PARTY_REVOKED_RETENTION_DAYS;
    if (!days || !/^\d{1,4}$/.test(days) || this.retentionRunning || (!force && Date.now() < this.nextRetentionCheck)) return;
    this.nextRetentionCheck = Date.now() + 300_000;
    this.retentionRunning = true;
    const cutoff = new Date(Date.now() - Number(days) * 86_400_000).toISOString();
    void this.purgeRevoked(cutoff).catch(() => {
      console.error('[party materials] retention cleanup failed');
    }).finally(() => { this.retentionRunning = false; });
  }

  private async purgeRevoked(cutoff: string) {
    const rows = this.db.prepare(`
      SELECT id,draft,archive,input FROM party_material_releases WHERE state='revoked' AND purgedAt IS NULL AND updatedAt <= ? LIMIT 40
    `).all(cutoff) as Pick<ReleaseRow, 'id' | 'draft' | 'archive' | 'input'>[];
    const validRevision = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
    for (const row of rows) {
      if (!validRevision.test(row.id)) continue;
      for (const value of [row.archive, row.draft]) {
        if (!value) continue;
        const manifest = manifestOf(value);
        if (!validRevision.test(manifest.revision)) fail(500, '归档版本无效。');
        const directory = join(this.root, row.id, manifest.revision);
        const resolved = await realpath(directory).catch((error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return undefined;
          throw error;
        });
        if (!resolved) continue;
        if (resolved !== directory) fail(500, '归档存储路径无效。');
        await rm(directory, { recursive: true, force: true });
      }
      const input = parsed(row.input);
      const retained = { classLabel: input.classLabel, recommendedOn: input.recommendedOn,
        passedCount: input.candidates.filter(item => item.passed).length };
      this.db.prepare("UPDATE party_material_releases SET purgedAt=?,input=?,draft=NULL,archive=NULL WHERE id=? AND state='revoked'")
        .run(now(), JSON.stringify(retained), row.id);
    }
  }

  private async stored(row: ReleaseRow, manifest: Manifest, entry: FileInfo) {
    const path = join(this.root, row.id, manifest.revision, entry.name);
    const info = await lstat(path).catch(() => null);
    if (!info?.isFile() || info.isSymbolicLink() || info.size !== entry.size || await realpath(path) !== path) {
      fail(409, '成品文件与保存版本不符。');
    }
    const data = await readFile(path);
    if (data.length !== entry.size || hash(data) !== entry.sha256) fail(409, '成品文件完整性校验失败。');
    return data;
  }

  async readFile(actor: MaterialActor, id: string, fileId: string, revision: string) {
    const row = this.get(id, actor);
    const value = actor.role === 'teacher' && row.state === 'archived' ? row.archive : row.draft;
    if (!value || row.state === 'revoked') fail(404, '材料尚未生成或已撤回。');
    const manifest = manifestOf(value);
    const entry = manifest.files.find(file => file.id === fileId);
    if (!entry || revision !== manifest.revision) fail(404, '材料版本已更新或不可访问。');
    const data = await this.stored(row, manifest, entry);
    const latest = this.get(id, actor);
    if (latest.state !== row.state || latest.draft !== row.draft || latest.archive !== row.archive) {
      fail(409, '材料状态发生变化，请刷新。');
    }
    this.access.audit(actor.userId, 'materials.read', 'materialRelease', id, { revision, fileId });
    return { data, name: entry.name };
  }

  published() {
    const rows = this.db.prepare("SELECT * FROM party_material_releases WHERE state='archived'").all() as ReleaseRow[];
    return rows.filter(row => row.archive && this.member(row.organizationId, row.reviewerId) &&
      this.access.role(row.reviewerId) === 'teacher').map(row => {
      const manifest = manifestOf(row.archive!);
      return { id: row.id, classId: row.classId, label: parsed(row.input).classLabel,
        revision: manifest.revision, archivedAt: row.updatedAt, meetingId: row.meetingId,
        organizationId: row.organizationId, reviewers: [row.reviewerId], approved: true,
        files: manifest.files.filter(file => file.name.endsWith('.docx')),
        root: this.root };
    });
  }

  private async build(row: ReleaseRow, actor: MaterialActor, render: MaterialRenderers, archive: boolean) {
    const phase = archive ? 'archiving' : 'building';
    const heartbeat = setInterval(() => {
      try {
        const at = now();
        this.db.prepare(`
          UPDATE party_material_releases SET leaseUntil=? WHERE id=? AND state=? AND updatedAt=? AND leaseUntil>?
        `).run(new Date(Date.now() + LEASE_MS).toISOString(), row.id, phase, row.updatedAt, at);
      } catch {
        // A missed renewal expires through the same recovery path as a stopped worker.
      }
    }, 15_000);
    heartbeat.unref();
    const revision = randomUUID();
    const directory = join(this.root, row.id, revision);
    const input = parsed(row.input);
    const secretaryActor = { organizationId: row.organizationId, userId: row.ownerId, role: 'secretary' as const };
    let secretary: SavedSignature | undefined;
    let teacher: SavedSignature | undefined;
    let installed = false;
    try {
      if (!this.accessAs(actor, row)) fail(403, '材料授权已变化。');
      secretary = this.signatures.readForRender(secretaryActor, row.secretaryId);
      if (archive) teacher = this.signatures.readForRender(actor, row.teacherId!);
      const passing = input.candidates.filter(candidate => candidate.passed);
      const personal = personalFormNames(input.classLabel, passing.map(item => ({ id: item.id, name: item.profile.name! })));
      const manifest: Manifest = { revision, files: [], personalFormVersion: PERSONAL_FORM_VERSION };
      const packFiles: ClassMaterial[] = [];
      const entries: Array<{ id: string; name: string; label: string }> = [];
      const scope = { classId: row.classId, batchId: row.id };
      let total = 0;
      await mkdir(directory, { recursive: true, mode: 0o700 });
      if (await realpath(directory) !== directory) fail(503, '私有材料目录不可用。');
      const write = async (id: string, name: string, content: Buffer) => {
        total += content.length;
        if (content.length > MAX_BYTES || total > 2 * MAX_BYTES) fail(413, '本批次的 Word 和预览超过容量。');
        await writeFile(join(directory, name), content, { mode: 0o600, flag: 'wx' });
        manifest.files.push({ id, name, sha256: hash(content), size: content.length });
      };
      const pair = async (id: string, baseName: string, word: Buffer, pdf: Buffer) => {
        const name = named(baseName + '.docx');
        await write(id + '-word', name, word);
        await write(id + '-pdf', named(baseName + '.pdf'), pdf);
        entries.push({ id, name, label: baseName });
        packFiles.push({ ...scope, id, bytes: word });
      };
      const meetingName = input.classLabel + '软件工程学院团支部推优入党会议登记表';
      // Validate every eligible profile before scheduling Office conversion.
      const words = [];
      const approvedOn = new Date(Date.parse(row.updatedAt) + 8 * 60 * 60_000).toISOString().slice(0, 10);
      for (const candidate of passing) {
        try {
          const word = await renderPersonalDocx({ profile: candidate.profile, recommendedOn: input.recommendedOn,
            signatures: { secretary: { ...secretary, date: input.recommendedOn },
              organizer: teacher && { ...teacher, date: approvedOn } } });
          words.push({ candidate, word });
        } catch (error) {
          if (error instanceof PersonalFormInputError) fail(422, candidate.profile.name + '：' + error.message);
          throw error;
        }
      }
      if (archive) {
        const draft = manifestOf(row.draft!);
        const word = draft.files.find(file => file.id === 'meeting-word')!;
        const pdf = draft.files.find(file => file.id === 'meeting-pdf')!;
        await pair('meeting', meetingName, await this.stored(row, draft, word), await this.stored(row, draft, pdf));
      } else {
        const report = await render.meeting(input, secretary);
        await pair('meeting', meetingName, report.word, report.pdf);
      }
      for (const { candidate, word } of words) await pair('person-' + candidate.id, personal.get(candidate.id)!, word, await render.personal(word));
      const fileName = named(input.classLabel + '推优材料.zip');
      await write('zip', fileName, await packClassMaterialsZip({ ...scope, entries, fileName }, packFiles));
      this.db.transaction(() => {
        this.recoverInterrupted();
        const current = this.get(row.id, actor);
        if (current.state !== phase || current.updatedAt !== row.updatedAt) fail(409, '本次任务已失效。');
        if (!this.accessAs(secretaryActor, row) || this.signatures.current(secretaryActor)?.id !== row.secretaryId ||
            (archive && this.signatures.current(actor)?.id !== row.teacherId)) fail(409, '签名或身份已变化，请重新提交。');
        if (archive) {
          const newer = this.db.prepare(`
            SELECT 1 FROM party_material_releases WHERE organizationId=? AND classId=? AND meetingId=? AND state='archived'
              AND rowid > (SELECT rowid FROM party_material_releases WHERE id=?)
          `).get(row.organizationId, row.classId, row.meetingId, row.id);
          if (newer) fail(409, '该会议已有更新的归档版本。');
          this.db.prepare(`
            UPDATE party_material_releases SET state='revoked',updatedAt=?
            WHERE organizationId=? AND classId=? AND meetingId=? AND state='archived'
          `).run(now(), row.organizationId, row.classId, row.meetingId);
        }
        const column = archive ? 'archive' : 'draft';
        this.db.prepare(`UPDATE party_material_releases SET state=?,${column}=?,message=NULL,updatedAt=?,leaseUntil=NULL WHERE id=?`)
          .run(archive ? 'archived' : 'draft', JSON.stringify(manifest), now(), row.id);
        this.access.audit(actor.userId, archive ? 'materials.archived' : 'materials.ready', 'materialRelease', row.id,
          { revision, files: manifest.files.length, secretaryId: row.secretaryId, teacherId: row.teacherId });
      }).immediate();
      installed = true;
    } catch (error) {
      const message = error instanceof PartyError ? error.message : '材料生成失败，请核对输入或稍后重试。';
      this.db.prepare("UPDATE party_material_releases SET state=?,message=?,updatedAt=?,leaseUntil=NULL WHERE id=? AND state=? AND updatedAt=?")
        .run(archive ? 'draft' : 'failed', message, now(), row.id, phase, row.updatedAt);
    } finally {
      clearInterval(heartbeat);
      secretary?.data.fill(0);
      teacher?.data.fill(0);
      if (!installed) await rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
