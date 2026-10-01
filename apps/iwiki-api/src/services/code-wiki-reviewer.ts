import type { RepoFile } from './code-wiki-filter.js';
import { buildRepoTreeSummary } from './code-wiki-filter.js';
import { completeChat } from './code-wiki-llm.js';
import {
  exploreApis,
  exploreArchitecture,
  exploreFeatures,
  exploreImplementations,
  explorationToMemory,
  type RepoExploration,
} from './code-wiki-explore.js';
import { runToolAgent } from './code-wiki-agent-runtime.js';

export type ReviewGap = {
  area: 'features' | 'architecture' | 'impl' | 'api' | 'general';
  target: string;
  reason: string;
  focusPaths: string[];
};

export type ReviewResult = {
  complete: boolean;
  coverageScore: number;
  gaps: ReviewGap[];
  mustFix: boolean;
  notes: string;
  /** 成文补写后：模型判断是否还需下一轮（上限由流水线控制） */
  needAnotherRound?: boolean;
  /** 继续/收工的理由 */
  roundAdvice?: string;
};

/** 写入 checkpoint，供 plan / write / 成文评审「前人评价后人参考」 */
export type ExplorationReviewMemo = {
  coverageScore: number;
  mustFix: boolean;
  notes: string;
  gaps: ReviewGap[];
};

/** 把探索评审结论格式化为后续阶段提示词 */
export function formatExplorationReviewGuidance(
  review: ExplorationReviewMemo | ReviewResult | null | undefined
): string {
  if (!review) return '';
  const lines: string[] = [];
  const score = Number(review.coverageScore);
  if (Number.isFinite(score)) {
    lines.push(`覆盖度约 ${Math.round(Math.min(1, Math.max(0, score)) * 100)}%`);
  }
  if (review.mustFix) lines.push('标记为必须关注的严重缺口（已尽量补探）');
  if (review.notes?.trim()) lines.push(`总评：${review.notes.trim()}`);
  const gaps = review.gaps || [];
  if (gaps.length) {
    lines.push('待完善点（撰写时请尽量覆盖，证据不足则写明局限）：');
    for (const g of gaps.slice(0, 8)) {
      const paths = (g.focusPaths || []).slice(0, 4).join(', ');
      lines.push(
        `- [${g.area}] ${g.target}：${g.reason}${paths ? `（关注 ${paths}）` : ''}`
      );
    }
  }
  if (!lines.length) return '';
  return `【探索评审 · 前人评价后人参考】\n${lines.join('\n')}`;
}

export type WrittenDocPage = {
  title: string;
  slug: string;
  parentSlug: string | null;
  content: string;
  kind?: 'features' | 'architecture' | 'api' | 'general';
};

const MIN_CORE_CHARS = 400;

function pageCharLen(content: string) {
  return (content || '').replace(/\s+/g, '').length;
}

function findPage(
  pages: WrittenDocPage[],
  slug: string,
  kind?: WrittenDocPage['kind']
): WrittenDocPage | undefined {
  return (
    pages.find((p) => p.slug === slug) ||
    (kind ? pages.find((p) => p.kind === kind) : undefined)
  );
}

function areaForSlug(slug: string, kind?: string): ReviewGap['area'] {
  if (kind === 'features' || slug === 'features') return 'features';
  if (kind === 'architecture' || slug === 'architecture') return 'architecture';
  if (kind === 'api' || slug === 'api') return 'api';
  if (slug === 'core-impl' || slug.includes('impl')) return 'impl';
  return 'general';
}

/** 合并缺口：按 target(slug) 去重，上限 8 */
export function mergeDocGaps(...lists: ReviewGap[][]): ReviewGap[] {
  const out: ReviewGap[] = [];
  const seen = new Set<string>();
  for (const list of lists) {
    for (const g of list) {
      const key = (g.target || g.reason).toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(g);
      if (out.length >= 8) return out;
    }
  }
  return out;
}

/**
 * 成文基线硬检（不调模型）。
 * 必有 features/architecture；有 HTTP API 时必有实质 api 页；计划含 core-impl 则非空。
 */
export function checkDocBaseline(opts: {
  pages: WrittenDocPage[];
  planSlugs: { slug: string; kind?: string; title: string }[];
  exploration: RepoExploration;
}): ReviewResult {
  const { pages, planSlugs, exploration } = opts;
  const gaps: ReviewGap[] = [];

  const features = findPage(pages, 'features', 'features');
  if (!features) {
    gaps.push({
      area: 'features',
      target: 'features',
      reason: '缺少「项目功能」页',
      focusPaths: [],
    });
  } else if (pageCharLen(features.content) < MIN_CORE_CHARS) {
    gaps.push({
      area: 'features',
      target: 'features',
      reason: `功能页过短（不足约 ${MIN_CORE_CHARS} 字），疑似空壳`,
      focusPaths: [],
    });
  }

  const architecture = findPage(pages, 'architecture', 'architecture');
  if (!architecture) {
    gaps.push({
      area: 'architecture',
      target: 'architecture',
      reason: '缺少「技术架构」页',
      focusPaths: [],
    });
  } else if (pageCharLen(architecture.content) < MIN_CORE_CHARS) {
    gaps.push({
      area: 'architecture',
      target: 'architecture',
      reason: `架构页过短（不足约 ${MIN_CORE_CHARS} 字），疑似空壳`,
      focusPaths: [],
    });
  }

  if (exploration.profile.hasHttpApi) {
    const api = findPage(pages, 'api', 'api');
    if (!api) {
      gaps.push({
        area: 'api',
        target: 'api',
        reason: '判定有 HTTP API，但缺少 API 文档页',
        focusPaths: [],
      });
    } else {
      const thin =
        pageCharLen(api.content) < MIN_CORE_CHARS ||
        /未检测到.*HTTP\s*API|无 HTTP API|不适用/.test(api.content);
      if (thin && exploration.api.endpoints.length > 0) {
        gaps.push({
          area: 'api',
          target: 'api',
          reason: 'API 页为空壳或写「未检测到」，但探索已抽出接口',
          focusPaths: [],
        });
      } else if (!exploration.api.skipped && !exploration.api.endpoints.length && thin) {
        gaps.push({
          area: 'api',
          target: 'api',
          reason: '有 HTTP API 预期，但 API 页内容过薄且无接口列表',
          focusPaths: [],
        });
      }
    }
  }

  const needImpl = planSlugs.some(
    (p) => p.slug === 'core-impl' || p.slug.includes('impl') || /内核|实现/.test(p.title)
  );
  if (needImpl) {
    const impl =
      findPage(pages, 'core-impl') ||
      pages.find((p) => p.slug.includes('impl') || /内核|实现/.test(p.title));
    if (!impl || pageCharLen(impl.content) < 200) {
      gaps.push({
        area: 'impl',
        target: impl?.slug || 'core-impl',
        reason: '计划含内核/实现页，但正文缺失或过短',
        focusPaths: [],
      });
    }
  }

  if (exploration.features.complete === false) {
    gaps.push({
      area: 'features',
      target: 'features',
      reason: '探索标记功能未 complete，文档可能不完整',
      focusPaths: [],
    });
  }
  if (exploration.architecture.complete === false) {
    gaps.push({
      area: 'architecture',
      target: 'architecture',
      reason: '探索标记架构未 complete，文档可能不完整',
      focusPaths: [],
    });
  }
  if (
    exploration.profile.hasHttpApi &&
    !exploration.api.skipped &&
    exploration.api.complete === false
  ) {
    gaps.push({
      area: 'api',
      target: 'api',
      reason: '探索标记 API 未 complete，文档可能不完整',
      focusPaths: [],
    });
  }

  const mustFix = gaps.some((g) =>
    /缺少|空壳|过短|缺失/.test(g.reason)
  );
  const coverageScore = gaps.length
    ? Math.max(0.35, 1 - gaps.length * 0.1)
    : 0.95;
  return {
    complete: gaps.length === 0,
    coverageScore,
    gaps: gaps.slice(0, 8),
    mustFix,
    notes: gaps.length ? `硬检发现 ${gaps.length} 处基线问题` : '硬检通过',
  };
}

/** 成文后 LLM 软检：对照探索记忆与已写 Markdown */
export async function reviewWrittenDocs(
  repoName: string,
  exploration: RepoExploration,
  pages: WrittenDocPage[],
  modelId: string,
  priorExplorationReview?: ExplorationReviewMemo | null
): Promise<ReviewResult> {
  const memory = explorationToMemory(exploration);
  const priorGuide = formatExplorationReviewGuidance(priorExplorationReview);
  const coreSlugs = new Set(['features', 'architecture', 'api', 'core-impl']);
  const digest = pages
    .map((p) => {
      const max = coreSlugs.has(p.slug) || p.kind === 'features' || p.kind === 'architecture' || p.kind === 'api'
        ? 2800
        : 1600;
      const body = (p.content || '').slice(0, max);
      return `### ${p.title} (slug=${p.slug}${p.kind ? `, kind=${p.kind}` : ''})\n${body}`;
    })
    .join('\n\n');

  const prompt = `你是 CodeWiki 成文基线 Reviewer。仓库「${repoName}」。
对照【探索摘要】与【已写文档】，判断文档是否遗漏探索已发现的重要内容，或必选基线章空话/缺失。
只输出 JSON：
{
  "complete": boolean,
  "coverageScore": 0~1,
  "mustFix": boolean,
  "needAnotherRound": boolean,
  "roundAdvice": "若还需补写说明缺口为何值得再开一轮；若可收工说明理由",
  "gaps": [{ "area": "features"|"architecture"|"impl"|"api"|"general", "target": "页面slug", "reason": "…", "focusPaths": [] }],
  "notes": "…"
}
规则：
1. target 必须是已有文档的 slug（或缺失时应写的 slug）
2. mustFix=true 仅当严重遗漏会误导读者；gaps≤8
3. 探索有、文档无 → 记 gap；文档空话无证据 → 记 gap
4. 不要因为文风挑剔；证据不足写「源码未体现」不算缺陷
5. 若有【探索评审（前人评价）】，检查成文是否回应了其中的待完善点；未回应则记 gap
6. needAnotherRound=true 仅当仍存在会误导读者或关键基线缺失、且再补写一轮有望明显改善；轻微建议/文风问题必须 false
7. 能在一轮补完的缺口请全部列入 gaps，并在 reason 写清「本轮应一次补完」的要点，避免拆成多轮零碎修补

【探索摘要】
${memory}
${priorGuide ? `\n${priorGuide}\n` : ''}

【已写文档】
${digest}`;

  try {
    const text = await completeChat(
      [
        {
          role: 'system',
          content: '你是成文覆盖度评审。只输出一个 JSON 对象，不要围栏外废话。',
        },
        { role: 'user', content: prompt },
      ],
      modelId
    );
    const normalized = normalizeReview(extractJsonObject(text));
    // 规范化 target：尽量落到已知 slug
    const slugs = new Set(pages.map((p) => p.slug));
    normalized.gaps = normalized.gaps.map((g) => {
      if (slugs.has(g.target)) return g;
      const byArea = pages.find((p) => areaForSlug(p.slug, p.kind) === g.area);
      return byArea ? { ...g, target: byArea.slug } : g;
    });
    return normalized;
  } catch {
    return {
      complete: true,
      coverageScore: 0.75,
      gaps: [],
      mustFix: false,
      notes: '成文 Reviewer 解析失败，已跳过软检强制项',
      needAnotherRound: false,
      roundAdvice: '解析失败，不再追加补写轮次',
    };
  }
}

export { areaForSlug };

function extractJsonObject(text: string): unknown {
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const raw = fence ? fence[1] : text;
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('Reviewer 未返回 JSON');
  return JSON.parse(raw.slice(start, end + 1));
}

function normalizeReview(raw: unknown): ReviewResult {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const gapsRaw = Array.isArray(o.gaps) ? o.gaps : [];
  const gaps: ReviewGap[] = gapsRaw
    .slice(0, 12)
    .map((g) => {
      const x = (g && typeof g === 'object' ? g : {}) as Record<string, unknown>;
      const area = String(x.area || 'general');
      const allowed = ['features', 'architecture', 'impl', 'api', 'general'] as const;
      return {
        area: (allowed.includes(area as (typeof allowed)[number])
          ? area
          : 'general') as ReviewGap['area'],
        target: String(x.target || '').slice(0, 120),
        reason: String(x.reason || '').slice(0, 240),
        focusPaths: Array.isArray(x.focusPaths)
          ? x.focusPaths.map((p) => String(p)).slice(0, 8)
          : [],
      };
    })
    .filter((g) => g.target || g.reason);
  const coverageScore = Number(o.coverageScore);
  const mustFix = Boolean(o.mustFix) && gaps.length > 0;
  const needAnotherRound =
    o.needAnotherRound === undefined
      ? undefined
      : Boolean(o.needAnotherRound) && gaps.length > 0;
  return {
    complete: Boolean(o.complete) && !mustFix,
    coverageScore: Number.isFinite(coverageScore)
      ? Math.min(1, Math.max(0, coverageScore))
      : mustFix
        ? 0.5
        : 0.8,
    gaps,
    mustFix,
    notes: String(o.notes || '').slice(0, 500),
    needAnotherRound,
    roundAdvice: String(o.roundAdvice || o.notes || '').slice(0, 400),
  };
}

/** Reviewer：对照文件树与探索摘要找缺口；优先用 tool agent 抽查源码 */
export async function reviewExploration(
  repoName: string,
  files: RepoFile[],
  exploration: RepoExploration,
  modelId: string
): Promise<ReviewResult> {
  const tree = buildRepoTreeSummary(files, 80);
  const memory = explorationToMemory(exploration);

  const prompt = `你是 CodeWiki 覆盖度 Reviewer。仓库「${repoName}」。
对照【文件树】与【探索摘要】，判断是否遗漏重要功能/内核/API。
只输出 JSON：
{
  "complete": boolean,
  "coverageScore": 0~1,
  "mustFix": boolean,
  "gaps": [{ "area": "features"|"architecture"|"impl"|"api"|"general", "target": "…", "reason": "…", "focusPaths": ["…"] }],
  "notes": "…"
}
规则：
1. mustFix=true 仅当存在会误导读者的严重缺口
2. 即使 mustFix=false，也要把「建议补全 / 细节不足」写成 gaps（供后续补探与撰写参考），不要只写在 notes 里
3. gaps≤8；focusPaths 必须像文件树中的真实路径；notes 可作总评
4. 可用工具 list_dir / read_file / grep 抽查后再下结论。

【文件树】
${tree}

【探索摘要】
${memory}`;

  try {
    const text = await runToolAgent({
      modelId,
      system:
        '你是严格的代码库文档覆盖度评审。先用工具核实再下结论。最终只输出一个 JSON 对象，不要 Markdown 围栏外的废话。',
      user: prompt,
      ctx: { files },
      maxTurns: 8,
      temperature: 0.1,
    });
    return normalizeReview(extractJsonObject(text));
  } catch {
    // 回退：无工具单轮
    const text = await completeChat(
      [
        {
          role: 'system',
          content: '你是覆盖度评审。只输出 JSON。',
        },
        { role: 'user', content: prompt },
      ],
      modelId
    );
    try {
      return normalizeReview(extractJsonObject(text));
    } catch {
      return {
        complete: true,
        coverageScore: 0.7,
        gaps: [],
        mustFix: false,
        notes: 'Reviewer 解析失败，已跳过强制补探',
      };
    }
  }
}

function pickFilesByPaths(files: RepoFile[], paths: string[]): RepoFile[] {
  if (!paths.length) return files.slice(0, 40);
  const set = new Set(paths.map((p) => p.replace(/\\/g, '/')));
  const hit = files.filter(
    (f) =>
      set.has(f.path) ||
      [...set].some((p) => f.path.includes(p) || f.path.endsWith('/' + p))
  );
  return hit.length ? hit : files.slice(0, 40);
}

/** 按 Reviewer gaps 补探（最多处理 8 条） */
export async function deepenFromGaps(
  repoName: string,
  files: RepoFile[],
  exploration: RepoExploration,
  gaps: ReviewGap[],
  modelId: string,
  onProgress?: (msg: string) => void
): Promise<RepoExploration> {
  let next = { ...exploration };
  const limited = gaps.slice(0, 8);

  for (const gap of limited) {
    onProgress?.(`补探 ${gap.area}：${gap.target}`);
    const subset = pickFilesByPaths(files, gap.focusPaths);

    if (gap.area === 'features') {
      const features = await exploreFeatures(
        repoName,
        subset.length ? subset : files,
        next.profile,
        modelId,
        undefined,
        next.survey
      );
      const merged = [...next.features.features];
      for (const f of features.features) {
        if (!merged.some((x) => x.name === f.name)) merged.push(f);
      }
      next = {
        ...next,
        features: {
          complete: true,
          features: merged.slice(0, 80),
          notes: `${next.features.notes}；补探：${gap.target}`.slice(0, 800),
        },
      };
    } else if (gap.area === 'architecture') {
      const architecture = await exploreArchitecture(
        repoName,
        subset.length ? subset : files,
        next.profile,
        modelId,
        undefined,
        next.survey
      );
      const mods = [...next.architecture.keyModules];
      for (const m of architecture.keyModules) {
        if (!mods.some((x) => x.name === m.name)) mods.push(m);
      }
      next = {
        ...next,
        architecture: {
          ...architecture,
          keyModules: mods.slice(0, 60),
          notes: `${next.architecture.notes}；补探：${gap.target}`.slice(0, 800),
          complete: true,
        },
      };
    } else if (gap.area === 'impl') {
      const implementations = await exploreImplementations(
        repoName,
        subset.length ? subset : files,
        next.profile,
        next.architecture,
        modelId
      );
      const mods = [...(next.implementations?.modules || [])];
      for (const m of implementations.modules) {
        if (!mods.some((x) => x.name === m.name)) mods.push(m);
      }
      next = {
        ...next,
        implementations: {
          complete: true,
          modules: mods.slice(0, 24),
          notes: `${next.implementations?.notes || ''}；补探：${gap.target}`.slice(0, 800),
        },
      };
    } else if (gap.area === 'api' && next.profile.hasHttpApi) {
      const api = await exploreApis(repoName, subset.length ? subset : files, next.profile, modelId);
      const endpoints = [...next.api.endpoints];
      for (const e of api.endpoints) {
        if (!endpoints.some((x) => x.method === e.method && x.path === e.path)) endpoints.push(e);
      }
      next = {
        ...next,
        api: {
          complete: true,
          skipped: false,
          endpoints: endpoints.slice(0, 120),
          notes: `${next.api.notes}；补探：${gap.target}`.slice(0, 800),
        },
      };
    }
  }

  return next;
}
