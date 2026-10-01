import type { CodeWikiProgressDetail, CodeWikiProgressStep } from '@/services/api';

/** 与进度页一致的相对耗时权重 */
export const CODE_WIKI_STEP_WEIGHT: Record<string, number> = {
  clone: 3,
  scan: 2,
  survey: 7,
  classify: 5,
  features: 12,
  architecture: 10,
  impl: 12,
  api: 8,
  review: 10,
  plan: 6,
  write: 18,
  doc_review: 8,
  publish: 5,
};

/**
 * 根据 progressDetail 计算展示用进度（与 CodeWikiProgressView 一致）。
 * ready → 100；failed → 回退 storedProgress；其余按步骤权重。
 */
export function computeCodeWikiDisplayProgress(opts: {
  status?: string | null;
  storedProgress?: number | null;
  progressDetail?: CodeWikiProgressDetail | null;
}): number {
  const status = opts.status || '';
  if (status === 'ready') return 100;
  if (status === 'failed') return opts.storedProgress || 0;

  const steps = opts.progressDetail?.steps || [];
  if (!steps.length) {
    const p = opts.storedProgress ?? 0;
    if (status === 'pending' && p < 1) return 1;
    return Math.min(99, Math.max(0, p));
  }

  const stepMap = new Map<string, CodeWikiProgressStep>();
  for (const s of steps) stepMap.set(s.id, s);

  const mainIds = Object.keys(CODE_WIKI_STEP_WEIGHT);
  let total = 0;
  let gained = 0;

  for (const sid of mainIds) {
    const w = CODE_WIKI_STEP_WEIGHT[sid];
    total += w;
    const s = stepMap.get(sid);
    const st = s?.status || 'pending';
    if (st === 'done' || st === 'skipped') {
      gained += w;
      continue;
    }
    if (st === 'running') {
      if (sid === 'write') {
        const kids = steps.filter((x) => x.id.startsWith('write:'));
        if (kids.length) {
          const kd = kids.filter((x) => x.status === 'done').length;
          const kr = kids.some((x) => x.status === 'running') ? 0.45 : 0;
          gained += w * Math.min(0.95, (kd + kr) / kids.length);
        } else {
          gained += w * 0.35;
        }
      } else {
        gained += w * 0.4;
      }
    }
  }

  if (!total) return opts.storedProgress ?? 0;
  const pct = Math.round((gained / total) * 100);
  if (status === 'pending' && pct < 1) return 1;
  return Math.min(99, Math.max(1, pct));
}

/** 列表/进度页统一的阶段文案：优先 running 步骤 */
export function computeCodeWikiStageLabel(opts: {
  status?: string | null;
  stageMessage?: string | null;
  progressDetail?: CodeWikiProgressDetail | null;
  queue?: { jobStatus?: string | null; position?: number | null; ahead?: number } | null;
}): string {
  const q = opts.queue;
  if (q?.jobStatus === 'queued' && q.position != null) {
    if (q.position === 1) return '排队中：当前第 1 位，即将开始';
    return `排队中：当前第 ${q.position} 位（前面还有 ${q.ahead ?? q.position - 1} 个任务）`;
  }

  const running = opts.progressDetail?.steps?.find((s) => s.status === 'running');
  if (running) {
    return running.detail ? `${running.label}：${running.detail}` : running.label;
  }
  if (opts.stageMessage?.trim()) return opts.stageMessage.trim();
  if (opts.status === 'ready') return '生成完成';
  if (opts.status === 'failed') return '失败';
  return '处理中…';
}
