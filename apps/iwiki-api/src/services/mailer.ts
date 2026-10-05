import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { loadEnvFile } from '../config/load-env.js';

loadEnvFile();

type SmtpProfile = {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
};

/** 解析 smtp.163.com:465 或 smtp.qq.com:25 */
function parseSmtpAddr(addr: string): { host: string; port: number } | null {
  const trimmed = addr.trim();
  if (!trimmed) return null;
  const colon = trimmed.lastIndexOf(':');
  if (colon > 0) {
    const host = trimmed.slice(0, colon).trim();
    const port = Number(trimmed.slice(colon + 1));
    if (host && port > 0) return { host, port };
  }
  return { host: trimmed, port: 465 };
}

function resolveSecure(port: number, explicit?: string): boolean {
  if (explicit !== undefined && explicit !== '') {
    return explicit !== 'false';
  }
  return port === 465;
}

/** 读取一组 SMTP 配置（主账号 SMTP_EMAIL_* 或通知账号 SMTP_NOTICE_*） */
function loadSmtpProfile(kind: 'primary' | 'notice'): SmtpProfile | null {
  const isPrimary = kind === 'primary';
  const user =
    (isPrimary ? process.env.SMTP_EMAIL_USERNAME : process.env.SMTP_NOTICE_EMAIL_USERNAME) ??
    (isPrimary ? process.env.SMTP_USER : '') ??
    '';
  const pass =
    (isPrimary ? process.env.SMTP_EMAIL_PASSWORD : process.env.SMTP_NOTICE_EMAIL_PASSWORD) ??
    (isPrimary ? process.env.SMTP_PASS : '') ??
    '';
  const addr = (isPrimary ? process.env.SMTP_ADDR : process.env.SMTP_NOTICE_ADDR) ?? '';
  const hostEnv = (isPrimary ? process.env.SMTP_HOST : process.env.SMTP_NOTICE_HOST) ?? '';
  const parsed = parseSmtpAddr(addr);
  const host = hostEnv || parsed?.host || '';
  const port =
    (isPrimary && process.env.SMTP_PORT ? Number(process.env.SMTP_PORT) : 0) ||
    parsed?.port ||
    465;
  const from =
    (isPrimary ? process.env.SMTP_FROM : process.env.SMTP_NOTICE_FROM) ?? user;
  if (!host || !user || !pass) return null;
  return {
    host,
    port,
    secure: resolveSecure(port, isPrimary ? process.env.SMTP_SECURE : process.env.SMTP_NOTICE_SECURE),
    user,
    pass,
    from,
  };
}

const primaryProfile = loadSmtpProfile('primary');
/** 仅当未配置主账号时才回退到 SMTP_NOTICE_* */
const noticeProfile = primaryProfile ? null : loadSmtpProfile('notice');
const activeProfile = primaryProfile ?? noticeProfile;

export const mailConfig = {
  host: activeProfile?.host ?? '',
  port: activeProfile?.port ?? 465,
  secure: activeProfile?.secure ?? true,
  user: activeProfile?.user ?? '',
  pass: activeProfile?.pass ?? '',
  from: activeProfile?.from ?? '',
  /** 生成邮件中前端链接，如生产 https://ssemarket.cn/iwiki、本地 http://localhost:5173 */
  publicWebUrl: (process.env.PUBLIC_WEB_URL ?? 'http://localhost:5173').replace(/\/$/, ''),
  /** 生成邮件中后端一键审批链接，默认与 PUBLIC_API_URL / 本地 3001 对应 */
  publicApiUrl: (process.env.PUBLIC_API_URL ?? 'http://localhost:3001').replace(/\/$/, ''),
};

export function isMailConfigured(): boolean {
  return Boolean(activeProfile?.host && activeProfile.user && activeProfile.pass && activeProfile.from);
}

let transporter: Transporter | null = null;

function getTransporter(): Transporter {
  if (!activeProfile) {
    throw new Error('未配置邮件服务');
  }
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: activeProfile.host,
      port: activeProfile.port,
      secure: activeProfile.secure,
      auth: { user: activeProfile.user, pass: activeProfile.pass },
      // 连接池：企业 SMTP 对「同时连接数」很敏感，突发群发时逐条新建连接会被限流甚至拒信
      pool: true,
      maxConnections: MAIL_MAX_CONNECTIONS,
      maxMessages: 50,
      ...(activeProfile.port === 25 || activeProfile.port === 587
        ? { requireTLS: !activeProfile.secure }
        : {}),
    });
  }
  return transporter;
}

function fromAddress(profile: SmtpProfile): string {
  return `"iWiki" <${profile.from}>`;
}

/* ------------------------------------------------------------------ 发送队列
 * 所有邮件（审批提醒、审批结果、评论提及）都走这里。
 * 目的：把「突发几百封」削平成对 SMTP 的稳定小并发，避免被邮件服务商限流或拒信；
 * 同时给队列设上限，队列满时明确失败，而不是让内存无限增长。 */

function positiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/** 同时建立的 SMTP 连接数 */
const MAIL_MAX_CONNECTIONS = positiveInt(process.env.SMTP_MAX_CONNECTIONS, 3);
/** 等待发送的邮件数上限，超出直接拒绝 */
const MAIL_QUEUE_LIMIT = positiveInt(process.env.SMTP_QUEUE_LIMIT, 2000);
/** 尝试次数（含首次）；仅对可重试错误生效 */
const MAIL_MAX_ATTEMPTS = positiveInt(process.env.SMTP_MAX_ATTEMPTS, 3);
const MAIL_RETRY_BASE_MS = positiveInt(process.env.SMTP_RETRY_BASE_MS, 1000);

interface MailJob {
  to: string[];
  subject: string;
  html: string;
  attempt: number;
  resolve: () => void;
  reject: (e: unknown) => void;
}

const mailQueue: MailJob[] = [];
let mailActive = 0;
const mailStats = { sent: 0, failed: 0, retried: 0, rejected: 0 };

/** 瞬时错误才重试：连接类错误，以及 SMTP 4xx（临时拒绝） */
function isRetryableMailError(e: unknown): boolean {
  const code = String((e as { code?: unknown })?.code ?? '');
  if (
    ['ECONNECTION', 'ECONNRESET', 'ETIMEDOUT', 'ESOCKET', 'EPIPE', 'EDNS', 'ECONNREFUSED'].includes(
      code
    )
  ) {
    return true;
  }
  const responseCode = Number((e as { responseCode?: unknown })?.responseCode ?? 0);
  return responseCode >= 400 && responseCode < 500;
}

function mailPump() {
  while (mailActive < MAIL_MAX_CONNECTIONS && mailQueue.length) {
    const job = mailQueue.shift()!;
    mailActive += 1;
    void mailDeliver(job).finally(() => {
      mailActive -= 1;
      mailPump();
    });
  }
}

async function mailDeliver(job: MailJob) {
  if (!activeProfile) {
    job.reject(new Error('未配置邮件服务'));
    return;
  }
  try {
    await getTransporter().sendMail({
      from: fromAddress(activeProfile),
      to: job.to.join(', '),
      subject: job.subject,
      html: job.html,
    });
    mailStats.sent += 1;
    job.resolve();
  } catch (e) {
    if (job.attempt < MAIL_MAX_ATTEMPTS && isRetryableMailError(e)) {
      job.attempt += 1;
      mailStats.retried += 1;
      // 指数退避后重新排队；注意此时不 settle，promise 由后续尝试决定
      setTimeout(() => {
        mailQueue.push(job);
        mailPump();
      }, MAIL_RETRY_BASE_MS * 2 ** (job.attempt - 2));
      return;
    }
    mailStats.failed += 1;
    job.reject(e);
  }
}

export function getMailQueueStatus() {
  return {
    active: mailActive,
    queued: mailQueue.length,
    queueLimit: MAIL_QUEUE_LIMIT,
    maxConnections: MAIL_MAX_CONNECTIONS,
    ...mailStats,
  };
}

/**
 * 排队发送邮件（所有邮件统一入口，优先 SMTP_EMAIL_* 账号）。
 * 队列满时立即抛错，由调用方决定是记日志还是提示用户。
 */
export function sendMail(to: string | string[], subject: string, html: string): Promise<void> {
  if (!isMailConfigured() || !activeProfile) {
    return Promise.reject(new Error('未配置邮件服务'));
  }
  const recipients = (Array.isArray(to) ? to : [to]).filter(Boolean);
  if (!recipients.length) return Promise.resolve();
  if (mailQueue.length >= MAIL_QUEUE_LIMIT) {
    mailStats.rejected += 1;
    return Promise.reject(new Error(`邮件队列已满（上限 ${MAIL_QUEUE_LIMIT} 封），请稍后重试`));
  }
  return new Promise<void>((resolve, reject) => {
    mailQueue.push({ to: recipients, subject, html, attempt: 1, resolve, reject });
    mailPump();
  });
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function mailShell(title: string, bodyHtml: string): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;padding:24px;background:#f3f4f6;font-family:-apple-system,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
    <div style="padding:20px 28px;background:#1d4ed8;color:#ffffff;">
      <div style="font-size:13px;opacity:.85;letter-spacing:.05em;">iWiki · 软工学院知识库</div>
      <div style="font-size:18px;font-weight:700;margin-top:4px;">${escapeHtml(title)}</div>
    </div>
    <div style="padding:24px 28px;color:#111827;font-size:14px;line-height:1.7;">
      ${bodyHtml}
    </div>
    <div style="padding:14px 28px;background:#f9fafb;border-top:1px solid #e5e7eb;color:#9ca3af;font-size:12px;">
      此邮件由 iWiki 系统自动发送，请勿直接回复。
    </div>
  </div>
</body>
</html>`;
}

export function infoTable(rows: [string, string][]): string {
  const tr = rows
    .map(
      ([k, v]) => `<tr>
        <td style="padding:6px 12px 6px 0;color:#6b7280;white-space:nowrap;vertical-align:top;">${escapeHtml(k)}</td>
        <td style="padding:6px 0;color:#111827;">${escapeHtml(v)}</td>
      </tr>`
    )
    .join('');
  return `<table style="border-collapse:collapse;margin:12px 0;font-size:14px;">${tr}</table>`;
}

/** CodeWiki 配额申请邮件（发给平台管理员） */
export function buildCodeWikiQuotaRequestMail(data: {
  applicantName: string;
  used: number;
  currentQuota: number | null;
  requestedQuota: number;
  message: string;
  createdAt: string;
  approveUrl: string;
  rejectUrl: string;
  detailUrl: string;
}): { subject: string; html: string } {
  const currentLabel =
    data.currentQuota == null ? '无限制' : String(data.currentQuota);
  const subject = `[iWiki] ${data.applicantName} 申请提高 CodeWiki 配额至 ${data.requestedQuota}`;
  const rows: [string, string][] = [
    ['申请人', data.applicantName],
    ['当前已用', String(data.used)],
    ['当前上限', currentLabel],
    ['申请上限', String(data.requestedQuota)],
    ['申请时间', data.createdAt],
  ];
  if (data.message.trim()) rows.push(['留言', data.message.trim()]);

  const body = `
    <p style="margin:0 0 4px;"><strong>${escapeHtml(data.applicantName)}</strong> 申请提高
      <strong>CodeWiki 仓库数目上限</strong>，等待你的审批。</p>
    ${infoTable(rows)}
    <div style="margin:20px 0 8px;">
      <a href="${data.approveUrl}" style="display:inline-block;padding:10px 28px;background:#059669;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;margin-right:12px;">通过</a>
      <a href="${data.rejectUrl}" style="display:inline-block;padding:10px 28px;background:#dc2626;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;">拒绝</a>
    </div>
    <p style="margin:16px 0 0;color:#6b7280;font-size:12px;">
      通过后将把该用户的 CodeWiki 专属上限设为 ${escapeHtml(String(data.requestedQuota))}。
      按钮 72 小时内有效；也可登录 iWiki 在
      <a href="${data.detailUrl}" style="color:#1d4ed8;">「待我审批」</a>中处理。
    </p>`;
  return { subject, html: mailShell('CodeWiki 配额申请待审批', body) };
}

/** CodeWiki 配额审批结果（发给申请人） */
export function buildCodeWikiQuotaResultMail(data: {
  applicantName: string;
  requestedQuota: number;
  approved: boolean;
  profileUrl: string;
}): { subject: string; html: string } {
  const verdict = data.approved ? '已通过' : '已被拒绝';
  const subject = `[iWiki] 你的 CodeWiki 配额申请${verdict}`;
  const body = `
    <p style="margin:0 0 4px;">${escapeHtml(data.applicantName)}，你好：</p>
    <p style="margin:0 0 4px;">你申请将 CodeWiki 上限调整为
      <strong>${escapeHtml(String(data.requestedQuota))}</strong> 的请求
      <strong style="color:${data.approved ? '#059669' : '#dc2626'};">${verdict}</strong>。
    </p>
    ${
      data.approved
        ? `<div style="margin:20px 0 8px;">
             <a href="${data.profileUrl}" style="display:inline-block;padding:10px 28px;background:#1d4ed8;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;">打开个人主页</a>
           </div>`
        : `<p style="margin:12px 0 0;color:#6b7280;">如有疑问可联系平台管理员。</p>`
    }`;
  return { subject, html: mailShell(`CodeWiki 配额申请${verdict}`, body) };
}

export interface CommentMentionMailItem {
  authorName: string;
  excerpt: string;
  commentUrl: string;
  isReply?: boolean;
}

/**
 * 评论/回复中有人被 @ 提及：通知被提及者，并给出定位到该条评论的链接。
 * items 为合并窗口内该收件人收到的提及（可能跨多条评论），只展示前若干条。
 */
export function buildCommentMentionMail(data: {
  recipientName: string;
  pageTitle: string;
  items: CommentMentionMailItem[];
  /** 窗口内实际提及总条数，可能大于 items.length */
  totalCount?: number;
}): { subject: string; html: string } {
  const first = data.items[0];
  const total = data.totalCount ?? data.items.length;

  // 只被提到一次：保持原有的「单条」措辞与按钮，避免同类通知换样式
  if (total <= 1 && first) {
    const where = first.isReply ? '一条回复' : '一条评论';
    const subject = `[iWiki] ${first.authorName} 在《${data.pageTitle}》的${where}中提到了你`;
    const body = `
    <p style="margin:0 0 8px;">${escapeHtml(data.recipientName)}，你好：</p>
    <p style="margin:0 0 4px;">
      <strong>${escapeHtml(first.authorName)}</strong> 在文档
      <strong>《${escapeHtml(data.pageTitle)}》</strong>的${where}中提到了你。
    </p>
    <blockquote style="margin:14px 0;padding:10px 14px;background:#f8fafc;border-left:3px solid #93c5fd;color:#475569;font-size:13px;line-height:1.7;">
      ${escapeHtml(first.excerpt)}
    </blockquote>
    <div style="margin:20px 0 8px;">
      <a href="${first.commentUrl}" style="display:inline-block;padding:10px 28px;background:#1d4ed8;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;">查看那条评论</a>
    </div>
    <p style="margin:16px 0 0;color:#6b7280;font-size:12px;">
      打开链接会定位到《${escapeHtml(data.pageTitle)}》页面上被提及的那一条，并按你的账号权限展示内容。
    </p>`;
    return { subject, html: mailShell('评论中提到你', body) };
  }

  const subject = `[iWiki] 有 ${total} 条评论在《${data.pageTitle}》中提到了你`;
  const blocks = data.items
    .map((item) => {
      const where = item.isReply ? '回复' : '评论';
      return `
    <div style="margin:0 0 14px;padding:10px 14px;background:#f8fafc;border-left:3px solid #93c5fd;">
      <div style="font-size:12px;color:#6b7280;margin-bottom:4px;">
        <strong style="color:#111827;">${escapeHtml(item.authorName)}</strong> 的${where}
      </div>
      <div style="color:#475569;font-size:13px;line-height:1.7;">${escapeHtml(item.excerpt)}</div>
      <div style="margin-top:8px;">
        <a href="${item.commentUrl}" style="color:#1d4ed8;font-size:13px;">查看这条${where}</a>
      </div>
    </div>`;
    })
    .join('');
  const truncatedNote =
    total > data.items.length
      ? `<p style="margin:0 0 12px;color:#6b7280;font-size:12px;">另有 ${total - data.items.length} 条提及未在邮件中列出。</p>`
      : '';
  const body = `
    <p style="margin:0 0 8px;">${escapeHtml(data.recipientName)}，你好：</p>
    <p style="margin:0 0 4px;">
      在文档 <strong>《${escapeHtml(data.pageTitle)}》</strong>中有
      <strong>${total}</strong> 条评论提到了你，以下是最新的 ${data.items.length} 条。
    </p>
    <div style="margin:14px 0;">${blocks}</div>
    ${truncatedNote}
    <p style="margin:16px 0 0;color:#6b7280;font-size:12px;">
      每条链接都会定位到该评论，并按你的账号权限展示内容。
    </p>`;
  return { subject, html: mailShell('多条评论提到了你', body) };
}
