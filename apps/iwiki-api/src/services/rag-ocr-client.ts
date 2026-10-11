/**
 * group-OCR 服务客户端（PaddleOCR Gateway，集群地址与鉴权见《OCR服务接口文档-集群内调用.md》）。
 *
 * 配置（platform_settings，管理端可调）：
 * - rag_ocr_base_url  例 https://ssemarket.cn:23025；为空 = OCR 集成关闭（本地开发默认）
 * - rag_ocr_caller    X-Caller-Id 白名单身份，默认 IWIKI
 *
 * 关键语义（2026-10-11 集群实测）：
 * - 提交返回 {task_id}；GET /tasks/{id} 轮询 done|failed；GET /tasks/{id}/result **一次性取走**
 * - 503 = GPU 显存不足快速拒收 → 调用方退避重试（未创建任务）
 * - 多页任务在 GPU 竞争下可能中途失败 → 需要页级重试的消费器（rag-outbox）承担
 */
import { db } from '../db/init.js';

const BASE_URL_KEY = 'rag_ocr_base_url';
const CALLER_KEY = 'rag_ocr_caller';

function setting(key: string): string | null {
  const row = db.prepare('SELECT value FROM platform_settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  const v = row?.value?.trim();
  return v ? v : null;
}

export function getOcrConfig(): { baseUrl: string; caller: string } | null {
  const baseUrl = process.env.RAG_OCR_BASE_URL || setting(BASE_URL_KEY) || '';
  if (!baseUrl) return null;
  return { baseUrl: baseUrl.replace(/\/+$/, ''), caller: process.env.RAG_OCR_CALLER || setting(CALLER_KEY) || 'IWIKI' };
}

export function isOcrConfigured(): boolean {
  return getOcrConfig() !== null;
}

export class OcrError extends Error {
  constructor(
    public code: 'not_configured' | 'submit_failed' | 'task_failed' | 'fetch_failed' | 'too_large',
    message: string
  ) {
    super(message);
  }
}

const MAX_FILE_BYTES = 50 * 1024 * 1024; // 网关读体上限（与上传端一致）

/** 提交文件（multipart 直传，无需公网 URL——附件平台私有目录的文件也能走） */
export async function ocrSubmit(
  buffer: Buffer,
  filename: string,
  opts: { quality?: 'fast' | 'balanced' | 'best' } = {}
): Promise<string> {
  const cfg = getOcrConfig();
  if (!cfg) throw new OcrError('not_configured', 'rag_ocr_base_url 未配置');
  if (buffer.length > MAX_FILE_BYTES) throw new OcrError('too_large', `文件超过 ${MAX_FILE_BYTES} 上限`);

  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(buffer)]), filename);
  if (opts.quality) form.append('quality', opts.quality);

  let resp: Response;
  try {
    resp = await fetch(`${cfg.baseUrl}/api/v1/documents`, {
      method: 'POST',
      headers: { 'X-Caller-Id': cfg.caller },
      body: form,
      signal: AbortSignal.timeout(120_000),
    });
  } catch (e) {
    throw new OcrError('submit_failed', `OCR 提交网络失败: ${e instanceof Error ? e.message : e}`);
  }
  if (resp.status === 503) {
    throw new OcrError('submit_failed', `OCR 繁忙（503 显存不足）: ${(await resp.text()).slice(0, 120)}`);
  }
  if (!resp.ok) {
    throw new OcrError('submit_failed', `OCR 提交失败 HTTP ${resp.status}: ${(await resp.text()).slice(0, 160)}`);
  }
  const data = (await resp.json()) as { task_id?: string };
  if (!data.task_id) throw new OcrError('submit_failed', 'OCR 提交响应缺少 task_id');
  return data.task_id;
}

export type OcrTaskStatus = {
  status: 'queued' | 'running' | 'done' | 'failed';
  pagesDone?: number;
  pagesTotal?: number;
  error?: string | null;
};

export async function ocrPoll(taskId: string): Promise<OcrTaskStatus> {
  const cfg = getOcrConfig();
  if (!cfg) throw new OcrError('not_configured', 'rag_ocr_base_url 未配置');
  const resp = await fetch(`${cfg.baseUrl}/api/v1/tasks/${taskId}`, {
    headers: { 'X-Caller-Id': cfg.caller },
    signal: AbortSignal.timeout(30_000),
  });
  if (!resp.ok) throw new OcrError('fetch_failed', `OCR 状态查询 HTTP ${resp.status}`);
  const d = (await resp.json()) as {
    status: string;
    pages_done?: number;
    pages_total?: number;
    error?: string | null;
  };
  return {
    status: (d.status as OcrTaskStatus['status']) ?? 'queued',
    pagesDone: d.pages_done,
    pagesTotal: d.pages_total,
    error: d.error ?? null,
  };
}

/** 取结果（一次性）——只有确定要落库时才调用 */
export async function ocrFetchResult(taskId: string): Promise<{
  markdown: string;
  pages: number;
  warnings: string[];
}> {
  const cfg = getOcrConfig();
  if (!cfg) throw new OcrError('not_configured', 'rag_ocr_base_url 未配置');
  const resp = await fetch(`${cfg.baseUrl}/api/v1/tasks/${taskId}/result`, {
    headers: { 'X-Caller-Id': cfg.caller },
    signal: AbortSignal.timeout(120_000),
  });
  if (!resp.ok) throw new OcrError('fetch_failed', `OCR 取结果 HTTP ${resp.status}`);
  const d = (await resp.json()) as { markdown?: string; pages?: number; warnings?: string[] };
  return { markdown: d.markdown ?? '', pages: d.pages ?? 1, warnings: d.warnings ?? [] };
}
