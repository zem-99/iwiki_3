export type ProgressStepStatus = 'pending' | 'running' | 'done' | 'skipped' | 'failed';

export type ProgressStep = {
  id: string;
  label: string;
  status: ProgressStepStatus;
  detail?: string;
};

export type ProgressDetail = {
  modelId: string | null;
  projectType: string | null;
  hasApi: boolean | null;
  steps: ProgressStep[];
};

export const BASE_PROGRESS_STEPS: Omit<ProgressStep, 'status'>[] = [
  { id: 'clone', label: '获取源码' },
  { id: 'scan', label: '扫描源码并过滤资源' },
  { id: 'survey', label: '文档优先初探（README/docs）' },
  { id: 'classify', label: '判断项目类型与技术栈' },
  { id: 'features', label: '探索业务功能（含如何实现）' },
  { id: 'architecture', label: '探索技术架构与内核模块' },
  { id: 'impl', label: '深潜模块/内核实现机制' },
  { id: 'api', label: '分析 HTTP API（追读 handler）' },
  { id: 'review', label: 'Reviewer 覆盖度评审与补探' },
  { id: 'plan', label: '规划专业 Wiki 目录' },
  { id: 'write', label: '撰写并校验文档' },
  { id: 'doc_review', label: '成文基线评审与补写' },
  { id: 'publish', label: '写入 iWiki 并建立索引' },
];

export function createInitialProgressDetail(modelId: string | null): ProgressDetail {
  return {
    modelId,
    projectType: null,
    hasApi: null,
    steps: BASE_PROGRESS_STEPS.map((s) => ({ ...s, status: 'pending' as const })),
  };
}

export function parseProgressDetail(raw: string | null | undefined): ProgressDetail | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as ProgressDetail;
    if (!v || !Array.isArray(v.steps)) return null;
    return v;
  } catch {
    return null;
  }
}

export function setStep(
  detail: ProgressDetail,
  id: string,
  status: ProgressStepStatus,
  detailText?: string
): ProgressDetail {
  const steps = detail.steps.map((s) => {
    if (s.id === id) {
      return {
        ...s,
        status,
        detail: detailText !== undefined ? detailText : s.detail,
      };
    }
    // 同一时刻只允许一个主步骤 running，避免续跑时「从断点续跑」与真实进度并存
    if (
      status === 'running' &&
      s.status === 'running' &&
      !s.id.startsWith('write:') &&
      !id.startsWith('write:')
    ) {
      return { ...s, status: 'pending' as const };
    }
    return s;
  });
  if (!steps.some((s) => s.id === id)) {
    steps.push({ id, label: id, status, detail: detailText });
  }
  return { ...detail, steps };
}

export function upsertWriteSubsteps(
  detail: ProgressDetail,
  pages: { slug: string; title: string }[],
  currentSlug?: string
): ProgressDetail {
  const withoutWriteKids = detail.steps.filter(
    (s) => s.id === 'write' || !s.id.startsWith('write:')
  );
  const writeIdx = withoutWriteKids.findIndex((s) => s.id === 'write');
  const kids: ProgressStep[] = pages.map((p) => ({
    id: `write:${p.slug}`,
    label: `撰写：${p.title}`,
    status: 'pending' as const,
  }));
  // 已完成的子步骤保留 done
  const prevKids = new Map(
    detail.steps.filter((s) => s.id.startsWith('write:')).map((s) => [s.id, s])
  );
  for (const kid of kids) {
    const prev = prevKids.get(kid.id);
    if (prev?.status === 'done') kid.status = 'done';
    if (currentSlug && kid.id === `write:${currentSlug}`) kid.status = 'running';
  }
  const next = [...withoutWriteKids];
  if (writeIdx >= 0) {
    next.splice(writeIdx + 1, 0, ...kids);
  } else {
    next.push(...kids);
  }
  return { ...detail, steps: next };
}

export function markWriteDone(detail: ProgressDetail, slug: string): ProgressDetail {
  return {
    ...detail,
    steps: detail.steps.map((s) =>
      s.id === `write:${slug}` ? { ...s, status: 'done' as const } : s
    ),
  };
}

export function stageMessageFromDetail(detail: ProgressDetail): string {
  const running = detail.steps.find((s) => s.status === 'running');
  if (running) {
    return running.detail ? `${running.label}：${running.detail}` : running.label;
  }
  const lastDone = [...detail.steps].reverse().find((s) => s.status === 'done');
  if (lastDone) return `${lastDone.label}已完成`;
  return '处理中…';
}

export function progressPercentFromDetail(detail: ProgressDetail): number {
  /** 与前端 CodeWikiProgressView / computeCodeWikiDisplayProgress 权重一致 */
  const STEP_WEIGHT: Record<string, number> = {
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

  const stepMap = new Map(detail.steps.map((s) => [s.id, s]));
  const mainIds = Object.keys(STEP_WEIGHT);
  let total = 0;
  let gained = 0;

  for (const sid of mainIds) {
    const w = STEP_WEIGHT[sid];
    total += w;
    const s = stepMap.get(sid);
    const st = s?.status || 'pending';
    if (st === 'done' || st === 'skipped') {
      gained += w;
      continue;
    }
    if (st === 'running') {
      if (sid === 'write') {
        const kids = detail.steps.filter((x) => x.id.startsWith('write:'));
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

  if (!total) return 1;
  return Math.min(99, Math.max(1, Math.round((gained / total) * 100)));
}
