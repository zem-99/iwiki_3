import type Database from 'better-sqlite3';
import { db as nativeDb } from '../../db/init.js';
import { isPlatformAdmin } from '../platform-admin.js';
import { PartyAccess } from '../party/access.js';
import { PartyStats } from '../party/stats.js';

function accessFor(database: Database.Database) {
  return new PartyAccess(database, database === nativeDb ? isPlatformAdmin : () => false);
}

function canViewUser(access: PartyAccess, actorId: string, targetUserId: string) {
  if (actorId === targetUserId || access.teacher(actorId)) return true;
  const target = access.membership(targetUserId);
  return Boolean(target && access.secretaryClassIds(actorId).includes(target.classId));
}

export function getAgentPartyProgress(actorId: string, targetUserId = actorId, database: Database.Database = nativeDb) {
  const access = accessFor(database);
  if (!canViewUser(access, actorId, targetUserId)) throw new Error('只能查看本人或权限范围内的培养记录');
  const stats = new PartyStats(access).memberStats(actorId, targetUserId);
  return {
    ...stats,
    studyGap: stats.progress.study ? Math.max(0, stats.progress.study.target - stats.progress.study.value) : null,
    volunteerGap: stats.progress.volunteer ? Math.max(0, stats.progress.volunteer.target - stats.progress.volunteer.value) : null,
    qualificationNotice: '量化要求达标不等于取得下一阶段资格，仍需结合其他条件由指导老师审核。',
    href: `/party/members/${encodeURIComponent(targetUserId)}`,
  };
}

export function getAgentPartyRecords(
  actorId: string,
  options: { targetUserId?: string; q?: string; limit?: number } = {},
  database: Database.Database = nativeDb,
) {
  const access = accessFor(database);
  const targetUserId = options.targetUserId || actorId;
  if (!canViewUser(access, actorId, targetUserId)) throw new Error('只能查看本人或权限范围内的活动记录');
  const limit = Math.min(50, Math.max(1, Math.floor(options.limit ?? 10)));
  const rows = database.prepare(`
    SELECT r.id,r.recordType,r.occurredAt,r.milestoneType,r.title,r.content,r.hours,r.orgName,
      r.status,r.reviewNote,r.reviewedAt,r.createdAt,u.name AS reviewerName
    FROM party_records r LEFT JOIN users u ON u.id=r.reviewerId
    WHERE r.userId=? ORDER BY r.createdAt DESC,r.occurredAt DESC
  `).all(targetUserId) as Array<Record<string, unknown> & { title: string; content: string; milestoneType: string | null }>;
  const keyword = options.q?.trim().toLowerCase() ?? '';
  const items = rows.filter((row) => !keyword || `${row.title} ${row.content} ${row.milestoneType ?? ''}`.toLowerCase().includes(keyword))
    .slice(0, limit)
    .map((row) => ({
      ...row,
      pendingExcluded: row.status === 'pending',
      href: `/party/members/${encodeURIComponent(targetUserId)}`,
    }));
  return { items, total: items.length, targetUserId, href: `/party/members/${encodeURIComponent(targetUserId)}` };
}

type CohortOptions = { grade?: string; classId?: string };

export function getAgentPartyCohortStats(actorId: string, options: CohortOptions = {}, database: Database.Database = nativeDb) {
  const access = accessFor(database);
  const teacher = access.teacher(actorId);
  const secretaryClasses = access.secretaryClassIds(actorId);
  if (!teacher && secretaryClasses.length === 0) throw new Error('只有团支书或指导老师可以查看培养统计');
  if (!teacher && options.classId && !secretaryClasses.includes(options.classId)) throw new Error('团支书只能统计自己班级');
  const allowedClasses = teacher ? null : new Set(secretaryClasses);
  const members = database.prepare(`
    SELECT m.userId,m.classId,m.politicalStatus,u.name,c.grade,c.name AS className
    FROM party_members m JOIN users u ON u.id=m.userId JOIN party_classes c ON c.id=m.classId
    WHERE m.endedAt IS NULL AND m.politicalStatus='入党积极分子'
    ORDER BY c.grade DESC,c.name,u.name,m.userId
  `).all() as Array<{ userId: string; classId: string; politicalStatus: string; name: string; grade: string; className: string }>;
  const visible = members.filter((member) =>
    (!allowedClasses || allowedClasses.has(member.classId)) &&
    (!options.grade || member.grade === options.grade) &&
    (!options.classId || member.classId === options.classId)
  );
  const config = database.prepare("SELECT studyHours,volunteerHours FROM party_stage_config WHERE stage='入党积极分子'").get() as { studyHours: number; volunteerHours: number } | undefined;
  const sumsStatement = database.prepare(`
    SELECT
      COALESCE(sum(CASE WHEN recordType='study' AND status='approved' THEN hours END),0) AS studyHours,
      COALESCE(sum(CASE WHEN recordType='volunteer' AND status='approved' THEN hours END),0) AS volunteerHours,
      COALESCE(sum(CASE WHEN status='pending' THEN 1 ELSE 0 END),0) AS pendingCount
    FROM party_records WHERE userId=?
  `);
  const items = visible.map((member) => {
    const sums = sumsStatement.get(member.userId) as { studyHours: number; volunteerHours: number; pendingCount: number };
    const studyTarget = config?.studyHours ?? null;
    const volunteerTarget = config?.volunteerHours ?? null;
    const studyShort = studyTarget !== null && sums.studyHours < studyTarget;
    const volunteerShort = volunteerTarget !== null && sums.volunteerHours < volunteerTarget;
    const reason = studyShort && volunteerShort ? 'both' : studyShort ? 'study' : volunteerShort ? 'volunteer' : 'none';
    return {
      ...member,
      ...sums,
      studyTarget,
      volunteerTarget,
      studyGap: studyTarget === null ? null : Math.max(0, studyTarget - sums.studyHours),
      volunteerGap: volunteerTarget === null ? null : Math.max(0, volunteerTarget - sums.volunteerHours),
      quantifiedQualified: studyTarget !== null && volunteerTarget !== null && !studyShort && !volunteerShort,
      shortfall: reason,
      href: `/party/members/${encodeURIComponent(member.userId)}`,
    };
  });
  const summarize = (rows: typeof items) => ({
    total: rows.length,
    qualified: rows.filter((row) => row.quantifiedQualified).length,
    unqualified: rows.filter((row) => !row.quantifiedQualified).length,
    studyOnly: rows.filter((row) => row.shortfall === 'study').length,
    volunteerOnly: rows.filter((row) => row.shortfall === 'volunteer').length,
    both: rows.filter((row) => row.shortfall === 'both').length,
  });
  const groups = new Map<string, typeof items>();
  for (const item of items) {
    const key = `${item.grade}|||${item.classId}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return {
    scope: teacher ? 'teacher' : 'secretary',
    configured: Boolean(config),
    requirements: config ?? null,
    summary: summarize(items),
    breakdown: [...groups.entries()].map(([key, rows]) => {
      const [grade, classId] = key.split('|||');
      return { grade, classId, className: rows[0]!.className, ...summarize(rows) };
    }),
    items: items.slice(0, 200),
    truncated: items.length > 200,
    qualificationNotice: '此处仅表示达到系统当前量化门槛，不等于正式取得发展对象资格。',
  };
}
