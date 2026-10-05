import { nanoid } from 'nanoid';
import { db } from '../db/init.js';
import { listSpaceAudienceIds, type CollectionRow } from './assignments.js';
import { getSpaceRow, mapSpace } from './permission.js';
import { NotificationIntegration, NOTIFICATION_TYPES } from './notification/notification-integration.js';
import { NotificationPriority } from './notification/interfaces.js';
import { isMailConfigured, mailConfig, mailShell, infoTable, escapeHtml, sendMail } from './mailer.js';

/**
 * 文档收集的「催交提醒」。
 *
 * 两个入口：
 * - 手动：老师点「提醒未交」→ 立刻给「没交的人」发提醒（站内信 / 邮件可选）；
 * - 定时：老师设一个提醒时间 → 到点由后台扫描（见 index.ts 的 runDueAssignmentReminders 定时器）
 *   自动发同一套内容。
 *
 * 收件人 = 应提交成员（用户组 ∪ 空间白名单）− 已提交者；邮箱为空的人自动跳过邮件
 * （站内信照发），并把跳过人数回传给前端，避免老师以为「都发出去了」。
 */

export type ReminderChannels = { inApp: boolean; email: boolean };

export type ReminderSendResult = {
  /** 应提交人数（分母） */
  audience: number;
  /** 未交人数（本次提醒对象） */
  pending: number;
  /** 站内信送达人数 */
  inApp: number;
  /** 邮件送达人数 */
  email: number;
  /** 没填邮箱、只发了站内信的人数 */
  noEmail: number;
  /** 渠道都没选 / 无人未交时的说明 */
  note?: string;
};

export type CollectionReminderRow = {
  id: string;
  collection_id: string;
  remind_at: number;
  channels: string;
  status: 'pending' | 'sent' | 'canceled';
  created_by: string;
  created_at: number;
  sent_at: number | null;
  sent_count: number;
  last_error: string | null;
};

function parseChannels(raw: string): ReminderChannels {
  try {
    const parsed = JSON.parse(raw) as Partial<ReminderChannels>;
    return { inApp: parsed?.inApp !== false, email: parsed?.email === true };
  } catch {
    return { inApp: true, email: false };
  }
}

/** 未交成员（含邮箱；邮箱为空的人只发站内信） */
export function listNonSubmitters(
  collection: Pick<CollectionRow, 'id' | 'space_id'>,
  space: { teamId?: string; allowedUserIds?: string[] }
): { id: string; name: string; email: string }[] {
  const audience = listSpaceAudienceIds(space);
  if (!audience.length) return [];
  const submitted = new Set(
    (
      db
        .prepare('SELECT student_id FROM assignment_submissions WHERE collection_id = ?')
        .all(collection.id) as { student_id: string }[]
    ).map((r) => r.student_id)
  );
  const pending = audience.filter((id) => !submitted.has(id));
  if (!pending.length) return [];
  const placeholders = pending.map(() => '?').join(',');
  return db
    .prepare(`SELECT id, name, email FROM users WHERE id IN (${placeholders}) ORDER BY name`)
    .all(...pending) as { id: string; name: string; email: string }[];
}

/** 提醒文案（站内信与邮件共用同一套措辞） */
export function buildReminderCopy(collection: CollectionRow, spaceName: string): {
  title: string;
  content: string;
  mailSubject: string;
} {
  const dueText = collection.due_at
    ? `（截止时间：${collection.due_at.slice(0, 16).replace('T', ' ')}）`
    : '（不限截止时间）';
  return {
    title: `收集提醒：${collection.title}`,
    content: `你在空间「${spaceName}」的收集「${collection.title}」还没有提交${dueText}，请尽快提交。`,
    mailSubject: `【iWiki】收集《${collection.title}》还未提交`,
  };
}

function buildReminderMailHtml(
  collection: CollectionRow,
  spaceName: string,
  recipientName: string
): string {
  const dueText = collection.due_at
    ? collection.due_at.slice(0, 16).replace('T', ' ')
    : '不限截止时间';
  const link = `${mailConfig.publicWebUrl}/space/${collection.space_id}/assignments`;
  const body = `
    <p>${escapeHtml(recipientName)}，你好：</p>
    <p>你在空间「<strong>${escapeHtml(spaceName)}</strong>」的收集
      「<strong>${escapeHtml(collection.title)}</strong>」<strong>还没有提交</strong>，请尽快提交。</p>
    ${infoTable([
      ['收集', collection.title],
      ['所属空间', spaceName],
      ['截止时间', dueText],
    ])}
    <p style="margin:18px 0">
      <a href="${escapeHtml(link)}"
         style="display:inline-block;padding:9px 18px;border-radius:6px;background:#3370ff;color:#fff;text-decoration:none">
        去提交
      </a>
    </p>
    <p style="color:#94a3b8;font-size:12px">如果已经提交，请忽略这封邮件。</p>
  `;
  return mailShell('提交提醒', body);
}

/**
 * 发一次催交提醒（手动与定时共用）。
 * 站内信走批量通知（单点失败不影响其他人）；邮件走全站邮件队列，失败只记日志。
 */
export async function sendCollectionReminder(
  collection: CollectionRow,
  channels: ReminderChannels,
  actorId: string
): Promise<ReminderSendResult> {
  const spaceRow = getSpaceRow(collection.space_id);
  const space = spaceRow ? mapSpace(spaceRow) : undefined;
  const spaceName = space?.name ?? '知识库';
  const recipients = space ? listNonSubmitters(collection, space) : [];
  const result: ReminderSendResult = {
    audience: space ? listSpaceAudienceIds(space).length : 0,
    pending: recipients.length,
    inApp: 0,
    email: 0,
    noEmail: 0,
  };

  if (!recipients.length) {
    result.note = '所有人都已经提交，不需要提醒';
    return result;
  }
  if (!channels.inApp && !channels.email) {
    result.note = '没有选择任何提醒方式';
    return result;
  }

  const copy = buildReminderCopy(collection, spaceName);
  if (channels.inApp) {
    const ids = await NotificationIntegration.sendBulkNotificationsByTemplate(
      recipients.map((r) => r.id),
      NOTIFICATION_TYPES.ASSIGNMENT_REMINDER,
      {
        collection_title: collection.title,
        space_name: spaceName,
        due_text: collection.due_at ? `（截止 ${collection.due_at.slice(0, 16).replace('T', ' ')}）` : '',
      },
      collection.id,
      'assignment_collection',
      NotificationPriority.HIGH
    );
    result.inApp = ids.length;
  }

  if (channels.email) {
    if (!isMailConfigured()) {
      result.note = '邮件服务未配置，本次只发了站内信';
    } else {
      for (const recipient of recipients) {
        if (!recipient.email?.trim()) {
          result.noEmail += 1;
          continue;
        }
        try {
          await sendMail(recipient.email.trim(), copy.mailSubject, buildReminderMailHtml(collection, spaceName, recipient.name || '同学'));
          result.email += 1;
        } catch (error) {
          // 邮件失败不影响站内信与其他收件人
          console.error(`[assignment] 提醒邮件发送失败 collection=${collection.id} user=${recipient.id}:`, error instanceof Error ? error.message : error);
        }
      }
    }
  }

  db.prepare('UPDATE assignment_collections SET last_reminder_at = ? WHERE id = ?').run(Date.now(), collection.id);
  void actorId; // 保留参数：将来审计「谁提醒的」时用
  return result;
}

/* ---------------- 定时提醒 ---------------- */

export function scheduleCollectionReminder(
  collectionId: string,
  remindAt: number,
  channels: ReminderChannels,
  createdBy: string
): CollectionReminderRow {
  const row: CollectionReminderRow = {
    id: `rem-${nanoid(10)}`,
    collection_id: collectionId,
    remind_at: remindAt,
    channels: JSON.stringify(channels),
    status: 'pending',
    created_by: createdBy,
    created_at: Date.now(),
    sent_at: null,
    sent_count: 0,
    last_error: null,
  };
  // 同一收集只保留一个待发提醒：重复设置视为改时间（避免到点连发几条）
  db.prepare("DELETE FROM assignment_reminders WHERE collection_id = ? AND status = 'pending'").run(collectionId);
  db.prepare(
    `INSERT INTO assignment_reminders
      (id, collection_id, remind_at, channels, status, created_by, created_at, sent_at, sent_count, last_error)
     VALUES (?, ?, ?, ?, 'pending', ?, ?, NULL, 0, NULL)`
  ).run(row.id, row.collection_id, row.remind_at, row.channels, row.created_by, row.created_at);
  return row;
}

export function listCollectionReminders(collectionId: string): CollectionReminderRow[] {
  return db
    .prepare('SELECT * FROM assignment_reminders WHERE collection_id = ? ORDER BY created_at DESC LIMIT 20')
    .all(collectionId) as CollectionReminderRow[];
}

export function cancelCollectionReminder(collectionId: string, reminderId: string): boolean {
  const info = db
    .prepare("UPDATE assignment_reminders SET status = 'canceled' WHERE id = ? AND collection_id = ? AND status = 'pending'")
    .run(reminderId, collectionId);
  return info.changes > 0;
}

/** 收集被删除 / 到期后不再有意义：清掉待发提醒 */
export function clearPendingReminders(collectionId: string): void {
  db.prepare("DELETE FROM assignment_reminders WHERE collection_id = ? AND status = 'pending'").run(collectionId);
}

/**
 * 到点扫描（后台定时器调用，进程启动后先跑一次以补偿停机期间错过的提醒）。
 * 幂等：用条件 UPDATE 领取（pending → sent），并发/重入都不会重复发。
 */
export async function runDueAssignmentReminders(now = Date.now()): Promise<{ sent: number }> {
  const due = db
    .prepare("SELECT * FROM assignment_reminders WHERE status = 'pending' AND remind_at <= ? ORDER BY remind_at LIMIT 20")
    .all(now) as CollectionReminderRow[];
  let sent = 0;
  for (const reminder of due) {
    // 条件领取：只有把状态从 pending 改到 sent 的那一次才真的发
    const claimed = db
      .prepare("UPDATE assignment_reminders SET status = 'sent', sent_at = ? WHERE id = ? AND status = 'pending'")
      .run(now, reminder.id);
    if (claimed.changes === 0) continue;
    const collection = db
      .prepare('SELECT * FROM assignment_collections WHERE id = ?')
      .get(reminder.collection_id) as CollectionRow | undefined;
    if (!collection) {
      db.prepare("UPDATE assignment_reminders SET last_error = ? WHERE id = ?").run('收集已不存在', reminder.id);
      continue;
    }
    try {
      const result = await sendCollectionReminder(collection, parseChannels(reminder.channels), reminder.created_by);
      db.prepare('UPDATE assignment_reminders SET sent_count = ?, last_error = ? WHERE id = ?').run(
        result.inApp + result.email,
        result.note ?? null,
        reminder.id
      );
      sent += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : '提醒发送失败';
      db.prepare("UPDATE assignment_reminders SET last_error = ? WHERE id = ?").run(message.slice(0, 200), reminder.id);
      console.warn(`[assignment] 定时提醒发送失败 reminder=${reminder.id}:`, message);
    }
  }
  return { sent };
}

export { parseChannels };
