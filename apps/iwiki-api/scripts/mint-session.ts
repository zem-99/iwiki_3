/**
 * 为指定用户签发一个登录会话 token（运维 / 自动化验收用）。
 *
 * 背景：Bearer 不再是用户 ID。用户 ID 来自 OAuth 源站的递增 user_id，可枚举，
 * 当凭证用等于没有鉴权（详见 apps/iwiki-api/src/services/session.ts）。
 * 浏览器正常登录由 /api/auth/oauth/* 签发会话；本脚本用于走不了 OAuth 的场景：
 * 端到端验收账号、内网自测、排查线上问题时临时以某个用户身份调用 API。
 *
 * 用法（repo 根目录，IWIKI_DATA_DIR 必须指向目标 API 的同一个数据库）：
 *   IWIKI_DATA_DIR=/path/to/data npx tsx apps/iwiki-api/scripts/mint-session.ts <user-id>
 *   ... mint-session.ts user-e2e-agent --days 7        # 短期验收凭证
 *   ... mint-session.ts user-e2e-agent --revoke-all    # 先把该用户全部会话下线
 *
 * 输出的 token 等同一次真实登录：请当密码对待，别贴进 issue / 截图 / 命令行历史。
 */

import { resolve } from 'path';
import { existsSync } from 'fs';

const dataDir = process.env.IWIKI_DATA_DIR ?? resolve(process.cwd(), 'apps/iwiki-api/data');
if (!existsSync(resolve(dataDir, 'iwiki.db'))) {
  console.error(`找不到数据库：${resolve(dataDir, 'iwiki.db')}`);
  console.error('请用 IWIKI_DATA_DIR 指定目标 API 正在使用的数据目录，例如：');
  console.error('  IWIKI_DATA_DIR=/root/SSE_Market/iwiki-test/api/data npx tsx apps/iwiki-api/scripts/mint-session.ts <user-id>');
  process.exit(1);
}

const { db, initSchema } = await import('../src/db/init.js');
initSchema();
const { createSession, revokeAllSessions, sessionTtlMs } = await import('../src/services/session.js');

const args = process.argv.slice(2);
const revokeAll = args.includes('--revoke-all');
const daysIndex = args.indexOf('--days');
const days = daysIndex >= 0 ? Number(args[daysIndex + 1]) : undefined;
// 用户 id = 第一个既不是选项、也不是选项值的参数（--days 的值要跳过）
const optionValueIndices = new Set<number>(daysIndex >= 0 ? [daysIndex + 1] : []);
const userId = args.find((a, i) => !a.startsWith('--') && !optionValueIndices.has(i));

if (days !== undefined && (!Number.isFinite(days) || days < 1 || days > 365)) {
  console.error('--days 必须是 1..365 之间的整数');
  process.exit(1);
}
if (days !== undefined) process.env.IWIKI_SESSION_TTL_DAYS = String(days);

if (!userId) {
  console.error('用法：mint-session.ts <user-id> [--days 30] [--revoke-all]');
  process.exit(1);
}

const user = db.prepare('SELECT id, name FROM users WHERE id = ?').get(userId) as
  | { id: string; name: string }
  | undefined;
if (!user) {
  console.error(`用户不存在：${userId}（用的数据库是 ${resolve(dataDir, 'iwiki.db')}）`);
  const sample = db.prepare('SELECT id FROM users ORDER BY id LIMIT 10').all() as { id: string }[];
  console.error(`该库里能看到的 id 例如：${sample.map((s) => s.id).join(', ') || '（空库）'}`);
  process.exit(1);
}

if (revokeAll) {
  const revoked = revokeAllSessions(user.id);
  console.log(`已吊销 ${user.id} 的 ${revoked} 个会话。`);
}

const token = createSession(user.id, { userAgent: 'mint-session.ts', ip: 'cli' });
console.log(`用户：${user.id}（${user.name}）`);
console.log(`有效期：${Math.round(sessionTtlMs() / 86400000)} 天（滑动续期）`);
console.log('');
console.log(token);
console.log('');
console.log('调用示例：curl -H "Authorization: Bearer <上面的 token>" http://127.0.0.1:3001/api/auth/me');
