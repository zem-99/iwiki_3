import type { Request, Response, NextFunction } from 'express';
import { insertAuditLog } from '../services/audit-log.js';

/** 只审计会改变数据的请求；GET/HEAD 等读取行为不入库 */
const AUDITED_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * 高频且无审计价值的接口：登录换取会话的两步、浏览打点、正文预取、自动暂存、AI 问答、通知已读。
 * 这些接口每次页面操作都会触发，记下来只会把日志刷满。
 */
const SKIP_PATTERNS: RegExp[] = [
  /^\/api\/pages\/batch-content$/,
  /^\/api\/pages\/[^/]+\/view$/,
  /^\/api\/pages\/[^/]+\/draft$/,
  /^\/api\/ai\//,
  /^\/api\/notifications(\/|$)/,
];

interface AuditRule {
  methods: string[];
  pattern: RegExp;
  action: string;
  targetType: string;
}

/** 路由 → 可读动作名。顺序敏感：更具体的规则必须排在通配规则前面 */
const RULES: AuditRule[] = [
  { methods: ['POST'], pattern: /^\/api\/auth\/login$/, action: '密码登录', targetType: 'user' },
  { methods: ['PUT'], pattern: /^\/api\/auth\/local\/password$/, action: '设置备用密码', targetType: 'user' },
  { methods: ['POST'], pattern: /^\/api\/auth\/logout$/, action: '退出登录', targetType: 'user' },

  { methods: ['POST'], pattern: /^\/api\/pages$/, action: '新建文档', targetType: 'page' },
  { methods: ['POST'], pattern: /^\/api\/pages\/[^/]+\/comments$/, action: '发表评论', targetType: 'page' },
  { methods: ['POST'], pattern: /^\/api\/pages\/[^/]+\/annotations$/, action: '添加批注', targetType: 'page' },
  { methods: ['PUT'], pattern: /^\/api\/comments\/[^/]+$/, action: '修改评论', targetType: 'page' },
  { methods: ['DELETE'], pattern: /^\/api\/comments\/[^/]+$/, action: '删除评论', targetType: 'page' },
  { methods: ['PUT'], pattern: /^\/api\/annotations\/[^/]+$/, action: '修改批注', targetType: 'page' },
  { methods: ['DELETE'], pattern: /^\/api\/annotations\/[^/]+$/, action: '取消批注', targetType: 'page' },
  { methods: ['POST'], pattern: /^\/api\/pages\/[^/]+\/draft\/publish$/, action: '发布草稿', targetType: 'page' },
  { methods: ['POST'], pattern: /^\/api\/pages\/[^/]+\/publish-to-space$/, action: '发布到空间', targetType: 'page' },
  { methods: ['PUT'], pattern: /^\/api\/pages\/[^/]+\/members$/, action: '调整文档权限', targetType: 'page' },
  { methods: ['PATCH'], pattern: /^\/api\/pages\/[^/]+\/move$/, action: '移动文档', targetType: 'page' },
  { methods: ['POST'], pattern: /^\/api\/pages\/[^/]+\/favorite$/, action: '收藏文档', targetType: 'page' },
  { methods: ['PATCH'], pattern: /^\/api\/pages\/[^/]+\/favorite$/, action: '切换收藏置顶', targetType: 'page' },
  { methods: ['DELETE'], pattern: /^\/api\/pages\/[^/]+\/favorite$/, action: '取消收藏', targetType: 'page' },
  { methods: ['PUT'], pattern: /^\/api\/pages\/[^/]+$/, action: '更新文档', targetType: 'page' },
  { methods: ['DELETE'], pattern: /^\/api\/pages\/[^/]+$/, action: '删除文档', targetType: 'page' },

  { methods: ['POST'], pattern: /^\/api\/wiki\/page\/[^/]+\/save$/, action: '保存文档', targetType: 'page' },
  { methods: ['POST'], pattern: /^\/api\/wiki\/page\/[^/]+\/resolve-conflict$/, action: '解决编辑冲突', targetType: 'page' },

  { methods: ['POST'], pattern: /^\/api\/spaces$/, action: '新建空间', targetType: 'space' },
  { methods: ['PUT'], pattern: /^\/api\/spaces\/[^/]+\/quota$/, action: '设置空间配额', targetType: 'space' },
  { methods: ['DELETE'], pattern: /^\/api\/spaces\/[^/]+\/quota$/, action: '取消空间配额', targetType: 'space' },
  { methods: ['POST'], pattern: /^\/api\/spaces\/[^/]+\/make-root$/, action: '迁移为根空间', targetType: 'space' },
  { methods: ['POST'], pattern: /^\/api\/spaces\/[^/]+\/move$/, action: '迁移空间', targetType: 'space' },
  { methods: ['PUT'], pattern: /^\/api\/spaces\/[^/]+$/, action: '修改空间', targetType: 'space' },
  { methods: ['DELETE'], pattern: /^\/api\/spaces\/[^/]+$/, action: '删除空间', targetType: 'space' },

  { methods: ['POST', 'PUT', 'DELETE'], pattern: /^\/api\/teams(\/|$)/, action: '用户组操作', targetType: 'team' },

  { methods: ['POST'], pattern: /^\/api\/permissions\/[^/]+\/access-requests$/, action: '申请访问权限', targetType: 'page' },
  { methods: ['POST'], pattern: /^\/api\/permissions\/access-requests\/[^/]+\/approve$/, action: '通过访问申请', targetType: 'page' },
  { methods: ['POST'], pattern: /^\/api\/permissions\/access-requests\/[^/]+\/reject$/, action: '拒绝访问申请', targetType: 'page' },
  { methods: ['POST'], pattern: /^\/api\/permissions\/access-requests\/[^/]+\/remind$/, action: '催办访问申请', targetType: 'page' },

  { methods: ['POST'], pattern: /^\/api\/uploads/, action: '上传文件', targetType: 'file' },
  { methods: ['POST'], pattern: /^\/api\/tokens$/, action: '创建 API Token', targetType: 'token' },
  { methods: ['DELETE'], pattern: /^\/api\/tokens\/[^/]+$/, action: '吊销 API Token', targetType: 'token' },
  { methods: ['POST'], pattern: /^\/api\/posts$/, action: '发布个人动态', targetType: 'post' },
  { methods: ['POST'], pattern: /^\/api\/glossary$/, action: '新增公共词条', targetType: 'glossary' },
  { methods: ['PUT'], pattern: /^\/api\/glossary\/[^/]+$/, action: '修改公共词条', targetType: 'glossary' },
  { methods: ['DELETE'], pattern: /^\/api\/glossary\/[^/]+$/, action: '删除公共词条', targetType: 'glossary' },
  { methods: ['DELETE'], pattern: /^\/api\/posts\/[^/]+$/, action: '删除个人动态', targetType: 'post' },

  { methods: ['POST', 'DELETE'], pattern: /^\/api\/code-wiki/, action: 'CodeWiki 操作', targetType: 'code-wiki' },

  { methods: ['POST'], pattern: /^\/api\/admin\/admins$/, action: '新增平台管理员', targetType: 'admin' },
  { methods: ['DELETE'], pattern: /^\/api\/admin\/admins\/[^/]+$/, action: '移除平台管理员', targetType: 'admin' },
  { methods: ['POST'], pattern: /^\/api\/admin\/rag\/reindex$/, action: '重建 RAG 索引', targetType: 'admin' },
  { methods: ['POST'], pattern: /^\/api\/admin\/spaces$/, action: '管理员新建空间', targetType: 'space' },
  { methods: ['PUT'], pattern: /^\/api\/admin\/spaces\/[^/]+$/, action: '管理员修改空间', targetType: 'space' },
  { methods: ['DELETE'], pattern: /^\/api\/admin\/spaces\/[^/]+$/, action: '管理员删除空间', targetType: 'space' },
  { methods: ['DELETE'], pattern: /^\/api\/admin\/pages\/[^/]+$/, action: '管理员删除文档', targetType: 'page' },
  { methods: ['POST'], pattern: /^\/api\/admin\/settings\/ai\/custom-endpoints$/, action: '新增自定义模型端点', targetType: 'admin' },
  { methods: ['PUT', 'DELETE'], pattern: /^\/api\/admin\/settings\/ai\/custom-endpoints\/[^/]+$/, action: '修改自定义模型端点', targetType: 'admin' },
  { methods: ['PUT'], pattern: /^\/api\/admin\/settings\/ai/, action: '修改 AI 配置', targetType: 'admin' },
  { methods: ['DELETE'], pattern: /^\/api\/admin\/settings\/ai/, action: '清除 AI 配置', targetType: 'admin' },
  { methods: ['PUT'], pattern: /^\/api\/admin\/settings\/rag/, action: '修改 RAG 配置', targetType: 'admin' },
  { methods: ['DELETE'], pattern: /^\/api\/admin\/settings\/rag/, action: '清除 RAG 配置', targetType: 'admin' },
  { methods: ['PUT'], pattern: /^\/api\/admin\/settings\/concurrency$/, action: '修改 API 并发配置', targetType: 'admin' },
  { methods: ['PUT'], pattern: /^\/api\/admin\/settings\/code-wiki/, action: '修改 CodeWiki 配置', targetType: 'admin' },
  { methods: ['DELETE'], pattern: /^\/api\/admin\/settings\/code-wiki/, action: '清除 CodeWiki 配置', targetType: 'admin' },
];

function matchRule(method: string, path: string): AuditRule | null {
  for (const rule of RULES) {
    if (rule.methods.includes(method) && rule.pattern.test(path)) return rule;
  }
  return null;
}

function isSkipped(path: string) {
  return SKIP_PATTERNS.some((p) => p.test(path));
}

/** 从路径里取被操作对象 id：/api/pages/<id>/... 或 /api/spaces/<id> */
function extractTargetId(path: string) {
  const m =
    path.match(/^\/api\/(?:pages|wiki\/page)\/([^/]+)/) ??
    path.match(/^\/api\/(?:spaces|teams)\/([^/]+)/) ??
    path.match(/^\/api\/admin\/(?:pages|spaces)\/([^/]+)/) ??
    path.match(/^\/api\/tokens\/([^/]+)/) ??
    path.match(/^\/api\/glossary\/([^/]+)/);
  return m?.[1] ?? '';
}

/** 字段名含这些词的，值一律不落库（密钥 / 口令 / 令牌） */
const SECRET_KEY_PATTERN = /secret|password|passwd|token|key|credential|authorization/i;
/** 只记录这些字段的值，其余字段只留字段名，避免把正文整篇写进日志 */
const DETAIL_VALUE_FIELDS = new Set([
  'title',
  'name',
  'spaceId',
  'pageId',
  'parentId',
  'visibility',
  'role',
  'pinned',
  'published',
  'status',
  'userId',
  'teamId',
]);

const MAX_BODY_SUMMARY_KEYS = 64;

function isBinaryBody(body: unknown): body is ArrayBufferView | ArrayBuffer | SharedArrayBuffer {
  if (Buffer.isBuffer(body) || ArrayBuffer.isView(body)) return true;
  if (body instanceof ArrayBuffer) return true;
  return typeof SharedArrayBuffer !== 'undefined' && body instanceof SharedArrayBuffer;
}

export function summarizeBody(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return '';
  // express.raw() routes populate req.body with a Buffer (Uint8Array); never enumerate byte indices.
  if (isBinaryBody(body)) return `binary<${body.byteLength}B>`;

  const proto = Object.getPrototypeOf(body);
  if (proto !== Object.prototype && proto !== null) return '';

  const record = body as Record<string, unknown>;
  const parts: string[] = [];
  let keyCount = 0;

  let totalLen = 0;

  // Iterate lazily instead of Object.entries() so huge plain objects stop at MAX_BODY_SUMMARY_KEYS.
  for (const key in record) {
    if (!Object.prototype.hasOwnProperty.call(record, key)) continue;
    if (++keyCount > MAX_BODY_SUMMARY_KEYS || totalLen >= 500) {
      parts.push('…<截断>');
      break;
    }
    const value = record[key];
    let entry: string;
    if (SECRET_KEY_PATTERN.test(key)) {
      entry = `${key}=<已隐藏>`;
    } else if (DETAIL_VALUE_FIELDS.has(key)) {
      const text = typeof value === 'string' ? value : (JSON.stringify(value) ?? '');
      entry = `${key}=${text.slice(0, 80)}`;
    } else {
      entry = `${key}<${Array.isArray(value) ? 'array' : typeof value}>`;
    }
    parts.push(entry);
    totalLen += entry.length + 2;
  }
  return parts.join(', ').slice(0, 500);
}

function summarizeQuery(req: Request) {
  const entries = Object.entries(req.query);
  if (!entries.length) return '';
  return entries
    .map(([k, v]) => `${k}=${String(Array.isArray(v) ? v.join(',') : v).slice(0, 60)}`)
    .join('&')
    .slice(0, 200);
}

function clientIp(req: Request) {
  const forwarded = req.headers['x-forwarded-for'];
  const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  const first = raw?.split(',')[0]?.trim();
  return first || req.socket?.remoteAddress || '';
}

/**
 * 操作审计中间件：挂在 /api 上，在响应结束时（finish）落库。
 * 选择 finish 时机是为了拿到 authMiddleware 解析出的 req.user 与最终状态码；
 * 未登记的写接口统一记为「其他写操作」，保证新接口也不会漏审。
 */
export function auditMiddleware(req: Request, res: Response, next: NextFunction) {
  if (!AUDITED_METHODS.has(req.method)) {
    next();
    return;
  }

  const startedAt = Date.now();
  const fullPath = req.originalUrl.split('?')[0] ?? req.path;

  res.on('finish', () => {
    try {
      if (isSkipped(fullPath)) return;
      const rule = matchRule(req.method, fullPath);
      // 登录等未鉴权接口由路由把用户塞进 res.locals，保证日志能记到「谁登录了」
      const auditUser = (res.locals.auditUser ?? null) as { id: string; name: string } | null;
      insertAuditLog({
        userId: auditUser?.id ?? req.user?.id,
        userName: auditUser?.name ?? req.user?.name,
        method: req.method,
        path: fullPath,
        action: rule?.action ?? '其他写操作',
        targetType: rule?.targetType ?? '',
        targetId: extractTargetId(fullPath),
        status: res.statusCode,
        ip: clientIp(req),
        detail: /^\/api\/party\/meeting-photos\/(?:releases|saved-signature)(?:\/|$)/i.test(fullPath)
          ? '' : [summarizeQuery(req), summarizeBody(req.body)].filter(Boolean).join(' | '),
        durationMs: Date.now() - startedAt,
      });
    } catch (e) {
      // 审计写入失败不影响业务
      console.warn('[audit] 写入审计日志失败:', e instanceof Error ? e.message : e);
    }
  });

  next();
}
