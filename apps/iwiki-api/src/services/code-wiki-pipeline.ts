import { existsSync, rmSync, mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { nanoid } from 'nanoid';
import { db } from '../db/init.js';
import { indexPageAsync } from './rag-index.js';
import { deletePageRecursive } from './page-delete.js';
import { recordPageEditors } from './permission.js';
import {
  clearCodeWikiFileHashes,
  getCodeWikiRow,
  updateCodeWikiProgress,
  upsertCodeWikiFileHash,
  type CodeWikiRow,
} from './code-wiki.js';
import { buildRepoTreeSummary, collectRepoFiles, type RepoFile } from './code-wiki-filter.js';
import { completeChat, resolveCodeWikiModelId } from './code-wiki-llm.js';
import { getCodeWikiWorkDir } from './code-wiki-paths.js';
import { ensureCodeWikiSubSpace } from './code-wiki-space.js';
import { assertSpaceQuota } from './space-quota.js';
import { appPath } from './public-url.js';
import { NotificationIntegration } from './notification/notification-integration.js';
import { fetchRepoArchive } from './code-wiki-fetch.js';
import {
  classifyProject,
  exploreApis,
  exploreArchitecture,
  exploreFeatures,
  exploreImplementations,
  explorationToMemory,
  renderApiMarkdown,
  renderArchitectureMarkdown,
  renderFeaturesMarkdown,
  surveyFromDocs,
  type RepoExploration,
} from './code-wiki-explore.js';
import { deepenFromGaps, reviewExploration, checkDocBaseline, reviewWrittenDocs, mergeDocGaps, formatExplorationReviewGuidance, type ReviewGap, type ExplorationReviewMemo } from './code-wiki-reviewer.js';
import { ensureRepoLinkMarkdown } from './code-wiki-markdown.js';
import { sanitizeMermaidInMarkdown } from './mermaid-sanitize.js';
import { cwLog, cwProgress, cwWarn } from './code-wiki-log.js';
import {
  clearCheckpoint,
  loadCheckpoint,
  saveCheckpoint,
  shouldSkipPhase,
  type CodeWikiCheckpoint,
} from './code-wiki-checkpoint.js';
import {
  createInitialProgressDetail,
  markWriteDone,
  parseProgressDetail,
  progressPercentFromDetail,
  setStep,
  stageMessageFromDetail,
  upsertWriteSubsteps,
  type ProgressDetail,
} from './code-wiki-progress.js';

type WikiPlanPage = {
  title: string;
  slug: string;
  parentSlug: string | null;
  focusPaths: string[];
  outline: string;
  kind?: 'features' | 'architecture' | 'api' | 'general';
};

type WikiPlan = {
  rootTitle: string;
  pages: WikiPlanPage[];
};

function extractJsonObject(text: string): unknown {
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const raw = fence ? fence[1] : text;
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('模型未返回 JSON');
  return JSON.parse(raw.slice(start, end + 1));
}

/** 去掉文首与页面标题重复的 # 一级标题（阅读页已有标题） */
function stripLeadingTitleH1(content: string, title: string): string {
  const raw = (content || '').replace(/^\uFEFF/, '');
  const m = raw.match(/^(\s*)#\s+(.+?)(\r?\n|$)/);
  if (!m) return content;
  if (m[2].trim() !== (title || '').trim()) return content;
  return raw.slice(m[0].length).replace(/^\s*\n/, '');
}

function persistProgress(
  id: string,
  detail: ProgressDetail,
  patch: Parameters<typeof updateCodeWikiProgress>[1] = {}
) {
  // 用户删除登记后立即停跑，避免写回幽灵进度 / 续跑
  if (!getCodeWikiRow(id)) {
    throw Object.assign(new Error('CODEWIKI_DELETED'), { code: 'CODEWIKI_DELETED' });
  }
  const progress = patch.progress ?? progressPercentFromDetail(detail);
  const stageMessage = patch.stageMessage ?? stageMessageFromDetail(detail);
  updateCodeWikiProgress(id, {
    ...patch,
    progressDetail: detail,
    progress,
    stageMessage,
  });
  const running = detail.steps.find((s) => s.status === 'running');
  const stepBit = running
    ? `${running.id}${running.detail ? ` | ${running.detail}` : ''}`
    : stageMessage;
  cwProgress(
    id,
    `wiki=${id} ${progress}% ${patch.status ? `[${patch.status}] ` : ''}${stepBit}`
  );
}

function normalizePlanPages(raw: WikiPlanPage[]): WikiPlanPage[] {
  const pages = raw
    .filter((p) => {
      const slug = (p.slug || '').toLowerCase();
      const title = (p.title || '').trim();
      // 内部质检页不进用户 Wiki
      if (slug === 'limitations' || title === '已知局限') return false;
      return true;
    })
    .slice(0, 22)
    .map((p, i) => {
    const slug = (p.slug || `page-${i + 1}`).replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 40);
    return {
      title: p.title || `文档 ${i + 1}`,
      slug,
      parentSlug: p.parentSlug
        ? String(p.parentSlug).replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 40)
        : null,
      focusPaths: Array.isArray(p.focusPaths) ? p.focusPaths.slice(0, 10) : [],
      outline: p.outline || '',
      kind: p.kind,
    };
  });
  const slugs = new Set(pages.map((p) => p.slug));
  for (const p of pages) {
    if (p.parentSlug === p.slug || (p.parentSlug && !slugs.has(p.parentSlug))) {
      p.parentSlug = null;
    }
  }
  // 限制最多 2 层：孙节点提升到父级
  for (const p of pages) {
    if (!p.parentSlug) continue;
    const parent = pages.find((x) => x.slug === p.parentSlug);
    if (parent?.parentSlug) {
      p.parentSlug = parent.parentSlug;
    }
  }
  const depth = (slug: string, guard = 0): number => {
    if (guard > 8) return 0;
    const page = pages.find((x) => x.slug === slug);
    if (!page?.parentSlug) return 0;
    return 1 + depth(page.parentSlug, guard + 1);
  };
  return [...pages].sort((a, b) => depth(a.slug) - depth(b.slug));
}

/** 仅允许这些作为侧栏顶层（其余必须挂父子） */
const TOP_LEVEL_SLUGS = new Set([
  'getting-started',
  'features',
  'architecture',
  'api',
  'build-deploy',
]);

function isTopLevelPage(p: WikiPlanPage): boolean {
  if (p.kind === 'features' || p.kind === 'architecture' || p.kind === 'api') return true;
  return TOP_LEVEL_SLUGS.has(p.slug);
}

/** 更像「产品/功能」叙述，应挂在 features 下 */
function looksLikeFeatureChild(title: string, slug: string): boolean {
  const t = `${title} ${slug}`;
  return /功能|玩法|关卡|剧情|用户故事|用例|能力|业务|操作指南|使用场景/.test(t);
}

/** 更像「技术/模块/子系统」，应挂在 architecture 下 */
function looksLikeArchitectureChild(title: string, slug: string): boolean {
  const t = `${title} ${slug}`;
  return /架构|内核|引擎|实现|模块|系统|子系统|运行时|视图|渲染|音频|事件|窗口|网络|调度|数据流|状态|缓冲|循环|帧率|核心|管道|管理|存档|常量|工具类|依赖注入|中间件/.test(
    t
  );
}

function looksLikeBuildChild(title: string, slug: string): boolean {
  const t = `${title} ${slug}`;
  return /构建|部署|安装|依赖|环境|打包|CI|Docker|资源与依赖|快速开始|入门|Getting/.test(t);
}

/**
 * 校正文档树 IA：顶层只保留少数导航页；模块进架构、能力进功能、构建进部署。
 * 不信任模型随意挂的 parentSlug（常见错误：把引擎/渲染挂到「项目功能」下）。
 */
function enforceWikiHierarchy(plan: WikiPlan): WikiPlan {
  let pages = [...plan.pages].filter((p) => {
    const t = `${p.title}${p.slug}`.toLowerCase();
    if (p.slug === 'limitations' || /已知局限|已知问题|限制与风险/.test(p.title)) return false;
    if (/空壳|质检|reviewer/.test(t)) return false;
    return true;
  });

  const ensureTop = (
    slug: string,
    title: string,
    kind: WikiPlanPage['kind'],
    outline: string
  ) => {
    let hit = pages.find((p) => p.slug === slug || (kind !== 'general' && p.kind === kind));
    if (!hit) {
      hit = { title, slug, parentSlug: null, focusPaths: [], outline, kind };
      pages.unshift(hit);
    } else {
      hit.slug = slug;
      hit.parentSlug = null;
      if (kind !== 'general') hit.kind = kind;
      if (!hit.title) hit.title = title;
    }
    return hit;
  };

  const features = ensureTop('features', '项目功能', 'features', '完整功能清单与如何实现');
  const arch = ensureTop(
    'architecture',
    '技术架构',
    'architecture',
    '分层、模块、数据流与内核'
  );
  const build = ensureTop('build-deploy', '构建与部署', 'general', '构建脚本、环境与部署');

  // 快速开始：顶层；若模型写成功能子页则抬升
  const getting = pages.find(
    (p) =>
      p.slug === 'getting-started' ||
      /快速开始|入门|Getting Started/i.test(p.title)
  );
  if (getting) {
    getting.slug = 'getting-started';
    getting.parentSlug = null;
    getting.kind = 'general';
  }

  for (const p of pages) {
    if (p.slug === features.slug || p.slug === arch.slug || p.slug === build.slug) {
      p.parentSlug = null;
      continue;
    }
    if (p.kind === 'api' || p.slug === 'api') {
      p.parentSlug = null;
      continue;
    }
    if (p.slug === 'getting-started') {
      p.parentSlug = null;
      continue;
    }

    // 强制重挂：技术向 → architecture；构建/入门向 → build；功能向 → features
    if (p.slug === 'core-impl' || p.slug === 'data-flow' || looksLikeArchitectureChild(p.title, p.slug)) {
      p.parentSlug = arch.slug;
      continue;
    }
    if (looksLikeBuildChild(p.title, p.slug) && p.slug !== 'getting-started') {
      // 「入门」已抬升；其余构建/依赖挂 build
      if (/入门|快速开始/.test(p.title)) {
        p.slug = 'getting-started';
        p.parentSlug = null;
      } else {
        p.parentSlug = build.slug;
      }
      continue;
    }
    if (looksLikeFeatureChild(p.title, p.slug)) {
      p.parentSlug = features.slug;
      continue;
    }

    // 默认：有探索模块味的 general 进架构，避免再堆到功能下
    if (p.kind === 'general') {
      p.parentSlug = arch.slug;
    } else if (!p.parentSlug || !pages.some((x) => x.slug === p.parentSlug)) {
      p.parentSlug = arch.slug;
    }
  }

  // 架构下至少要有模块子页：若仍为空，用标题含模块感的页兜底（已在上面处理）
  const archChildren = pages.filter((p) => p.parentSlug === arch.slug);
  if (archChildren.length < 2) {
    for (const p of pages) {
      if (isTopLevelPage(p) || p.parentSlug === features.slug) continue;
      if (p.parentSlug === build.slug) continue;
      if (p.kind === 'general') p.parentSlug = arch.slug;
    }
  }

  // 功能下不要塞技术模块：再次清扫
  for (const p of pages) {
    if (p.parentSlug !== features.slug) continue;
    if (looksLikeArchitectureChild(p.title, p.slug) || p.slug === 'core-impl' || p.slug === 'data-flow') {
      p.parentSlug = arch.slug;
    }
  }

  // 限制顶层数量：非白名单顶层全部挂到 architecture
  for (const p of pages) {
    if (p.parentSlug) continue;
    if (isTopLevelPage(p) || p.slug === 'getting-started') continue;
    p.parentSlug = arch.slug;
  }

  // 去重 slug
  const seen = new Set<string>();
  pages = pages.filter((p) => {
    if (seen.has(p.slug)) return false;
    seen.add(p.slug);
    return true;
  });

  return { ...plan, pages: normalizePlanPages(pages) };
}

function ensureCorePages(plan: WikiPlan, hasApi: boolean): WikiPlan {
  let pages = [...plan.pages];
  if (!hasApi) {
    pages = pages.filter((p) => p.kind !== 'api' && p.slug !== 'api');
  }
  const ensure = (
    slug: string,
    title: string,
    kind: WikiPlanPage['kind'],
    outline: string,
    parentSlug: string | null = null
  ) => {
    const existing = pages.find(
      (p) => p.slug === slug || (kind && kind !== 'general' && p.kind === kind)
    );
    if (existing) {
      // 已有页也校正父级，避免模型挂错后 ensure 直接跳过
      if (parentSlug !== undefined) existing.parentSlug = parentSlug;
      if (kind !== 'general') existing.kind = kind;
      return;
    }
    pages.unshift({
      title,
      slug,
      parentSlug,
      focusPaths: [],
      outline,
      kind,
    });
  };
  ensure('features', '项目功能', 'features', '按模版：产品定位 + 功能目录 + 分块能力/实现/证据', null);
  ensure('architecture', '技术架构', 'architecture', '分层、模块、数据流与内核', null);
  ensure('core-impl', '内核与关键实现', 'general', '核心模块如何实现：入口、符号、调用流', 'architecture');
  ensure('data-flow', '数据流与状态', 'general', '关键数据如何流动与持久化', 'architecture');
  ensure('build-deploy', '构建与部署', 'general', '构建脚本、环境与部署', null);
  if (hasApi) {
    ensure('api', 'API 文档', 'api', '按模版：总览目录 + 分章 METHOD path + JSON 入参出参', null);
  }
  return enforceWikiHierarchy({ ...plan, pages: normalizePlanPages(pages) });
}

async function planWiki(
  repoName: string,
  files: RepoFile[],
  exploration: RepoExploration,
  modelId: string,
  priorReview?: ExplorationReviewMemo | null
): Promise<WikiPlan> {
  const tree = buildRepoTreeSummary(files, 60);
  const memory = explorationToMemory(exploration);
  const reviewGuide = formatExplorationReviewGuidance(priorReview);
  const sample = files
    .slice(0, 6)
    .map((f) => `### ${f.path}\n\`\`\`\n${f.content.slice(0, 800)}\n\`\`\``)
    .join('\n\n');

  const moduleHints = exploration.architecture.keyModules
    .slice(0, 12)
    .map((m) => `${m.name}${m.isCore ? '(内核)' : ''}`)
    .join('、');

  const coreMods = exploration.architecture.keyModules.filter((m) => m.isCore).slice(0, 6);
  const otherMods = exploration.architecture.keyModules.filter((m) => !m.isCore).slice(0, 8);

  const prompt = `你是资深技术文档信息架构（IA）设计师。基于仓库探索结果，规划「清晰、合理、可导航」的中文 Wiki 目录树。

仓库名：${repoName}
${tree}

【探索记忆】
${memory}
${reviewGuide ? `\n${reviewGuide}\n（规划时：为上述待完善点在对应技术子页的 outline 中要求写清，不要单独建「已知局限」页）\n` : ''}
已知关键模块：${moduleHints || '（见探索记忆）'}
内核模块候选：${coreMods.map((m) => m.name).join('、') || '无'}
其它模块候选：${otherMods.map((m) => m.name).join('、') || '无'}

部分源码：
${sample}

【目录骨架（必须遵守）】
侧栏顶层只允许这些（parentSlug=null），不要再堆其它顶层页：
1. getting-started「快速开始」（可选，有 README/构建说明时加）
2. features「项目功能」——只写产品能力/玩法/业务功能总览；其子页只能是功能向
3. architecture「技术架构」——总览分层；**引擎/内核/渲染/音频/事件/窗口/数据流等一律做它的子页**
4. api「API 文档」（仅当存在 HTTP API）
5. build-deploy「构建与部署」

错误示范（禁止）：
- 把「游戏引擎核心 / 渲染 / 音频 / 事件 / 内核实现 / 数据流」挂到「项目功能」下
- 「技术架构」下面没有子页，却把模块全塞进「项目功能」
- 顶层平铺十几个页面
- 单独建「已知局限 / 已知问题」页

正确示范：
- 项目功能
  - （可选）某一业务能力子页
- 技术架构
  - 游戏引擎核心
  - 渲染管道
  - 事件系统
  - 音频管理
  - 数据流与状态
- 构建与部署

只输出 JSON：
{
  "rootTitle": "… CodeWiki",
  "pages": [
    { "title": "快速开始", "slug": "getting-started", "parentSlug": null, "kind": "general", "focusPaths": ["README.md"], "outline": "…" },
    { "title": "项目功能", "slug": "features", "parentSlug": null, "kind": "features", "focusPaths": [], "outline": "…" },
    { "title": "技术架构", "slug": "architecture", "parentSlug": null, "kind": "architecture", "focusPaths": [], "outline": "…" },
    { "title": "游戏引擎核心", "slug": "game-core", "parentSlug": "architecture", "kind": "general", "focusPaths": ["真实路径"], "outline": "…" },
    { "title": "构建与部署", "slug": "build-deploy", "parentSlug": null, "kind": "general", "focusPaths": [], "outline": "…" }
  ]
}

要求：
1. 必须含 features、architecture；有 HTTP API 则含 api；建议含 build-deploy、getting-started
2. 按探索到的真实模块，在 architecture 下规划 4～10 个技术子页（优先内核与关键模块）；focusPaths 用真实路径
3. features 下最多 0～3 个功能向子页；不要把技术模块挂过去
4. parentSlug 最多 2 层；合计建议 8～16 页；slug 英文短横线；禁止臆造模块
5. outline 写清该页应覆盖的要点（便于后续一次写完）`;

  try {
    const text = await completeChat(
      [
        {
          role: 'system',
          content:
            '只输出合法 JSON。你是文档 IA 设计师：目录必须让读者先看功能、再下钻技术模块；技术模块只能挂在 architecture 下，禁止扁平、禁止把引擎/渲染等挂到 features 下。',
        },
        { role: 'user', content: prompt },
      ],
      modelId
    );
    const parsed = extractJsonObject(text) as WikiPlan;
    if (!parsed?.pages?.length) throw new Error('empty');
    return ensureCorePages(
      {
        rootTitle: parsed.rootTitle || `${repoName} CodeWiki`,
        pages: normalizePlanPages(
          parsed.pages.map((p) => ({
            ...p,
            kind:
              p.kind ||
              (p.slug === 'api'
                ? 'api'
                : p.slug === 'features'
                  ? 'features'
                  : p.slug === 'architecture'
                    ? 'architecture'
                    : 'general'),
          }))
        ),
      },
      exploration.profile.hasHttpApi
    );
  } catch {
    const paths = files.map((f) => f.path);
    const pick = (...cands: string[]) =>
      cands.filter((c) => paths.some((p) => p === c || p.endsWith('/' + c) || p.includes(c))).slice(0, 6);
    const mods = exploration.architecture.keyModules.slice(0, 8);
    const modulePages: WikiPlanPage[] = mods.map((m, i) => ({
      title: m.name,
      slug: `mod-${String(m.name)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 24) || i + 1}`,
      parentSlug: 'architecture',
      kind: 'general' as const,
      focusPaths: m.path ? [m.path] : paths.filter((p) => /src\//.test(p)).slice(0, 4),
      outline: m.responsibility || '模块说明',
    }));
    return ensureCorePages(
      {
        rootTitle: `${repoName} CodeWiki`,
        pages: normalizePlanPages([
          {
            title: '快速开始',
            slug: 'getting-started',
            parentSlug: null,
            kind: 'general',
            focusPaths: pick('README.md'),
            outline: '克隆、构建与运行',
          },
          {
            title: '项目功能',
            slug: 'features',
            parentSlug: null,
            kind: 'features',
            focusPaths: pick('README.md'),
            outline: '功能清单',
          },
          {
            title: '技术架构',
            slug: 'architecture',
            parentSlug: null,
            kind: 'architecture',
            focusPaths: paths.filter((p) => /src\/|apps\//.test(p)).slice(0, 6),
            outline: '架构分层',
          },
          ...modulePages,
          {
            title: 'API 文档',
            slug: 'api',
            parentSlug: null,
            kind: 'api',
            focusPaths: paths.filter((p) => /route|api/i.test(p)).slice(0, 8),
            outline: '入参出参',
          },
          {
            title: '构建与部署',
            slug: 'build-deploy',
            parentSlug: null,
            kind: 'general',
            focusPaths: pick('Dockerfile', 'package.json', 'docker-compose.yml'),
            outline: '构建脚本与部署',
          },
        ]),
      },
      exploration.profile.hasHttpApi
    );
  }
}

async function writePageDoc(
  repoName: string,
  page: WikiPlanPage,
  files: RepoFile[],
  memorySummary: string,
  exploration: RepoExploration,
  modelId: string,
  rewriteHint?: string,
  priorReview?: ExplorationReviewMemo | null
): Promise<string> {
  const reviewGuide = formatExplorationReviewGuidance(priorReview);
  const pageGaps =
    priorReview?.gaps?.filter(
      (g) =>
        g.target === page.slug ||
        g.target === page.title ||
        (page.kind && g.area === page.kind) ||
        page.title.includes(g.target) ||
        g.target.includes(page.title)
    ) || [];
  const pageGapHint = pageGaps.length
    ? pageGaps.map((g) => `- ${g.target}：${g.reason}`).join('\n')
    : '';
  const hintBlock = [
    rewriteHint
      ? `【成文 Reviewer 补写要求】\n${rewriteHint}\n请针对上述缺口补全，保留已有正确内容，禁止空话。`
      : '',
    reviewGuide
      ? `${reviewGuide}\n撰写本页时请优先补足与本页相关的评审点；证据不足则明确写「源码未完整体现」。`
      : '',
    pageGapHint ? `【与本页直接相关的评审点】\n${pageGapHint}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  if (page.kind === 'features' || page.slug === 'features') {
    // 核心页由探索 JSON 渲染；软建议已通过补探写回 exploration
    return renderFeaturesMarkdown(exploration.features, exploration.profile);
  }
  if (page.kind === 'architecture' || page.slug === 'architecture') {
    return renderArchitectureMarkdown(
      exploration.architecture,
      exploration.profile,
      exploration.implementations
    );
  }
  if (page.kind === 'api' || page.slug === 'api') {
    return renderApiMarkdown(exploration.api, exploration.profile);
  }

  const byPath = new Map(files.map((f) => [f.path, f]));
  const chunks: string[] = [];
  for (const p of page.focusPaths) {
    const hit =
      byPath.get(p) || files.find((f) => f.path.endsWith('/' + p) || f.path.includes(p));
    if (!hit) continue;
    chunks.push(`### ${hit.path}\n\`\`\`${hit.language}\n${hit.content.slice(0, 3500)}\n\`\`\``);
  }
  // 评审指出的路径优先纳入证据
  for (const g of pageGaps) {
    for (const p of g.focusPaths || []) {
      const hit =
        byPath.get(p) || files.find((f) => f.path.endsWith('/' + p) || f.path.includes(p));
      if (!hit) continue;
      const block = `### ${hit.path}\n\`\`\`${hit.language}\n${hit.content.slice(0, 3500)}\n\`\`\``;
      if (!chunks.includes(block)) chunks.push(block);
    }
  }
  if (!chunks.length) {
    chunks.push(
      ...files.slice(0, 4).map((f) => `### ${f.path}\n\`\`\`\n${f.content.slice(0, 2000)}\n\`\`\``)
    );
  }
  const evidence = chunks.join('\n\n');

  const draft = await completeChat(
    [
      {
        role: 'system',
        content:
          '你是资深技术写作者。输出可直接发布的中文 Markdown。语气专业、结构清晰；证据不足写「源码未体现」，禁止幻觉。从二级标题（##）起笔，不要写与文档标题重复的一级标题 #；可用到四级标题；关键流程可附简短 mermaid 流程图。必须参考「探索评审」意见完善相关细节。',
      },
      {
        role: 'user',
        content: `仓库「${repoName}」专题文档

文档标题（阅读页已展示，正文不要再写 # 标题）：${page.title}
大纲：${page.outline || '按源码说明'}
项目类型：${exploration.profile.projectType}

【RepoMemory】
${memorySummary}
${hintBlock ? `\n${hintBlock}\n` : ''}
【证据】
${evidence}

要求：
1. 结构完整（概述 → 细节 → 证据路径），从 ## 开始，允许到 ####
2. 关键论断标注路径；至少一处用列表或表格归纳
3. 若逻辑适合，附一个 \`\`\`mermaid 流程图（flowchart TD）。节点/边文字若含 ()、=、/、->、空格、引号，必须用双引号包住，例如 A["foo()->bar"]、B{"a=1"}、C -->|"x=1"| D；禁止在未加引号的节点文案里写 ->
4. 不要 JSON、不要整篇 markdown 代码围栏、不要重复文档标题作为 # 一级标题
5. 若评审提到本页相关缺口，正文中必须专门小节或段落回应（有证据则写清机制，无证据则写局限）`,
      },
    ],
    modelId
  );

  const refined = await verifyAndRefine(page.title, draft, evidence, modelId, reviewGuide);
  return sanitizeMermaidInMarkdown(stripLeadingTitleH1(refined, page.title));
}

async function verifyAndRefine(
  title: string,
  draft: string,
  evidence: string,
  modelId: string,
  priorReviewGuide?: string
): Promise<string> {
  try {
    const text = await completeChat(
      [
        {
          role: 'system',
          content:
            '你是文档校验 Agent。检查：1) 是否空话套话 2) 路径是否像真实文件 3) 标题层级是否合理（可用到 h4）4) 有无明显幻觉 5) 是否回应了探索评审关注点。合格只输出 OK；否则输出修订后的完整 Markdown（无解释、无 JSON）。',
        },
        {
          role: 'user',
          content: `标题：${title}

【证据】
${evidence.slice(0, 12000)}
${priorReviewGuide ? `\n${priorReviewGuide}\n` : ''}
【草稿】
${draft.slice(0, 12000)}

检查是否编造不存在的 API/类/文件；论断是否可追溯；评审关注点是否被敷衍跳过。`,
        },
      ],
      modelId
    );
    const trimmed = text.trim();
    if (!trimmed || /^OK\b/i.test(trimmed)) return draft;
    const fence = trimmed.match(/^```(?:markdown|md)?\s*([\s\S]*?)```$/i);
    return (fence ? fence[1] : trimmed).trim() || draft;
  } catch {
    return draft;
  }
}

function insertPage(opts: {
  spaceId: string;
  parentId: string | null;
  title: string;
  content: string;
  editorId: string;
}) {
  // 空间配额：CodeWiki 生成的文档同样占额度，超限直接抛错让任务失败并给出原因
  assertSpaceQuota(opts.spaceId, { pages: 1, bytes: Buffer.byteLength(opts.content, 'utf8') });
  const id = `page-${nanoid(8)}`;
  const now = new Date().toISOString().slice(0, 10);
  db.prepare(
    `INSERT INTO pages (id, space_id, parent_id, title, content, visibility, editor_id, view_count, updated_at)
     VALUES (?, ?, ?, ?, ?, 'public', ?, 0, ?)`
  ).run(id, opts.spaceId, opts.parentId, opts.title, opts.content, opts.editorId, now);
  recordPageEditors(id, opts.editorId, opts.editorId, []);
  indexPageAsync(id, opts.title, opts.content);
  return id;
}

function buildIndexContent(
  repo: CodeWikiRow,
  plan: WikiPlan,
  exploration: RepoExploration,
  modelId: string,
  children: { title: string; id: string; parentSlug: string | null; slug: string }[],
  spaceId: string
) {
  const top = children.filter((c) => !c.parentSlug);
  const byParent = new Map<string, typeof children>();
  for (const c of children) {
    if (!c.parentSlug) continue;
    const list = byParent.get(c.parentSlug) || [];
    list.push(c);
    byParent.set(c.parentSlug, list);
  }
  const linkLine = (c: { title: string; id: string }) =>
    `- [${c.title}](${appPath(`/space/${spaceId}/page/${c.id}`)})`;
  const links = top
    .map((c) => {
      const nested = byParent.get(c.slug) || [];
      const nestedMd = nested.map((n) => `  ${linkLine(n)}`).join('\n');
      return nestedMd ? `${linkLine(c)}\n${nestedMd}` : linkLine(c);
    })
    .join('\n');

  const featOk = exploration.features.complete ? '完毕' : '未完全完毕';
  const archOk = exploration.architecture.complete ? '完毕' : '未完全完毕';
  const apiOk = exploration.api.skipped
    ? '不适用（无 HTTP API）'
    : exploration.api.complete
      ? '完毕'
      : '未完全完毕';

  const raw = `**仓库链接**：[${repo.repo_url}](${repo.repo_url})

> 由 CodeWiki Agent 自动生成。**生成者与平台管理员可编辑**；全员可查看。

| 项 | 值 |
|----|-----|
| 仓库 | [${repo.repo_url}](${repo.repo_url}) |
| 分支 | \`${repo.default_branch ?? '-'}\` |
| Commit | \`${repo.head_commit?.slice(0, 12) ?? '-'}\` |
| 项目类型 | ${exploration.profile.projectType} |
| 模型 | \`${modelId}\` |
| 功能探索 | ${featOk} |
| 架构探索 | ${archOk} |
| API 探索 | ${apiOk} |
| 生成时间 | ${new Date().toISOString()} |

## 文档目录

以下为本仓库 Wiki 的全部子文档，点击标题即可打开：

${links || '_（暂无子文档）_'}

## 说明

- 资源文件（图片、\`node_modules\` 等）已在分析阶段忽略
- 有 HTTP API 时已生成含入参/出参的接口文档
- 仓库更新后请在个人主页点击「手动更新」
- 目录链接使用站内路径，可在阅读页直接跳转
`;
  return ensureRepoLinkMarkdown(raw, repo.repo_url);
}

export type PipelineRuntimeOpts = {
  jobId?: string;
  onHeartbeat?: () => void;
};

export async function runCodeWikiPipeline(
  id: string,
  mode: 'generate' | 'update',
  opts: PipelineRuntimeOpts = {}
) {
  const row = getCodeWikiRow(id);
  if (!row) return;

  const work = getCodeWikiWorkDir(id);
  const repoDir = join(work, 'repo');
  const beat = () => {
    opts.onHeartbeat?.();
  };

  let modelId: string;
  try {
    modelId = resolveCodeWikiModelId(row.model_id, { bypassUserAccess: true });
  } catch (e) {
    updateCodeWikiProgress(id, {
      status: 'failed',
      progress: 100,
      stageMessage: '失败',
      errorMessage: e instanceof Error ? e.message : '模型不可用',
    });
    return;
  }

  let detail =
    parseProgressDetail(row.progress_detail) || createInitialProgressDetail(modelId);
  detail = { ...detail, modelId };

  let cp = loadCheckpoint(work);
  const canResume = Boolean(cp && cp.mode === mode && cp.phase !== 'done');
  cwLog(
    `pipeline ${canResume ? 'resume' : 'start'} wiki=${id} mode=${mode} model=${modelId}` +
      ` repo=${row.repo_name || row.repo_url}` +
      (canResume ? ` phase=${cp!.phase}` : '')
  );
  if (!canResume) {
    // 全新任务（含手动更新）：清断点，从头跑；更新会在 publish 前删旧树
    clearCheckpoint(work);
    cp = saveCheckpoint(work, {
      version: 1,
      mode,
      phase: 'clone',
      modelId,
      updatedAt: new Date().toISOString(),
    });
    detail = createInitialProgressDetail(modelId);
  } else {
    // 只更新总阶段文案，不把断点 phase 标成 running（否则会与后续真实步骤并存，卡在「从断点续跑…」）
    persistProgress(id, detail, {
      status: mode === 'update' ? 'updating' : row.status === 'ready' ? 'updating' : 'analyzing',
      errorMessage: null,
      stageMessage: '服务恢复，正在从断点续跑…',
      modelId,
    });
  }

  try {
    let branch = cp?.branch || row.default_branch || '';
    let commit = cp?.commit || row.head_commit || '';
    let files: RepoFile[] = [];
    let exploration = cp?.exploration;
    let plan = cp?.plan
      ? {
          rootTitle: cp.plan.rootTitle,
          pages: cp.plan.pages,
        }
      : null;

    // —— clone（下载公开源码包并解压，不依赖本机 git） ——
    if (!shouldSkipPhase(cp, 'clone')) {
      detail = setStep(detail, 'clone', 'running', '正在下载公开源码压缩包…');
      persistProgress(id, detail, {
        status: mode === 'update' ? 'updating' : 'cloning',
        errorMessage: null,
        modelId,
      });
      beat();
      const cloned = await fetchRepoArchive(row.repo_url, repoDir);
      branch = cloned.branch;
      commit = cloned.commit;
      cp = saveCheckpoint(work, {
        ...(cp || { version: 1, mode, modelId, updatedAt: '' }),
        version: 1,
        mode,
        modelId,
        phase: 'scan',
        branch,
        commit,
        updatedAt: new Date().toISOString(),
      });
      detail = setStep(
        detail,
        'clone',
        'done',
        `${branch}${commit ? ` @ ${commit.slice(0, 12)}` : ''}（zip）`
      );
      persistProgress(id, detail, { defaultBranch: branch, headCommit: commit });
    } else if (!existsSync(repoDir)) {
      // 断点在 clone 之后但仓库目录丢失 → 重新下载
      detail = setStep(detail, 'clone', 'running', '工作目录缺失，重新下载源码包…');
      persistProgress(id, detail);
      const cloned = await fetchRepoArchive(row.repo_url, repoDir);
      branch = cloned.branch;
      commit = cloned.commit;
      cp = saveCheckpoint(work, {
        ...cp!,
        phase: cp!.phase === 'clone' ? 'scan' : cp!.phase,
        branch,
        commit,
      });
      detail = setStep(
        detail,
        'clone',
        'done',
        `${branch}${commit ? ` @ ${commit.slice(0, 12)}` : ''}（zip）`
      );
    }

    // —— scan ——
    // 注意：files 在内存里初始恒为空，不能用 !files.length 触发重扫，否则会把 checkpoint.phase 打回 survey
    if (!shouldSkipPhase(cp, 'scan')) {
      detail = setStep(detail, 'scan', 'running', '全量扫描源码（忽略资源文件）…');
      persistProgress(id, detail, { status: 'analyzing' });
      beat();
      files = collectRepoFiles(repoDir);
      if (!files.length) {
        throw new Error('未找到可分析的源码文件（可能全是资源文件或仓库为空）');
      }
      writeFileSync(
        join(work, 'files.json'),
        JSON.stringify(
          files.map((f) => ({ path: f.path, hash: f.hash })),
          null,
          2
        )
      );
      cp = saveCheckpoint(work, {
        ...cp!,
        phase: 'survey',
        fileCount: files.length,
        branch,
        commit,
      });
      detail = setStep(
        detail,
        'scan',
        'done',
        `纳入 ${files.length} 个源码文件（将文档初探后再全量深探）`
      );
      persistProgress(id, detail);
    } else {
      files = collectRepoFiles(repoDir);
      if (!files.length) throw new Error('续跑时未找到源码文件，请删除后重试');
    }

    const reportExplore = async (stepId: string, message: string) => {
      beat();
      detail = setStep(detail, stepId, 'running', message);
      persistProgress(id, detail);
    };

    // —— survey：文档优先初探 ——
    if (!shouldSkipPhase(cp, 'survey') || !exploration?.survey?.complete) {
      detail = setStep(detail, 'survey', 'running', '搜索 README / 项目文档并初探…');
      persistProgress(id, detail);
      const survey = await surveyFromDocs(
        row.repo_name || 'repo',
        files,
        modelId,
        (m) => reportExplore('survey', m)
      );
      exploration = {
        profile: exploration?.profile || {
          projectType: '',
          category: 'other',
          hasHttpApi: false,
          stack: [],
          summary: '',
        },
        survey,
        features: exploration?.features || { complete: false, features: [], notes: '' },
        architecture: exploration?.architecture || {
          complete: false,
          overview: '',
          layers: [],
          keyModules: [],
          dataFlow: '',
          notes: '',
        },
        implementations: exploration?.implementations || {
          complete: false,
          modules: [],
          notes: '',
        },
        api: exploration?.api || {
          complete: false,
          skipped: true,
          endpoints: [],
          notes: '',
        },
      };
      cp = saveCheckpoint(work, { ...cp!, phase: 'classify', exploration });
      detail = setStep(
        detail,
        'survey',
        'done',
        survey.hasReadme
          ? `已读 README 等 ${survey.docPaths.length} 份文档`
          : survey.source === 'project_docs'
            ? `无 README，已用 ${survey.docPaths.length} 份项目文档初探`
            : `无文档，已用入口/配置做 bootstrap 初探`
      );
      persistProgress(id, detail);
    }

    // —— classify ——
    if (!shouldSkipPhase(cp, 'classify') || !exploration?.profile?.projectType) {
      detail = setStep(detail, 'classify', 'running', '判断项目类型…');
      persistProgress(id, detail);
      const profile = await classifyProject(
        row.repo_name || 'repo',
        files,
        modelId,
        (m) => reportExplore('classify', m),
        exploration?.survey
      );
      exploration = {
        profile,
        survey: exploration!.survey,
        features: exploration?.features || { complete: false, features: [], notes: '' },
        architecture: exploration?.architecture || {
          complete: false,
          overview: '',
          layers: [],
          keyModules: [],
          dataFlow: '',
          notes: '',
        },
        implementations: exploration?.implementations || {
          complete: false,
          modules: [],
          notes: '',
        },
        api: exploration?.api || {
          complete: false,
          skipped: !profile.hasHttpApi,
          endpoints: [],
          notes: '',
        },
      };
      cp = saveCheckpoint(work, { ...cp!, phase: 'features', exploration });
      detail = {
        ...setStep(
          detail,
          'classify',
          'done',
          `${profile.projectType}${profile.hasHttpApi ? '（含 HTTP API）' : '（无 HTTP API）'}`
        ),
        projectType: profile.projectType,
        hasApi: profile.hasHttpApi,
      };
      persistProgress(id, detail);
    }

    // —— features ——
    if (!shouldSkipPhase(cp, 'features') || !exploration?.features?.complete) {
      detail = setStep(detail, 'features', 'running', '全量分批探索业务功能…');
      persistProgress(id, detail);
      const features = await exploreFeatures(
        row.repo_name,
        files,
        exploration!.profile,
        modelId,
        (m) => reportExplore('features', m),
        exploration?.survey
      );
      exploration = { ...exploration!, features };
      cp = saveCheckpoint(work, { ...cp!, phase: 'architecture', exploration });
      detail = setStep(
        detail,
        'features',
        'done',
        `功能探索完毕（${features.features.length} 项，已覆盖 ${files.length} 文件）`
      );
      persistProgress(id, detail);
    }

    // —— architecture ——
    if (!shouldSkipPhase(cp, 'architecture') || !exploration?.architecture?.complete) {
      detail = setStep(detail, 'architecture', 'running', '全量分批探索技术架构…');
      persistProgress(id, detail);
      const architecture = await exploreArchitecture(
        row.repo_name,
        files,
        exploration!.profile,
        modelId,
        (m) => reportExplore('architecture', m),
        exploration?.survey
      );
      exploration = { ...exploration!, architecture };
      cp = saveCheckpoint(work, { ...cp!, phase: 'impl', exploration });
      detail = setStep(
        detail,
        'architecture',
        'done',
        `架构探索完毕（${architecture.keyModules.length} 个模块，内核 ${architecture.keyModules.filter((m) => m.isCore).length} 个）`
      );
      persistProgress(id, detail);
    }

    // —— impl：内核/模块如何实现 ——
    if (!shouldSkipPhase(cp, 'impl') || !exploration?.implementations?.complete) {
      detail = setStep(detail, 'impl', 'running', '深潜内核与关键模块实现…');
      persistProgress(id, detail);
      const implementations = await exploreImplementations(
        row.repo_name,
        files,
        exploration!.profile,
        exploration!.architecture,
        modelId,
        (m) => reportExplore('impl', m)
      );
      exploration = { ...exploration!, implementations };
      cp = saveCheckpoint(work, { ...cp!, phase: 'api', exploration });
      detail = setStep(
        detail,
        'impl',
        'done',
        `实现深潜完毕（${implementations.modules.length} 个模块，含内核 ${implementations.modules.filter((m) => m.isCore).length} 个）`
      );
      persistProgress(id, detail);
    }

    // —— api ——
    if (!shouldSkipPhase(cp, 'api') || !exploration?.api?.complete) {
      if (!exploration!.profile.hasHttpApi) {
        exploration = {
          ...exploration!,
          api: {
            complete: true,
            skipped: true,
            endpoints: [],
            notes: '未检测到 HTTP API，已跳过',
          },
        };
        detail = setStep(detail, 'api', 'skipped', '无 HTTP API，跳过');
      } else {
        detail = setStep(detail, 'api', 'running', 'tool agent 扫描路由并追读 handler…');
        persistProgress(id, detail);
        const api = await exploreApis(
          row.repo_name,
          files,
          exploration!.profile,
          modelId,
          (m) => reportExplore('api', m)
        );
        exploration = { ...exploration!, api };
        detail = setStep(
          detail,
          'api',
          'done',
          `API 探索完毕（${api.endpoints.length} 个接口）`
        );
      }
      cp = saveCheckpoint(work, { ...cp!, phase: 'review', exploration });
      writeFileSync(join(work, 'exploration.json'), JSON.stringify(exploration, null, 2));
      persistProgress(id, detail);
    }

    // —— review + deepen ——
    if (!shouldSkipPhase(cp, 'review')) {
      detail = setStep(detail, 'review', 'running', 'Reviewer 评估覆盖度…');
      persistProgress(id, detail, { status: 'analyzing' });
      beat();
      let review = await reviewExploration(
        row.repo_name || 'repo',
        files,
        exploration!,
        modelId
      );
      // 有结构化缺口就补探（含软建议）；mustFix 只影响文案严重程度
      if (review.gaps.length) {
        detail = setStep(
          detail,
          'review',
          'running',
          review.mustFix
            ? `发现 ${review.gaps.length} 处严重缺口，开始补探…`
            : `按评审建议补探 ${review.gaps.length} 处…`
        );
        persistProgress(id, detail);
        exploration = await deepenFromGaps(
          row.repo_name || 'repo',
          files,
          exploration!,
          review.gaps,
          modelId,
          (m) => {
            detail = setStep(detail, 'review', 'running', m);
            persistProgress(id, detail);
            beat();
          }
        );
        // 二次 review（最多一轮）
        review = await reviewExploration(
          row.repo_name || 'repo',
          files,
          exploration!,
          modelId
        );
        detail = setStep(
          detail,
          'review',
          'done',
          review.mustFix
            ? `补探后仍有风险（覆盖度 ${(review.coverageScore * 100).toFixed(0)}%）：${review.notes || review.gaps.map((g) => g.target).join('、')}`
            : `覆盖度 ${(review.coverageScore * 100).toFixed(0)}%${review.notes ? `：${review.notes}` : '：评审建议已纳入后续撰写'}`
        );
      } else {
        detail = setStep(
          detail,
          'review',
          'done',
          `覆盖度 ${(review.coverageScore * 100).toFixed(0)}%${review.notes ? `：${review.notes}` : ''}`
        );
      }
      const explorationReview: ExplorationReviewMemo = {
        coverageScore: review.coverageScore,
        mustFix: review.mustFix,
        notes: review.notes || '',
        gaps: review.gaps || [],
      };
      cp = saveCheckpoint(work, {
        ...cp!,
        phase: 'plan',
        exploration,
        explorationReview,
      });
      writeFileSync(join(work, 'exploration.json'), JSON.stringify(exploration, null, 2));
      writeFileSync(join(work, 'exploration-review.json'), JSON.stringify(explorationReview, null, 2));
      persistProgress(id, detail);
    }

    const priorReview = cp?.explorationReview || null;

    // —— plan ——
    if (!shouldSkipPhase(cp, 'plan') || !plan) {
      detail = setStep(detail, 'plan', 'running', '规划文档目录…');
      persistProgress(id, detail);
      beat();
      plan = await planWiki(row.repo_name || 'repo', files, exploration!, modelId, priorReview);
      writeFileSync(join(work, 'plan.json'), JSON.stringify(plan, null, 2));
      cp = saveCheckpoint(work, {
        ...cp!,
        phase: 'write',
        plan,
        writtenPages: [],
        writeIndex: 0,
        explorationReview: priorReview || cp?.explorationReview,
      });
      detail = setStep(detail, 'plan', 'done', `${plan.pages.length} 个页面`);
      persistProgress(id, detail);
    }

    // 更新：在撰写前删旧树（只做一次）；失败则中止，避免留下孤儿页
    const latest = getCodeWikiRow(id);
    if (mode === 'update' && latest?.root_page_id && (cp?.writeIndex ?? 0) === 0 && !cp?.pagesCleared) {
      deletePageRecursive(latest.root_page_id);
      updateCodeWikiProgress(id, { rootPageId: null });
      clearCodeWikiFileHashes(id);
      cp = saveCheckpoint(work, { ...cp!, pagesCleared: true });
    }

    // 若登记已被用户删除，停止后续写入
    if (!getCodeWikiRow(id)) return;

    // —— write ——
    const writtenPages = [...(cp?.writtenPages || [])];
    let writeIndex = cp?.writeIndex ?? writtenPages.length;
    detail = setStep(detail, 'write', 'running', `共 ${plan!.pages.length} 篇`);
    detail = upsertWriteSubsteps(
      detail,
      plan!.pages.map((p) => ({ slug: p.slug, title: p.title }))
    );
    for (const done of writtenPages) {
      detail = markWriteDone(detail, done.slug);
    }
    persistProgress(id, detail, { status: 'writing' });

    const memoryBits = [explorationToMemory(exploration!)];
    for (const done of writtenPages) {
      memoryBits.push(`- ${done.title}: ${done.content.slice(0, 220).replace(/\s+/g, ' ')}…`);
    }

    for (; writeIndex < plan!.pages.length; writeIndex++) {
      const page = plan!.pages[writeIndex];
      detail = upsertWriteSubsteps(
        detail,
        plan!.pages.map((p) => ({ slug: p.slug, title: p.title })),
        page.slug
      );
      detail = setStep(
        detail,
        'write',
        'running',
        `${page.title}（${writeIndex + 1}/${plan!.pages.length}）`
      );
      persistProgress(id, detail);
      beat();

      const content = await writePageDoc(
        row.repo_name,
        page,
        files,
        memoryBits.join('\n'),
        exploration!,
        modelId,
        undefined,
        priorReview || cp?.explorationReview
      );
      memoryBits.push(`- ${page.title}: ${content.slice(0, 220).replace(/\s+/g, ' ')}…`);
      writtenPages.push({
        title: page.title,
        slug: page.slug,
        parentSlug: page.parentSlug,
        content,
      });
      detail = markWriteDone(detail, page.slug);
      for (const p of page.focusPaths) {
        const f = files.find((x) => x.path === p || x.path.endsWith('/' + p));
        if (f) upsertCodeWikiFileHash(id, f.path, f.hash, null);
      }
      cp = saveCheckpoint(work, {
        ...cp!,
        phase: 'write',
        writtenPages,
        writeIndex: writeIndex + 1,
      });
    }

    detail = setStep(detail, 'write', 'done', `${writtenPages.length} 篇已生成`);

    // —— doc_review：成文基线硬检 + LLM 软检；每轮尽量一次补完，是否续轮由模型判断，上限 3 ——
    const DOC_REVIEW_MAX_ROUNDS = 3;
    let residualGaps: ReviewGap[] = [];
    if (!shouldSkipPhase(cp, 'doc_review')) {
      detail = setStep(detail, 'doc_review', 'running', '硬检与软检成文基线…');
      persistProgress(id, detail, { status: 'writing' });
      beat();

      const planPages = plan!.pages;
      const asWritten = () =>
        writtenPages.map((w) => {
          const pp = planPages.find((p) => p.slug === w.slug);
          return {
            title: w.title,
            slug: w.slug,
            parentSlug: w.parentSlug,
            content: w.content,
            kind: pp?.kind,
          };
        });

      const pickRewriteGaps = (hardGaps: ReviewGap[], soft: { mustFix: boolean; gaps: ReviewGap[] }) =>
        mergeDocGaps(
          hardGaps.filter((g) => /缺少|空壳|过短|缺失/.test(g.reason)),
          soft.mustFix ? soft.gaps : []
        );

      /** 按页面聚合缺口，一页一次写完（避免同一页拆多轮） */
      const groupGapsByPage = (gaps: ReviewGap[]) => {
        const bySlug = new Map<string, ReviewGap[]>();
        for (const g of gaps) {
          const page =
            planPages.find((p) => p.slug === g.target) ||
            planPages.find((p) => p.kind === g.area) ||
            planPages.find((p) => p.slug === 'features' && g.area === 'features') ||
            planPages.find((p) => p.slug === 'architecture' && g.area === 'architecture') ||
            planPages.find((p) => p.slug === 'api' && g.area === 'api');
          if (!page) continue;
          const list = bySlug.get(page.slug) || [];
          list.push(g);
          bySlug.set(page.slug, list);
        }
        return [...bySlug.entries()].map(([slug, gs]) => ({
          page: planPages.find((p) => p.slug === slug)!,
          gaps: gs,
          hint: [
            '本轮必须一次性补完下列全部缺口，不要故意留到下一轮：',
            ...gs.map((g, i) => `${i + 1}. ${g.reason}`),
            '证据不足处写清「源码未完整体现」，禁止空话。',
          ].join('\n'),
        }));
      };

      let lastHard = checkDocBaseline({
        pages: asWritten(),
        planSlugs: planPages.map((p) => ({ slug: p.slug, kind: p.kind, title: p.title })),
        exploration: exploration!,
      });
      let lastSoft = await reviewWrittenDocs(
        row.repo_name,
        exploration!,
        asWritten(),
        modelId,
        priorReview || cp?.explorationReview
      );
      let rewriteGaps = pickRewriteGaps(lastHard.gaps, lastSoft);
      let roundsDone = 0;
      let stopReason = '';

      while (rewriteGaps.length && roundsDone < DOC_REVIEW_MAX_ROUNDS) {
        roundsDone += 1;
        const pageJobs = groupGapsByPage(rewriteGaps);
        detail = setStep(
          detail,
          'doc_review',
          'running',
          `发现 ${rewriteGaps.length} 处缺口、涉及 ${pageJobs.length} 页，第 ${roundsDone} 轮尽量一次补完（上限 ${DOC_REVIEW_MAX_ROUNDS}）…`
        );
        persistProgress(id, detail);
        beat();

        const memoryBitsReview = [explorationToMemory(exploration!)];
        for (const done of writtenPages) {
          memoryBitsReview.push(
            `- ${done.title}: ${done.content.slice(0, 220).replace(/\s+/g, ' ')}…`
          );
        }

        for (const job of pageJobs) {
          const idx = writtenPages.findIndex((w) => w.slug === job.page.slug);
          if (idx < 0) continue;
          detail = setStep(
            detail,
            'doc_review',
            'running',
            `补写：${job.page.title}（第 ${roundsDone} 轮，合并 ${job.gaps.length} 项缺口）`
          );
          persistProgress(id, detail);
          beat();
          const content = await writePageDoc(
            row.repo_name,
            job.page,
            files,
            memoryBitsReview.join('\n'),
            exploration!,
            modelId,
            job.hint,
            priorReview || cp?.explorationReview
          );
          writtenPages[idx] = { ...writtenPages[idx], content };
          memoryBitsReview.push(
            `- ${job.page.title}（补写）: ${content.slice(0, 180).replace(/\s+/g, ' ')}…`
          );
        }

        cp = saveCheckpoint(work, {
          ...cp!,
          phase: 'doc_review',
          writtenPages,
          writeIndex: writtenPages.length,
        });

        lastHard = checkDocBaseline({
          pages: asWritten(),
          planSlugs: planPages.map((p) => ({ slug: p.slug, kind: p.kind, title: p.title })),
          exploration: exploration!,
        });
        lastSoft = await reviewWrittenDocs(
          row.repo_name,
          exploration!,
          asWritten(),
          modelId,
          priorReview || cp?.explorationReview
        );
        rewriteGaps = pickRewriteGaps(lastHard.gaps, lastSoft);

        // 模型判断是否还要继续；硬缺口还在但模型认为无需再轮 → 收工（缺口仅内部留存，不进用户 Wiki）
        const modelWantsMore = lastSoft.needAnotherRound === true;
        if (!rewriteGaps.length) {
          stopReason = '缺口已清空';
          break;
        }
        if (!modelWantsMore) {
          stopReason =
            lastSoft.roundAdvice ||
            lastSoft.notes ||
            '模型判断继续补写收益有限，收工';
          break;
        }
        if (roundsDone >= DOC_REVIEW_MAX_ROUNDS) {
          stopReason = `已达上限 ${DOC_REVIEW_MAX_ROUNDS} 轮`;
          break;
        }
        detail = setStep(
          detail,
          'doc_review',
          'running',
          `模型建议再开一轮：${(lastSoft.roundAdvice || lastSoft.notes || '仍有关键缺口').slice(0, 120)}`
        );
        persistProgress(id, detail);
      }

      residualGaps = mergeDocGaps(lastHard.gaps, lastSoft.mustFix ? lastSoft.gaps : []);
      // 内部质检结果只写工作目录，绝不发布到用户可见 Wiki
      if (residualGaps.length) {
        try {
          writeFileSync(
            join(work, 'doc-review-residual.json'),
            JSON.stringify(
              {
                coverageScore: lastHard.coverageScore,
                softScore: lastSoft.coverageScore,
                stopReason,
                gaps: residualGaps,
              },
              null,
              2
            ),
            'utf8'
          );
        } catch {
          /* ignore */
        }
      }
      const score = Math.min(lastHard.coverageScore, lastSoft.coverageScore);
      if (roundsDone > 0) {
        detail = setStep(
          detail,
          'doc_review',
          'done',
          residualGaps.length
            ? `补写 ${roundsDone} 轮后仍有内部质检项（覆盖度约 ${Math.round(lastHard.coverageScore * 100)}%）${stopReason ? `；${stopReason}` : ''}，不展示给读者`
            : `成文基线通过（补写 ${roundsDone} 轮，覆盖度约 ${Math.round(lastHard.coverageScore * 100)}%）`
        );
      } else {
        detail = setStep(
          detail,
          'doc_review',
          'done',
          residualGaps.length
            ? `基线基本通过（内部保留 ${residualGaps.length} 项质检备注，覆盖度约 ${Math.round(score * 100)}%）`
            : `成文基线通过（覆盖度约 ${Math.round(score * 100)}%）`
        );
      }
      persistProgress(id, detail);
      cp = saveCheckpoint(work, { ...cp!, phase: 'publish', writtenPages });
    } else {
      detail = setStep(detail, 'doc_review', 'done', '断点跳过成文评审');
    }

    detail = setStep(detail, 'publish', 'running', '写入页面与 RAG…');
    persistProgress(id, detail, { status: 'indexing' });
    beat();

    cp = saveCheckpoint(work, { ...cp!, phase: 'publish' });

    if (!getCodeWikiRow(id)) return;

    // 每个仓库对应一个子空间（挂在「代码仓库 Wiki」下），而非根文档
    const wikiSpaceId = ensureCodeWikiSubSpace(
      row.wiki_space_id ?? null,
      plan!.rootTitle || row.repo_name || 'CodeWiki'
    );
    updateCodeWikiProgress(id, { wikiSpaceId });

    const rootId = insertPage({
      spaceId: wikiSpaceId,
      parentId: null,
      title: plan!.rootTitle,
      content: `生成中，请稍候刷新…`,
      editorId: row.user_id,
    });

    const slugToId = new Map<string, string>();
    const publishedChildren: {
      title: string;
      id: string;
      parentSlug: string | null;
      slug: string;
    }[] = [];

    for (const child of writtenPages) {
      const parentId =
        child.parentSlug && slugToId.has(child.parentSlug)
          ? slugToId.get(child.parentSlug)!
          : rootId;
      const pid = insertPage({
        spaceId: wikiSpaceId,
        parentId,
        title: child.title,
        content: child.content,
        editorId: row.user_id,
      });
      slugToId.set(child.slug, pid);
      publishedChildren.push({
        title: child.title,
        id: pid,
        parentSlug: child.parentSlug,
        slug: child.slug,
      });
    }

    // 中间父页：文末追加子文档目录链接
    const kidsByParentSlug = new Map<string, typeof publishedChildren>();
    for (const c of publishedChildren) {
      if (!c.parentSlug) continue;
      const list = kidsByParentSlug.get(c.parentSlug) || [];
      list.push(c);
      kidsByParentSlug.set(c.parentSlug, list);
    }
    const now = new Date().toISOString().slice(0, 10);
    for (const [parentSlug, kids] of kidsByParentSlug) {
      const parentId = slugToId.get(parentSlug);
      if (!parentId) continue;
      const parentRow = db.prepare('SELECT content FROM pages WHERE id = ?').get(parentId) as
        | { content: string }
        | undefined;
      if (!parentRow) continue;
      const toc = kids
        .map((k) => `- [${k.title}](${appPath(`/space/${wikiSpaceId}/page/${k.id}`)})`)
        .join('\n');
      const appendix = `\n\n## 子文档\n\n${toc}\n`;
      if (parentRow.content.includes('## 子文档')) continue;
      const nextContent = `${parentRow.content.trimEnd()}${appendix}`;
      db.prepare('UPDATE pages SET content = ?, updated_at = ? WHERE id = ?').run(
        nextContent,
        now,
        parentId
      );
    }

    let indexMd = buildIndexContent(
      { ...row, default_branch: branch, head_commit: commit },
      plan!,
      exploration!,
      modelId,
      publishedChildren,
      wikiSpaceId
    );
    indexMd = ensureRepoLinkMarkdown(indexMd, row.repo_url);
    db.prepare('UPDATE pages SET content = ?, updated_at = ? WHERE id = ?').run(indexMd, now, rootId);
    indexPageAsync(rootId, plan!.rootTitle, indexMd);

    detail = setStep(detail, 'publish', 'done', '已发布');
    persistProgress(id, detail, {
      status: 'ready',
      progress: 100,
      stageMessage: '生成完成',
      rootPageId: rootId,
      defaultBranch: branch,
      headCommit: commit,
      errorMessage: null,
      modelId,
    });

    saveCheckpoint(work, { ...cp!, phase: 'done' });
    clearCheckpoint(work);
    cwLog(`pipeline finished wiki=${id} repo=${row.repo_name || row.repo_url} rootPage=${rootId}`);

    // 文档生成完毕：给发起用户发送通知（失败不阻断 pipeline）
    try {
      await NotificationIntegration.sendCodeWikiCompleteNotification(
        row.user_id,
        id,
        row.repo_name || row.repo_url,
        wikiSpaceId,
        plan!.rootTitle || row.repo_name || 'CodeWiki'
      );
    } catch (e) {
      cwWarn(`notify code wiki complete failed: ${e instanceof Error ? e.message : String(e)}`);
    }

    // 仅成功结束后清理 clone，失败/中断保留以便续跑
    try {
      if (existsSync(repoDir)) rmSync(repoDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : '生成失败';
    // 用户已删除登记：安静退出，由队列侧清任务且不续跑
    if (
      message === 'CODEWIKI_DELETED' ||
      (e as { code?: string })?.code === 'CODEWIKI_DELETED' ||
      !getCodeWikiRow(id)
    ) {
      cwWarn(`pipeline stop: wiki deleted id=${id}`);
      try {
        clearCheckpoint(work);
      } catch {
        /* ignore */
      }
      return;
    }
    const runningStep = detail.steps.find((s) => s.status === 'running');
    if (runningStep) {
      detail = setStep(detail, runningStep.id, 'failed', message.slice(0, 200));
    }
    // 可恢复错误：保持非 ready，由队列重新认领续跑；仅明确不可恢复时标 failed
    const fatal =
      /无法下载公开源码包|无法拉取仓库|未找到可分析的源码|模型未配置|不支持的模型|模型未配置可用/.test(message);
    cwWarn(
      `pipeline ${fatal ? 'fatal' : 'interrupt'} wiki=${id}: ${message.slice(0, 300)}`
    );
    if (!getCodeWikiRow(id)) return;
    persistProgress(id, detail, {
      status: fatal ? 'failed' : row.status === 'updating' || mode === 'update' ? 'updating' : 'analyzing',
      stageMessage: fatal ? '失败' : '任务中断，排队续跑中',
      errorMessage: message.slice(0, 1000),
    });
    if (fatal) {
      // 致命失败：仍保留 checkpoint 以便用户点重试时可能跳过已完成阶段
      throw e instanceof Error ? e : new Error(message);
    }
    throw e instanceof Error ? e : new Error(message);
  }
}

