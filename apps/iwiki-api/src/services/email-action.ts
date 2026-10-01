import { createHash, randomBytes } from 'crypto';
import { db } from '../db/init.js';

const TOKEN_TTL_MS = 72 * 60 * 60 * 1000;

export type EmailAction = 'approve' | 'reject';
export type EmailActionKind = 'access' | 'code_wiki_quota';

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** 为申请生成一次性审批 token，返回明文 token（只存 hash） */
export function createEmailActionToken(
  requestId: string,
  action: EmailAction,
  kind: EmailActionKind = 'access'
): string {
  const token = randomBytes(32).toString('hex');
  const now = new Date();
  db.prepare(
    `INSERT INTO email_action_tokens (token_hash, request_id, action, kind, expires_at, used, created_at)
     VALUES (?, ?, ?, ?, ?, 0, ?)`
  ).run(
    hashToken(token),
    requestId,
    action,
    kind,
    new Date(now.getTime() + TOKEN_TTL_MS).toISOString(),
    now.toISOString()
  );
  return token;
}

export type EmailActionTokenResult =
  | { status: 'invalid' }
  | { status: 'expired'; requestId: string; action: EmailAction; kind: EmailActionKind }
  | { status: 'used'; requestId: string; action: EmailAction; kind: EmailActionKind }
  | { status: 'ok'; requestId: string; action: EmailAction; kind: EmailActionKind };

/** 校验并消费一次性 token（ok 时标记 used） */
export function consumeEmailActionToken(token: string): EmailActionTokenResult {
  const row = db
    .prepare('SELECT * FROM email_action_tokens WHERE token_hash = ?')
    .get(hashToken(token)) as
    | {
        request_id: string;
        action: EmailAction;
        kind?: string | null;
        expires_at: string;
        used: number;
      }
    | undefined;
  if (!row) return { status: 'invalid' };
  const kind: EmailActionKind =
    row.kind === 'code_wiki_quota' ? 'code_wiki_quota' : 'access';
  if (row.used) return { status: 'used', requestId: row.request_id, action: row.action, kind };
  if (new Date(row.expires_at).getTime() < Date.now()) {
    return { status: 'expired', requestId: row.request_id, action: row.action, kind };
  }
  db.prepare('UPDATE email_action_tokens SET used = 1 WHERE token_hash = ?').run(hashToken(token));
  return { status: 'ok', requestId: row.request_id, action: row.action, kind };
}

/** 同一申请的全部 token 置为已用（审批完成后其余按钮失效） */
export function invalidateRequestTokens(requestId: string) {
  db.prepare('UPDATE email_action_tokens SET used = 1 WHERE request_id = ?').run(requestId);
}
