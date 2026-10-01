import type { RepoFile } from './code-wiki-filter.js';
import {
  buildRepoTreeSummary,
  chunkFiles,
  selectBootstrapFiles,
  selectProjectDocFiles,
} from './code-wiki-filter.js';
import { runToolAgent } from './code-wiki-agent-runtime.js';
import { completeChat } from './code-wiki-llm.js';

export type ProgressFn = (message: string) => void | Promise<void>;

const EXPLORE_BATCH =
  Number(process.env.CODE_WIKI_EXPLORE_BATCH) > 0
    ? Math.floor(Number(process.env.CODE_WIKI_EXPLORE_BATCH))
    : 28;

/** 每批用 tool agent 深挖入参/出参的接口数 */
const API_ENRICH_BATCH =
  Number(process.env.CODE_WIKI_API_ENRICH_BATCH) > 0
    ? Math.floor(Number(process.env.CODE_WIKI_API_ENRICH_BATCH))
    : 5;

/** 单次任务最多深挖的接口数（控成本） */
const API_MAX_ENDPOINTS =
  Number(process.env.CODE_WIKI_API_MAX_ENDPOINTS) > 0
    ? Math.floor(Number(process.env.CODE_WIKI_API_MAX_ENDPOINTS))
    : 80;

function extractJsonObject(text: string): unknown {
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const raw = fence ? fence[1] : text;
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('模型未返回 JSON');
  return JSON.parse(raw.slice(start, end + 1));
}

function orderByPrefer(files: RepoFile[], prefer: RegExp): RepoFile[] {
  const preferred = files.filter((f) => prefer.test(f.path));
  const rest = files.filter((f) => !prefer.test(f.path));
  return [...preferred, ...rest];
}

function formatSnippets(files: RepoFile[], perFile = 2200): string {
  return files
    .map((f) => `### ${f.path}\n\`\`\`${f.language}\n${f.content.slice(0, perFile)}\n\`\`\``)
    .join('\n\n');
}

/** 批次目录卡：只给路径 + 短头，迫使 agent 用 read_file 追读 */
function formatBatchCatalog(files: RepoFile[], headChars = 280): string {
  return files
    .map((f) => {
      const lines = f.content.split('\n').length;
      const head = f.content.slice(0, headChars).replace(/\s+/g, ' ').trim();
      return `- \`${f.path}\`（约 ${lines} 行）首段：${head}${f.content.length > headChars ? '…' : ''}`;
    })
    .join('\n');
}

const TOOL_EXPLORE_RULES =
  '必须用工具 list_dir / grep / read_file 自主打开证据文件的关键行后再下结论；禁止只凭文件头截断臆造细节。evidencePaths 只能写你实际读过的路径。最终只输出一个 JSON 对象，不要 Markdown 围栏外的废话。';

/** 探索主路径统一走 tool agent；失败时回退单轮 completeChat（可带片段） */
async function runExploreAgent(opts: {
  modelId: string;
  system: string;
  user: string;
  files: RepoFile[];
  maxTurns?: number;
  fallbackUser?: string;
}): Promise<string> {
  try {
    return await runToolAgent({
      modelId: opts.modelId,
      system: `${opts.system}\n\n${TOOL_EXPLORE_RULES}`,
      user: opts.user,
      ctx: { files: opts.files },
      maxTurns: opts.maxTurns ?? 8,
      temperature: 0.15,
    });
  } catch (e) {
    const fb = opts.fallbackUser || opts.user;
    return completeChat(
      [
        {
          role: 'system',
          content: `${opts.system}（工具不可用，仅依据给定片段；不确定写「源码未体现」。只输出 JSON。）`,
        },
        { role: 'user', content: fb },
      ],
      opts.modelId
    );
  }
}

export type ProjectProfile = {
  projectType: string;
  category: string;
  hasHttpApi: boolean;
  stack: string[];
  summary: string;
};

/** 文档优先初探：先看 README/docs，没有则搜其它说明 + 入口配置 */
export type DocSurvey = {
  complete: boolean;
  hasReadme: boolean;
  docPaths: string[];
  source: 'readme' | 'project_docs' | 'bootstrap' | 'mixed';
  preliminarySummary: string;
  hintedFeatures: string[];
  hintedArchitecture: string;
  entryHints: string[];
  openQuestions: string[];
  notes: string;
};

export type FeatureExploration = {
  complete: boolean;
  features: {
    name: string;
    description: string;
    /** 怎么做到的：入口、关键流程、核心数据结构（基于证据） */
    howItWorks?: string;
    evidencePaths: string[];
  }[];
  notes: string;
};

export type ArchitectureExploration = {
  complete: boolean;
  overview: string;
  layers: string[];
  keyModules: {
    name: string;
    responsibility: string;
    path?: string;
    /** 是否内核/核心引擎（调度、运行时、主循环、框架底座等） */
    isCore?: boolean;
  }[];
  dataFlow: string;
  notes: string;
};

export type ModuleImplementation = {
  name: string;
  isCore: boolean;
  role: string;
  entryPoints: string[];
  /** 实现机制：怎么初始化、关键算法/状态机、与其它模块如何协作 */
  mechanism: string;
  keySymbols: string[];
  callFlow: string;
  evidencePaths: string[];
};

export type ImplementationExploration = {
  complete: boolean;
  modules: ModuleImplementation[];
  notes: string;
};

export type ApiEndpointDoc = {
  method: string;
  path: string;
  summary: string;
  auth?: string;
  request: {
    pathParams?: string;
    query?: string;
    headers?: string;
    body?: string;
  };
  response: {
    success?: string;
    errors?: string;
  };
  evidencePath: string;
};

export type ApiExploration = {
  complete: boolean;
  skipped: boolean;
  basePath?: string;
  endpoints: ApiEndpointDoc[];
  notes: string;
};

export type RepoExploration = {
  profile: ProjectProfile;
  survey: DocSurvey;
  features: FeatureExploration;
  architecture: ArchitectureExploration;
  implementations: ImplementationExploration;
  api: ApiExploration;
};

function heuristicHasApi(files: RepoFile[]): boolean {
  return files.some(
    (f) =>
      /(^|\/)(routes?|controllers?|api|openapi|swagger)(\/|\.|$)/i.test(f.path) ||
      /\b(app\.(get|post|put|patch|delete)|router\.(get|post)|@Get|@Post|FastAPI|APIRouter)\b/.test(
        f.content.slice(0, 8000)
      )
  );
}

function surveyContextBlock(survey?: DocSurvey | null): string {
  if (!survey?.complete) return '（尚无文档初探结论）';
  return `【文档初探】来源=${survey.source}；有README=${survey.hasReadme ? '是' : '否'}
摘要：${survey.preliminarySummary}
文档路径：${survey.docPaths.slice(0, 20).join(', ') || '无'}
暗示功能：${survey.hintedFeatures.join('、') || '无'}
暗示架构：${survey.hintedArchitecture || '无'}
入口提示：${survey.entryHints.join('、') || '无'}
待深挖问题：${survey.openQuestions.join('；') || '无'}
备注：${survey.notes}`;
}

/**
 * 文档优先初探：先 README / docs / 项目内文档；
 * 若没有，则用配置清单 + 入口源码做 bootstrap 初探，再进入深度探索。
 */
export async function surveyFromDocs(
  repoName: string,
  files: RepoFile[],
  modelId: string,
  onProgress?: ProgressFn
): Promise<DocSurvey> {
  const docFiles = selectProjectDocFiles(files, 40);
  const hasReadme = docFiles.some((f) => /(^|\/)readme(\.[a-z0-9]+)?$/i.test(f.path));
  let source: DocSurvey['source'] = 'bootstrap';
  let evidence: RepoFile[] = [];

  if (docFiles.length && hasReadme) {
    source = docFiles.length > 1 ? 'mixed' : 'readme';
    evidence = docFiles.slice(0, 24);
    await onProgress?.(
      `文档初探：发现 README，连同 ${evidence.length} 份文档优先阅读…`
    );
  } else if (docFiles.length) {
    source = 'project_docs';
    evidence = docFiles.slice(0, 24);
    await onProgress?.(
      `文档初探：未找到 README，已搜索到 ${evidence.length} 份项目文档，据此初探…`
    );
  } else {
    source = 'bootstrap';
    evidence = selectBootstrapFiles(files, 18);
    await onProgress?.(
      `文档初探：仓库无明显 README/文档，改用配置与入口文件（${evidence.length} 个）做初步探索…`
    );
  }

  const tree = buildRepoTreeSummary(files, 120);
  const catalog = formatBatchCatalog(evidence, 400);
  const sample = formatSnippets(evidence, 3500);
  try {
    const text = await runExploreAgent({
      modelId,
      system:
        '你是仓库侦察 Agent。任务是「初步探索」：先根据 README/项目文档（或入口配置）建立全局图景，列出后续应深挖的问题。禁止臆造文档未提及的细节；不确定写「文档未体现」。',
      user: `仓库：${repoName}
初探材料来源：${source}${hasReadme ? '（含 README）' : '（无 README）'}

目录摘要（全仓）：
${tree}

【本批可读材料清单】（请用 read_file 打开关键文档全文/关键段落）
${catalog}

输出 JSON：
{
  "preliminarySummary": "2～5 句：项目是做什么的、给谁用、大致怎么组织",
  "hintedFeatures": ["文档/配置暗示的功能点"],
  "hintedArchitecture": "文档暗示的架构/模块划分（没有则写文档未体现）",
  "entryHints": ["建议深挖的入口路径或模块名"],
  "openQuestions": ["深度探索时应重点核实的问题，如内核如何启动、鉴权怎么做"],
  "notes": "初探备注（例如缺 README、仅有 package.json 等）"
}`,
      files,
      maxTurns: 6,
      fallbackUser: `仓库：${repoName}
初探材料来源：${source}
目录摘要：
${tree}
初探材料：
${sample}
输出同上 JSON 字段。`,
    });
    const parsed = extractJsonObject(text) as Partial<DocSurvey>;
    return {
      complete: true,
      hasReadme,
      docPaths: evidence.map((f) => f.path),
      source,
      preliminarySummary: String(parsed.preliminarySummary || ''),
      hintedFeatures: Array.isArray(parsed.hintedFeatures)
        ? parsed.hintedFeatures.map(String).slice(0, 30)
        : [],
      hintedArchitecture: String(parsed.hintedArchitecture || ''),
      entryHints: Array.isArray(parsed.entryHints)
        ? parsed.entryHints.map(String).slice(0, 20)
        : [],
      openQuestions: Array.isArray(parsed.openQuestions)
        ? parsed.openQuestions.map(String).slice(0, 20)
        : [],
      notes: String(parsed.notes || ''),
    };
  } catch (e) {
    return {
      complete: true,
      hasReadme,
      docPaths: evidence.map((f) => f.path),
      source,
      preliminarySummary: hasReadme
        ? '已定位 README，但初探解析失败，将转入源码深探。'
        : docFiles.length
          ? '已定位项目文档，但初探解析失败，将转入源码深探。'
          : '无明显文档，将直接基于源码深探。',
      hintedFeatures: [],
      hintedArchitecture: '',
      entryHints: [],
      openQuestions: ['全仓分批核实功能与架构实现'],
      notes: `初探解析失败：${e instanceof Error ? e.message : String(e)}`,
    };
  }
}

export async function classifyProject(
  repoName: string,
  files: RepoFile[],
  modelId: string,
  onProgress?: ProgressFn,
  survey?: DocSurvey | null
): Promise<ProjectProfile> {
  await onProgress?.(`判断项目类型（共 ${files.length} 个源码文件）…`);
  const tree = buildRepoTreeSummary(files, 250);
  const keyFiles = orderByPrefer(
    files,
    /(package\.json|pyproject|go\.mod|Cargo\.toml|pom\.xml|README|Dockerfile|compose)/i
  ).slice(0, 12);
  const catalog = formatBatchCatalog(keyFiles, 200);
  const sample = formatSnippets(keyFiles, 1500);
  const text = await runExploreAgent({
    modelId,
    system:
      '你是资深软件架构师。根据证据判断项目类型，禁止臆造未出现的技术。可参考文档初探结论，但以源码/配置为准。',
    user: `仓库：${repoName}

${surveyContextBlock(survey)}

目录摘要：
${tree}

【关键配置/入口清单】（请用 read_file 核实技术栈与是否含 HTTP API）
${catalog}

输出 JSON：
{
  "projectType": "一句话专业描述，如「Node/Express REST API + Vue3 SPA」",
  "category": "web_api|fullstack|library|cli|mobile|desktop|monorepo|docs|other",
  "hasHttpApi": true/false,
  "stack": ["主要技术栈…"],
  "summary": "2～4 句项目定位说明"
}`,
    files,
    maxTurns: 6,
    fallbackUser: `仓库：${repoName}
${surveyContextBlock(survey)}
目录摘要：
${tree}
关键文件：
${sample}
输出同上 JSON。`,
  });

  try {
    const parsed = extractJsonObject(text) as ProjectProfile;
    return {
      projectType: parsed.projectType || `${repoName} 软件项目`,
      category: parsed.category || 'other',
      hasHttpApi: Boolean(parsed.hasHttpApi) || heuristicHasApi(files),
      stack: Array.isArray(parsed.stack) ? parsed.stack.slice(0, 12).map(String) : [],
      summary: parsed.summary || survey?.preliminarySummary || '',
    };
  } catch {
    return {
      projectType: `${repoName} 软件项目`,
      category: 'other',
      hasHttpApi: heuristicHasApi(files),
      stack: [],
      summary:
        survey?.preliminarySummary ||
        '未能从模型解析项目类型，已按源码启发式判断是否含 HTTP API。',
    };
  }
}

function mergeFeatures(
  base: FeatureExploration['features'],
  more: FeatureExploration['features']
) {
  const map = new Map<string, FeatureExploration['features'][0]>();
  for (const f of [...base, ...more]) {
    const key = f.name.trim().toLowerCase();
    if (!key) continue;
    const prev = map.get(key);
    if (!prev) {
      map.set(key, f);
      continue;
    }
    map.set(key, {
      name: prev.name,
      description: f.description.length > prev.description.length ? f.description : prev.description,
      howItWorks:
        (f.howItWorks?.length || 0) > (prev.howItWorks?.length || 0)
          ? f.howItWorks
          : prev.howItWorks,
      evidencePaths: [...new Set([...prev.evidencePaths, ...f.evidencePaths])].slice(0, 12),
    });
  }
  return [...map.values()];
}

export async function exploreFeatures(
  repoName: string,
  files: RepoFile[],
  profile: ProjectProfile,
  modelId: string,
  onProgress?: ProgressFn,
  survey?: DocSurvey | null
): Promise<FeatureExploration> {
  const ordered = orderByPrefer(
    files,
    /(README|src\/|apps\/|pages\/|views\/|routes?\/|services?\/)/i
  );
  const batches = chunkFiles(ordered, EXPLORE_BATCH);
  let features: FeatureExploration['features'] = [];
  const notes: string[] = [];

  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i];
    await onProgress?.(
      `功能探索批次 ${i + 1}/${batches.length}（tool agent，本批 ${batch.length} 文件，累计功能 ${features.length}）`
    );
    const catalog = formatBatchCatalog(batch);
    const sample = formatSnippets(batch, 1800);
    try {
      const text = await runExploreAgent({
        modelId,
        system:
          '你是产品与工程双重视角的分析 Agent。功能必须可被源码路径佐证；禁止臆造。每个功能除「是什么」外，尽量写清「怎么实现的」（入口/流程/关键结构）。对本批清单中的重要文件应用 read_file 打开关键行。',
        user: `仓库：${repoName}
项目类型：${profile.projectType}
这是第 ${i + 1}/${batches.length} 批（请用工具核实并补充文档初探中的功能暗示）。
${surveyContextBlock(survey)}
已识别功能名（勿重复，可补充细节与实现机制）：${features.map((f) => f.name).join('、') || '（无）'}

【本批文件清单】
${catalog}

输出：
{
  "features": [
    {
      "name": "功能名",
      "description": "用户可感知的能力与边界",
      "howItWorks": "实现要点：入口文件/函数、主流程、关键数据结构或配置（证据不足写「源码未体现」）",
      "evidencePaths": ["你实际 read_file/grep 过的 path"]
    }
  ],
  "notes": "本批备注"
}`,
        files,
        maxTurns: 8,
        fallbackUser: `仓库：${repoName}
项目类型：${profile.projectType}
批次 ${i + 1}/${batches.length}
${surveyContextBlock(survey)}
已识别：${features.map((f) => f.name).join('、') || '（无）'}
源码：
${sample}
输出同上 features JSON。`,
      });
      const parsed = extractJsonObject(text) as {
        features?: FeatureExploration['features'];
        notes?: string;
      };
      if (Array.isArray(parsed.features)) {
        features = mergeFeatures(
          features,
          parsed.features.slice(0, 30).map((f) => ({
            name: String(f.name || '未命名功能'),
            description: String(f.description || ''),
            howItWorks: f.howItWorks ? String(f.howItWorks) : undefined,
            evidencePaths: Array.isArray(f.evidencePaths)
              ? f.evidencePaths.map(String).slice(0, 8)
              : [],
          }))
        );
      }
      if (parsed.notes) notes.push(String(parsed.notes));
    } catch (e) {
      notes.push(`批次 ${i + 1} 解析失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  return {
    complete: true,
    features,
    notes: `tool-agent 全量分批功能探索（${files.length} 文件 / ${batches.length} 批）。${notes.filter(Boolean).join('；')}`.slice(
      0,
      800
    ),
  };
}

function mergeModules(
  base: ArchitectureExploration['keyModules'],
  more: ArchitectureExploration['keyModules']
) {
  const map = new Map<string, ArchitectureExploration['keyModules'][0]>();
  for (const m of [...base, ...more]) {
    const key = m.name.trim().toLowerCase();
    if (!key) continue;
    const prev = map.get(key);
    if (!prev) {
      map.set(key, m);
      continue;
    }
    map.set(key, {
      name: prev.name,
      responsibility:
        m.responsibility.length > prev.responsibility.length
          ? m.responsibility
          : prev.responsibility,
      path: m.path || prev.path,
      isCore: Boolean(prev.isCore || m.isCore),
    });
  }
  return [...map.values()];
}

export async function exploreArchitecture(
  repoName: string,
  files: RepoFile[],
  profile: ProjectProfile,
  modelId: string,
  onProgress?: ProgressFn,
  survey?: DocSurvey | null
): Promise<ArchitectureExploration> {
  const ordered = orderByPrefer(
    files,
    /(src\/|apps\/|packages\/|server|client|middleware|db|config|main\.|index\.)/i
  );
  const batches = chunkFiles(ordered, EXPLORE_BATCH);
  let overview = '';
  let layers: string[] = [];
  let keyModules: ArchitectureExploration['keyModules'] = [];
  let dataFlow = '';
  const notes: string[] = [];

  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i];
    await onProgress?.(
      `架构探索批次 ${i + 1}/${batches.length}（tool agent，本批 ${batch.length} 文件，累计模块 ${keyModules.length}）`
    );
    const catalog = formatBatchCatalog(batch);
    const sample = formatSnippets(batch, 1800);
    try {
      const text = await runExploreAgent({
        modelId,
        system:
          '你是系统架构师。描述分层与模块；禁止幻觉组件名。可在已有结论上补充。务必标出内核/核心引擎类模块（isCore=true）。对本批重要入口/中间件/配置用 read_file 核实。',
        user: `仓库：${repoName}
类型：${profile.projectType}
技术栈：${profile.stack.join(', ') || '未知'}
批次 ${i + 1}/${batches.length}。
${surveyContextBlock(survey)}

已有总览：${overview || '（空）'}
已有分层：${layers.join(' → ') || '（空）'}
已有模块：${keyModules.map((m) => m.name).join('、') || '（空）'}

【本批文件清单】
${catalog}

输出：
{
  "overview": "架构总览（可 refinement）",
  "layers": ["…"],
  "keyModules": [{ "name": "", "responsibility": "", "path": "入口或目录", "isCore": false }],
  "dataFlow": "请求/数据如何流转",
  "notes": "本批备注；指出疑似内核模块"
}`,
        files,
        maxTurns: 8,
        fallbackUser: `仓库：${repoName}
类型：${profile.projectType}
批次 ${i + 1}/${batches.length}
${surveyContextBlock(survey)}
已有总览：${overview || '（空）'}
已有分层：${layers.join(' → ') || '（空）'}
已有模块：${keyModules.map((m) => m.name).join('、') || '（空）'}
源码：
${sample}
输出同上架构 JSON。`,
      });
      const parsed = extractJsonObject(text) as Partial<ArchitectureExploration> & {
        notes?: string;
      };
      if (parsed.overview && String(parsed.overview).length > overview.length) {
        overview = String(parsed.overview);
      } else if (parsed.overview && !overview) {
        overview = String(parsed.overview);
      }
      if (Array.isArray(parsed.layers) && parsed.layers.length) {
        layers = [...new Set([...layers, ...parsed.layers.map(String)])].slice(0, 16);
      }
      if (Array.isArray(parsed.keyModules)) {
        keyModules = mergeModules(
          keyModules,
          parsed.keyModules.slice(0, 24).map((m) => ({
            name: String(m.name || ''),
            responsibility: String(m.responsibility || ''),
            path: m.path ? String(m.path) : undefined,
            isCore: Boolean(m.isCore),
          }))
        );
      }
      if (parsed.dataFlow && String(parsed.dataFlow).length > dataFlow.length) {
        dataFlow = String(parsed.dataFlow);
      }
      if (parsed.notes) notes.push(String(parsed.notes));
    } catch (e) {
      notes.push(`批次 ${i + 1} 解析失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  return {
    complete: true,
    overview,
    layers,
    keyModules,
    dataFlow,
    notes: `tool-agent 全量分批架构探索（${files.length} 文件 / ${batches.length} 批）。${notes.filter(Boolean).join('；')}`.slice(
      0,
      800
    ),
  };
}

function isWeakApiField(s?: string): boolean {
  if (!s) return true;
  const t = s.trim();
  if (!t) return true;
  return /源码未体现|^无$|^none$|^n\/a$/i.test(t);
}

function evidenceScore(path: string): number {
  const s = path.toLowerCase();
  let score = 0;
  if (/controller|handler|route|router|\.vue|\.tsx?$/.test(s)) score += 4;
  if (/\/api\/|endpoints?|openapi|swagger/.test(s)) score += 2;
  if (/interfaces\.go|service\/interfaces|\/interfaces\./.test(s)) score -= 3;
  if (/:\d+|line\s*\d+|\(\w+\)/.test(s)) score += 1;
  return score;
}

function pickField(a?: string, b?: string): string | undefined {
  if (!isWeakApiField(a)) return a;
  if (!isWeakApiField(b)) return b;
  return a || b;
}

function preferEvidence(a?: string, b?: string): string {
  const left = (a || '').trim();
  const right = (b || '').trim();
  if (!left) return right;
  if (!right) return left;
  return evidenceScore(left) >= evidenceScore(right) ? left : right;
}

function normalizeEndpoint(e: Partial<ApiEndpointDoc> & { method?: string; path?: string }): ApiEndpointDoc {
  return {
    method: String(e.method || 'GET').toUpperCase(),
    path: String(e.path || ''),
    summary: String(e.summary || ''),
    auth: e.auth ? String(e.auth) : undefined,
    request: {
      pathParams: e.request?.pathParams ? String(e.request.pathParams) : undefined,
      query: e.request?.query ? String(e.request.query) : undefined,
      headers: e.request?.headers ? String(e.request.headers) : undefined,
      body: e.request?.body ? String(e.request.body) : undefined,
    },
    response: {
      success: e.response?.success ? String(e.response.success) : undefined,
      errors: e.response?.errors ? String(e.response.errors) : undefined,
    },
    evidencePath: String(e.evidencePath || ''),
  };
}

function mergeEndpoints(base: ApiEndpointDoc[], more: ApiEndpointDoc[]) {
  const map = new Map<string, ApiEndpointDoc>();
  for (const e of [...base, ...more]) {
    const key = `${e.method.toUpperCase()} ${e.path}`;
    if (!e.path) continue;
    const prev = map.get(key);
    if (!prev) {
      map.set(key, e);
      continue;
    }
    map.set(key, {
      ...prev,
      summary: e.summary.length > prev.summary.length ? e.summary : prev.summary,
      auth: pickField(e.auth, prev.auth),
      request: {
        pathParams: pickField(e.request.pathParams, prev.request.pathParams),
        query: pickField(e.request.query, prev.request.query),
        headers: pickField(e.request.headers, prev.request.headers),
        body: pickField(e.request.body, prev.request.body),
      },
      response: {
        success: pickField(e.response.success, prev.response.success),
        errors: pickField(e.response.errors, prev.response.errors),
      },
      evidencePath: preferEvidence(e.evidencePath, prev.evidencePath),
    });
  }
  return [...map.values()];
}

/** 启发式从路由文件种子 method/path，避免完全依赖截断片段 */
function seedHttpRoutes(files: RepoFile[]): ApiEndpointDoc[] {
  const routeLike = files.filter((f) =>
    /(routes?|router|controllers?|handler|api\/|openapi|swagger|\.proto)/i.test(f.path)
  );
  const targets = routeLike.length ? routeLike : files;
  const found: ApiEndpointDoc[] = [];
  const re =
    /\.(?:get|post|put|patch|delete|options|head|GET|POST|PUT|PATCH|DELETE)\(\s*["'`]([^"'`]+)["'`]/g;
  const nestRe =
    /@(?:Get|Post|Put|Patch|Delete|Options|Head)\(\s*["'`]([^"'`]+)["'`]/gi;
  const expressRe =
    /\b(?:app|router|r)\.(?:get|post|put|patch|delete|options|head)\(\s*["'`]([^"'`]+)["'`]/gi;

  for (const f of targets) {
    const lines = f.content.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const tryPush = (method: string, path: string) => {
        if (!path.startsWith('/') && !path.includes(':')) return;
        found.push(
          normalizeEndpoint({
            method,
            path,
            summary: '',
            evidencePath: `${f.path}:${i + 1}`,
          })
        );
      };
      for (const m of line.matchAll(re)) {
        const full = m[0];
        const method = (full.match(/\.([A-Za-z]+)\(/) || [])[1] || 'GET';
        tryPush(method.toUpperCase(), m[1]);
      }
      for (const m of line.matchAll(nestRe)) {
        const method = (m[0].match(/@([A-Za-z]+)/) || [])[1] || 'GET';
        tryPush(method.toUpperCase(), m[1]);
      }
      for (const m of line.matchAll(expressRe)) {
        const method = (m[0].match(/\.([a-z]+)\(/i) || [])[1] || 'GET';
        tryPush(method.toUpperCase(), m[1]);
      }
    }
  }
  return mergeEndpoints([], found);
}

function needsEnrich(e: ApiEndpointDoc): boolean {
  return (
    isWeakApiField(e.auth) ||
    isWeakApiField(e.request.body) ||
    isWeakApiField(e.request.query) ||
    isWeakApiField(e.response.success) ||
    isWeakApiField(e.evidencePath) ||
    evidenceScore(e.evidencePath) < 2
  );
}

const API_JSON_SHAPE = `{
  "basePath": "/api 或 null",
  "endpoints": [
    {
      "method": "GET|POST|PUT|PATCH|DELETE",
      "path": "/api/...",
      "summary": "一句话说明",
      "auth": "无鉴权 / JWT / Session / …（须依据路由组或中间件）",
      "request": {
        "pathParams": "无 或 字段说明",
        "query": "无 或 字段: 类型/说明",
        "headers": "无 或 必要头",
        "body": "优先写 JSON 示例字符串，如 {\"email\":\"string\",\"password\":\"string\"}；否则字段说明"
      },
      "response": {
        "success": "优先写 JSON 示例，如 {\"code\":200,\"data\":{\"token\":\"...\"},\"msg\":\"登录成功\"}",
        "errors": "错误码/文案"
      },
      "evidencePath": "handler 文件路径:行号 或 符号"
    }
  ],
  "notes": "备注"
}`;

async function discoverApisWithTools(
  repoName: string,
  files: RepoFile[],
  profile: ProjectProfile,
  modelId: string
): Promise<{ basePath?: string; endpoints: ApiEndpointDoc[]; notes: string }> {
  const tree = buildRepoTreeSummary(files, 60);
  const seed = seedHttpRoutes(files).slice(0, API_MAX_ENDPOINTS);
  const seedHint = seed
    .slice(0, 40)
    .map((e) => `${e.method} ${e.path} @ ${e.evidencePath}`)
    .join('\n');

  const text = await runToolAgent({
    modelId,
    system:
      '你是 API 路由发现 Agent。必须用 grep / read_file / list_dir 核实路由注册。最终只输出一个 JSON 对象。禁止编造不存在的 path。',
    user: `仓库：${repoName}
项目：${profile.projectType}

【文件树摘要】
${tree}

【启发式已扫到的路由种子】（可能不全，请用工具补全/纠正）
${seedHint || '（无）'}

任务：
1. grep 路由注册（如 .GET( .POST( @Get @Post app.get noauth. auth.）
2. read_file 打开路由文件关键行，确认 method、path、handler 符号、鉴权分组（如 noauth/auth）
3. 列出尽量完整的接口清单；本阶段入参出参可简略，但 auth 与 evidencePath 尽量准确
4. 最终输出：
${API_JSON_SHAPE}`,
    ctx: { files },
    maxTurns: 10,
    temperature: 0.1,
  });

  const parsed = extractJsonObject(text) as {
    basePath?: string;
    endpoints?: ApiEndpointDoc[];
    notes?: string;
  };
  const fromAgent = Array.isArray(parsed.endpoints)
    ? parsed.endpoints.slice(0, API_MAX_ENDPOINTS).map(normalizeEndpoint)
    : [];
  return {
    basePath: parsed.basePath ? String(parsed.basePath) : undefined,
    endpoints: mergeEndpoints(seed, fromAgent).filter((e) => e.path).slice(0, API_MAX_ENDPOINTS),
    notes: String(parsed.notes || 'tool-agent 路由发现完成'),
  };
}

async function enrichApisWithTools(
  repoName: string,
  files: RepoFile[],
  profile: ProjectProfile,
  modelId: string,
  targets: ApiEndpointDoc[],
  batchIndex: number,
  batchTotal: number
): Promise<{ endpoints: ApiEndpointDoc[]; notes: string }> {
  const list = targets
    .map(
      (e, i) =>
        `${i + 1}. ${e.method} ${e.path}\n   已知证据：${e.evidencePath || '无'}\n   已知鉴权：${e.auth || '未知'}\n   已知摘要：${e.summary || '无'}`
    )
    .join('\n');

  const text = await runToolAgent({
    modelId,
    system: `你是 API 文档工程师（tool agent）。对每个接口必须：
1) grep path 或 handler 符号；
2) read_file 打开 **HTTP handler/controller** 定义附近行（用 start/end，不要只读文件头）；
3) 若 Bind/ShouldBind/DTO/struct 在附近或其它文件，继续 read_file 读结构体与 json tag；
4) 根据路由组/中间件写鉴权。
禁止只根据 service/interfaces 就填写入参出参。证据不足字段写「源码未体现」。最终只输出一个 JSON。`,
    user: `仓库：${repoName}
项目：${profile.projectType}
深挖批次 ${batchIndex}/${batchTotal}（本批 ${targets.length} 个接口）

【待补全接口】
${list}

对上面每一个接口追读源码后，输出完整：
${API_JSON_SHAPE}

要求：endpoints 必须覆盖本批全部 path；evidencePath 优先写 controller/handler 路径:行号。`,
    ctx: { files },
    maxTurns: 12,
    temperature: 0.1,
  });

  const parsed = extractJsonObject(text) as {
    endpoints?: ApiEndpointDoc[];
    notes?: string;
  };
  const enriched = Array.isArray(parsed.endpoints)
    ? parsed.endpoints.map(normalizeEndpoint)
    : [];
  return {
    endpoints: mergeEndpoints(targets, enriched),
    notes: String(parsed.notes || ''),
  };
}

/** 旧路径兜底：截断片段分批（无 tool 时） */
async function exploreApisBySnippets(
  repoName: string,
  files: RepoFile[],
  profile: ProjectProfile,
  modelId: string,
  onProgress?: ProgressFn
): Promise<{ basePath?: string; endpoints: ApiEndpointDoc[]; notes: string[] }> {
  const ordered = orderByPrefer(
    files,
    /(routes?|controllers?|api|openapi|swagger|handler|endpoint|\.proto)/i
  );
  const batches = chunkFiles(ordered, Math.max(12, Math.floor(EXPLORE_BATCH * 0.75)));
  let endpoints: ApiEndpointDoc[] = seedHttpRoutes(files);
  let basePath: string | undefined;
  const notes: string[] = [];

  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i];
    await onProgress?.(
      `API 片段兜底批次 ${i + 1}/${batches.length}（本批 ${batch.length} 文件）`
    );
    const sample = formatSnippets(batch, 2500);
    try {
      const text = await completeChat(
        [
          {
            role: 'system',
            content:
              '你是 API 文档工程师。只输出 JSON。必须根据源码写出 method、path、入参、出参；不确定写「源码未体现」。禁止编造不存在的接口。',
          },
          {
            role: 'user',
            content: `仓库：${repoName}
项目：${profile.projectType}
批次 ${i + 1}/${batches.length}。已发现接口：${endpoints
              .slice(0, 40)
              .map((e) => `${e.method} ${e.path}`)
              .join(', ') || '（无）'}

源码：
${sample}

输出：
${API_JSON_SHAPE}`,
          },
        ],
        modelId
      );
      const parsed = extractJsonObject(text) as {
        basePath?: string;
        endpoints?: ApiEndpointDoc[];
        notes?: string;
      };
      if (parsed.basePath && !basePath) basePath = String(parsed.basePath);
      if (Array.isArray(parsed.endpoints)) {
        endpoints = mergeEndpoints(
          endpoints,
          parsed.endpoints.slice(0, 50).map(normalizeEndpoint)
        );
      }
      if (parsed.notes) notes.push(String(parsed.notes));
    } catch (e) {
      notes.push(`片段批次 ${i + 1} 失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { basePath, endpoints, notes };
}

export async function exploreApis(
  repoName: string,
  files: RepoFile[],
  profile: ProjectProfile,
  modelId: string,
  onProgress?: ProgressFn
): Promise<ApiExploration> {
  if (!profile.hasHttpApi) {
    return {
      complete: true,
      skipped: true,
      endpoints: [],
      notes: '未检测到 HTTP API，已跳过接口文档分析',
    };
  }

  const notes: string[] = [];
  let basePath: string | undefined;
  let endpoints: ApiEndpointDoc[] = [];

  // —— 阶段 1：tool agent 发现路由 ——
  await onProgress?.('API：tool agent 扫描路由注册…');
  try {
    const discovered = await discoverApisWithTools(repoName, files, profile, modelId);
    endpoints = discovered.endpoints;
    basePath = discovered.basePath;
    notes.push(discovered.notes);
  } catch (e) {
    notes.push(`路由发现失败，回退片段扫描：${e instanceof Error ? e.message : String(e)}`);
    const fallback = await exploreApisBySnippets(repoName, files, profile, modelId, onProgress);
    endpoints = fallback.endpoints;
    basePath = fallback.basePath;
    notes.push(...fallback.notes);
  }

  if (!endpoints.length) {
    const fallback = await exploreApisBySnippets(repoName, files, profile, modelId, onProgress);
    endpoints = fallback.endpoints;
    if (!basePath) basePath = fallback.basePath;
    notes.push(...fallback.notes);
  }

  // —— 阶段 2：对每个接口 tool agent 追读 handler ——
  const toEnrich = endpoints.filter(needsEnrich).slice(0, API_MAX_ENDPOINTS);
  const enrichBatches: ApiEndpointDoc[][] = [];
  for (let i = 0; i < toEnrich.length; i += API_ENRICH_BATCH) {
    enrichBatches.push(toEnrich.slice(i, i + API_ENRICH_BATCH));
  }

  for (let i = 0; i < enrichBatches.length; i++) {
    const batch = enrichBatches[i];
    await onProgress?.(
      `API：追读 handler ${i + 1}/${enrichBatches.length}（本批 ${batch.length}，累计 ${endpoints.length}）`
    );
    try {
      const enriched = await enrichApisWithTools(
        repoName,
        files,
        profile,
        modelId,
        batch,
        i + 1,
        enrichBatches.length
      );
      endpoints = mergeEndpoints(endpoints, enriched.endpoints);
      if (enriched.notes) notes.push(enriched.notes);
    } catch (e) {
      notes.push(
        `深挖批次 ${i + 1} 失败：${e instanceof Error ? e.message : String(e)}`
      );
    }
  }

  const truncated =
    seedHttpRoutes(files).length > API_MAX_ENDPOINTS
      ? `；接口数封顶 ${API_MAX_ENDPOINTS}`
      : '';

  return {
    complete: true,
    skipped: false,
    basePath,
    endpoints: endpoints.filter((e) => e.path),
    notes: `tool-agent 路由发现 + handler 追读；识别 ${endpoints.length} 个接口，深挖 ${toEnrich.length} 个${truncated}。${notes.filter(Boolean).join('；')}`.slice(
      0,
      800
    ),
  };
}

/** 针对架构中的内核/关键模块：深挖「怎么实现的」 */
export async function exploreImplementations(
  repoName: string,
  files: RepoFile[],
  profile: ProjectProfile,
  architecture: ArchitectureExploration,
  modelId: string,
  onProgress?: ProgressFn
): Promise<ImplementationExploration> {
  const ranked = [...architecture.keyModules]
    .filter((m) => m.name)
    .sort((a, b) => Number(Boolean(b.isCore)) - Number(Boolean(a.isCore)));

  // 内核优先，最多深潜 16 个模块（时间换深度）
  const targets = ranked.slice(0, 16);
  if (!targets.length) {
    // 无模块列表时：对入口/core 路径做一轮总览式实现探索
    const coreFiles = orderByPrefer(
      files,
      /(core|kernel|runtime|engine|main\.|index\.|app\.)/i
    ).slice(0, EXPLORE_BATCH);
    if (!coreFiles.length) {
      return {
        complete: true,
        modules: [],
        notes: '架构阶段未识别到可深潜模块',
      };
    }
    targets.push({
      name: '核心入口与运行路径',
      responsibility: '仓库入口与疑似核心逻辑',
      path: coreFiles[0]?.path,
      isCore: true,
    });
  }

  const modules: ModuleImplementation[] = [];
  const notes: string[] = [];

  for (let i = 0; i < targets.length; i++) {
    const mod = targets[i];
    await onProgress?.(
      `实现深潜 ${i + 1}/${targets.length}：${mod.name}${mod.isCore ? '（内核/核心）' : ''}`
    );

    const pathHint = (mod.path || mod.name).replace(/\\/g, '/');
    const related = files
      .filter((f) => {
        const p = f.path.toLowerCase();
        const hint = pathHint.toLowerCase();
        if (hint && (p.includes(hint) || p.startsWith(hint.replace(/\/[^/]+$/, '/')))) return true;
        const tokens = mod.name.toLowerCase().split(/[\s_/-]+/).filter((t) => t.length > 2);
        return tokens.some((t) => p.includes(t));
      })
      .slice(0, 18);

    const evidence =
      related.length > 0
        ? related
        : orderByPrefer(files, /(core|kernel|runtime|engine|src\/)/i).slice(0, 12);

    const catalog = formatBatchCatalog(evidence, 240);
    const sample = formatSnippets(evidence, 2800);
    try {
      const text = await runExploreAgent({
        modelId,
        system:
          '你是资深实现分析 Agent。必须根据源码说明「这个模块/内核是怎么实现的」：入口、关键符号、状态/算法、调用关系。禁止编造不存在的类/函数；不确定写「源码未体现」。务必 grep/read_file 打开相关文件中段，不要只读文件头。',
        user: `仓库：${repoName}
项目类型：${profile.projectType}
技术栈：${profile.stack.join(', ') || '未知'}

待深潜模块：
- 名称：${mod.name}
- 是否内核/核心：${mod.isCore ? '是' : '否'}
- 职责（架构阶段）：${mod.responsibility}
- 路径提示：${mod.path || '无'}

【候选相关文件】
${catalog}

请用工具追读后回答「它是怎么做的」，输出：
{
  "name": "${mod.name}",
  "isCore": ${mod.isCore ? 'true' : 'false'},
  "role": "一句话角色",
  "entryPoints": ["入口文件或函数"],
  "mechanism": "实现机制（初始化、主流程、关键状态/算法、错误处理；分点写清）",
  "keySymbols": ["关键类/函数/类型名（必须出现在证据中）"],
  "callFlow": "典型调用/数据流（A→B→C）",
  "evidencePaths": ["你实际读过的 path"]
}`,
        files,
        maxTurns: 10,
        fallbackUser: `仓库：${repoName}
模块：${mod.name}（内核=${mod.isCore}）职责：${mod.responsibility} 路径：${mod.path || '无'}
相关源码：
${sample}
输出同上实现 JSON。`,
      });
      const parsed = extractJsonObject(text) as Partial<ModuleImplementation>;
      modules.push({
        name: String(parsed.name || mod.name),
        isCore: Boolean(parsed.isCore ?? mod.isCore),
        role: String(parsed.role || mod.responsibility || ''),
        entryPoints: Array.isArray(parsed.entryPoints)
          ? parsed.entryPoints.map(String).slice(0, 12)
          : [],
        mechanism: String(parsed.mechanism || '源码未体现足够实现细节'),
        keySymbols: Array.isArray(parsed.keySymbols)
          ? parsed.keySymbols.map(String).slice(0, 20)
          : [],
        callFlow: String(parsed.callFlow || ''),
        evidencePaths: Array.isArray(parsed.evidencePaths)
          ? parsed.evidencePaths.map(String).slice(0, 12)
          : evidence.map((f) => f.path).slice(0, 8),
      });
    } catch (e) {
      notes.push(`${mod.name} 深潜失败：${e instanceof Error ? e.message : String(e)}`);
      modules.push({
        name: mod.name,
        isCore: Boolean(mod.isCore),
        role: mod.responsibility,
        entryPoints: mod.path ? [mod.path] : [],
        mechanism: '本模块实现深潜解析失败',
        keySymbols: [],
        callFlow: '',
        evidencePaths: mod.path ? [mod.path] : [],
      });
    }
  }

  return {
    complete: true,
    modules,
    notes: `tool-agent 实现深潜 ${modules.length} 个模块（内核优先）。${notes.filter(Boolean).join('；')}`.slice(
      0,
      800
    ),
  };
}

export function explorationToMemory(exp: RepoExploration): string {
  const feat = exp.features.features
    .map(
      (f) =>
        `- ${f.name}: ${f.description}${f.howItWorks ? `｜实现：${f.howItWorks}` : ''}`
    )
    .join('\n');
  const mods = exp.architecture.keyModules
    .map(
      (m) =>
        `- ${m.name}${m.isCore ? '【内核】' : ''}: ${m.responsibility}${m.path ? ` (${m.path})` : ''}`
    )
    .join('\n');
  const impls = (exp.implementations?.modules || [])
    .map(
      (m) =>
        `- ${m.name}${m.isCore ? '【内核】' : ''}: ${m.mechanism.slice(0, 400)}｜流程：${m.callFlow}｜符号：${m.keySymbols.join(', ')}`
    )
    .join('\n');
  const apis = exp.api.skipped
    ? '（无 HTTP API）'
    : exp.api.endpoints
        .slice(0, 80)
        .map((e) => `- ${e.method} ${e.path}: ${e.summary}`)
        .join('\n');
  return `【文档初探${exp.survey?.complete ? '完毕' : '未做'}】来源=${exp.survey?.source ?? '-'}；README=${exp.survey?.hasReadme ? '有' : '无'}
摘要：${exp.survey?.preliminarySummary || '（空）'}
暗示功能：${exp.survey?.hintedFeatures?.join('、') || '无'}
暗示架构：${exp.survey?.hintedArchitecture || '无'}
待深挖：${exp.survey?.openQuestions?.join('；') || '无'}

【项目类型】${exp.profile.projectType}
【技术栈】${exp.profile.stack.join(', ') || '未知'}
【功能探索${exp.features.complete ? '完毕' : '未完毕'}】共 ${exp.features.features.length} 项
${feat || '（空）'}
备注：${exp.features.notes}

【架构探索${exp.architecture.complete ? '完毕' : '未完毕'}】
总览：${exp.architecture.overview}
分层：${exp.architecture.layers.join(' → ')}
模块：
${mods || '（空）'}
数据流：${exp.architecture.dataFlow}
备注：${exp.architecture.notes}

【实现深潜${exp.implementations?.complete ? '完毕' : '未完毕'}】共 ${exp.implementations?.modules?.length || 0} 个模块
${impls || '（空）'}
备注：${exp.implementations?.notes || ''}

【API 探索${exp.api.skipped ? '跳过' : exp.api.complete ? '完毕' : '未完毕'}】共 ${exp.api.endpoints.length} 个
${apis}
备注：${exp.api.notes}`;
}

export function renderFeaturesMarkdown(exp: FeatureExploration, profile: ProjectProfile): string {
  const features = exp.features.filter((f) => f.name.trim());
  const toc = features
    .map((f, i) => {
      const anchor = slugifyHeading(`${i + 1}. ${f.name}`);
      return `| ${i + 1} | [${f.name}](#${anchor}) | ${oneLine(f.description, 48)} |`;
    })
    .join('\n');

  const sections = features
    .map((f, i) => {
      const evid = (f.evidencePaths || []).filter(Boolean);
      return `## ${i + 1}. ${f.name}

### 能力说明

${f.description.trim() || '_源码未体现_'}

### 如何实现

${(f.howItWorks || '').trim() || '_本功能实现机制在源码探索中未完整体现_'}

### 证据

${evid.length ? evid.map((p) => `- \`${p}\``).join('\n') : '- _源码未明确列出_'}

---
`;
    })
    .join('\n');

  const notes = compactExploreNotes(exp.notes);

  return `# 项目功能

> 项目类型：${profile.projectType}  
> 功能探索：${exp.complete ? '已完成' : '未完成'} · 共 **${features.length}** 项

## 产品定位

${profile.summary?.trim() || '_源码/文档未完整体现产品定位_'}

## 功能目录

| # | 功能 | 摘要 |
|---|------|------|
${toc || '| - | _暂无_ | - |'}

---

${sections || '_源码证据不足以列出稳定功能清单_'}

## 探索备注

${notes || '_无_'}
`;
}

export function renderArchitectureMarkdown(
  exp: ArchitectureExploration,
  profile: ProjectProfile,
  implementations?: ImplementationExploration
): string {
  const mods = exp.keyModules
    .map(
      (m) =>
        `| ${m.name}${m.isCore ? ' ⭐内核' : ''} | ${m.responsibility} | ${m.path ? `\`${m.path}\`` : '-'} |`
    )
    .join('\n');

  const implSection =
    implementations?.modules?.length
      ? `## 内核与关键模块如何实现

${implementations.modules
  .map(
    (m) => `### ${m.name}${m.isCore ? '（内核/核心）' : ''}

${m.role}

#### 实现机制

${m.mechanism}

#### 入口

${m.entryPoints.map((p) => `- \`${p}\``).join('\n') || '_源码未体现_'}

#### 关键符号

${m.keySymbols.map((s) => `\`${s}\``).join('、') || '_源码未体现_'}

#### 调用/数据流

${m.callFlow || '_源码未体现_'}

**证据**：${m.evidencePaths.map((p) => `\`${p}\``).join('、') || '_无_'}
`
  )
  .join('\n')}

> ${implementations.notes || ''}
`
      : '';

  return `> 项目类型：${profile.projectType}  
> 技术栈：${profile.stack.join('、') || '源码未完整体现'}  
> 架构探索状态：${exp.complete ? '已完成全量分批探索' : '尚未完全探索完毕'}  
> ${exp.notes || ''}

## 总览

${exp.overview || '_源码未体现足够架构信息_'}

## 分层

${exp.layers.map((l) => `- ${l}`).join('\n') || '_未识别分层_'}

## 关键模块

| 模块 | 职责 | 路径 |
|------|------|------|
${mods || '| - | - | - |'}

## 数据流

${exp.dataFlow || '_源码未体现_'}

${implSection}
`;
}

function oneLine(s: string, max = 60): string {
  const t = (s || '').replace(/\s+/g, ' ').trim();
  if (!t) return '-';
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function slugifyHeading(title: string): string {
  return title
    .trim()
    .toLowerCase()
    .replace(/[^\w\u4e00-\u9fff\-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function compactExploreNotes(notes?: string): string {
  const raw = (notes || '').trim();
  if (!raw) return '';
  const parts = raw
    .split(/[；;]\s*/)
    .map((p) => p.trim())
    .filter((p) => p.length > 8)
    .slice(0, 8);
  if (!parts.length) return oneLine(raw, 240);
  return parts.map((p) => `- ${oneLine(p, 160)}`).join('\n');
}

/** 按 path 粗分章节，贴近人工 API 文档目录 */
export function groupApiEndpoints(endpoints: ApiEndpointDoc[]): { group: string; items: ApiEndpointDoc[] }[] {
  const order: string[] = [];
  const map = new Map<string, ApiEndpointDoc[]>();
  const push = (group: string, e: ApiEndpointDoc) => {
    if (!map.has(group)) {
      map.set(group, []);
      order.push(group);
    }
    map.get(group)!.push(e);
  };

  for (const e of endpoints) {
    const p = e.path || '';
    if (/^\/?(health|ready|livez|readyz)(\/|$)/i.test(p) || /\/(health|ready)$/i.test(p)) {
      push('健康检查', e);
    } else if (/\/oauth\b|oauth2/i.test(p)) push('OAuth2', e);
    else if (/\/(tokens?|pat|api-?tokens?)(\/|$)/i.test(p)) push('PAT / API Token', e);
    else if (
      /\/(login|register|refresh|password|vali|email|avatar|info|deleteMe|cdkey)(\/|$)/i.test(p)
    ) {
      push('用户认证', e);
    } else if (/comment|pcomment|ccomment/i.test(p)) push('评论', e);
    else if (/\/(notice|notif)/i.test(p)) push('通知', e);
    else if (/\/chat\b|websocket|\/ws(?:\/|$|\?)|\/messages?\b/i.test(p)) push('聊天', e);
    else if (/\/(upload|photos?|files?|cos)\b/i.test(p)) push('文件上传', e);
    else if (/\/(shop|product|goods?|mall|order)\b/i.test(p)) push('商城', e);
    else if (/\/resume\b/i.test(p)) push('简历', e);
    else if (/\/(rating|score)\b|打分/i.test(p)) push('打分专区', e);
    else if (/\/(lottery|wish)\b|抽奖/i.test(p)) push('抽奖', e);
    else if (/\/(vote|rank)\b|排行/i.test(p)) push('投票与排行', e);
    else if (/\/(admin|manager)\b/i.test(p)) push('管理端', e);
    else if (
      /\/(post|browse|save|like|watch|partition|tags?|heat|hot)(\b|\/|$|[A-Z])/i.test(p) ||
      /Post|Browse|Like|Save|Watch/.test(p)
    ) {
      push('帖子', e);
    } else {
      const m = p.match(/\/api\/(?:auth\/)?([^/?#]+)/i);
      push(m ? `其它 · ${m[1]}` : '其它', e);
    }
  }

  return order.map((group) => ({ group, items: map.get(group)! }));
}

function renderOneApiEndpoint(e: ApiEndpointDoc): string {
  const pathParams = (e.request.pathParams || '').trim();
  const query = (e.request.query || '').trim();
  const headers = (e.request.headers || '').trim();
  const body = (e.request.body || '').trim();

  const lines: string[] = [
    `- **鉴权**: ${e.auth?.trim() || '源码未体现'}`,
    `- **证据**: \`${e.evidencePath || '源码未体现'}\``,
  ];

  const weak = (s: string) => !s || /源码未体现|^无$|^none$/i.test(s);
  if (!weak(pathParams)) lines.push(`- **Path**: ${pathParams}`);
  if (!weak(query)) lines.push(`- **Query**: ${query}`);
  if (!weak(headers)) lines.push(`- **Headers**: ${headers}`);

  if (weak(body) && weak(pathParams) && weak(query) && weak(headers)) {
    lines.push('- **入参**: 无');
  } else if (!weak(body)) {
    if (/^[\[{]/.test(body) || body.includes('"')) {
      const fenced = body.includes('```') ? body : `\`\`\`json\n${body}\n\`\`\``;
      lines.push(`- **入参**:\n\n${fenced}`);
    } else {
      lines.push(`- **入参**: ${body}`);
    }
  }

  const success = (e.response.success || '').trim();
  if (weak(success)) {
    lines.push('- **出参成功**: 源码未体现');
  } else if (/^[\[{]/.test(success) || success.includes('"')) {
    const fenced = success.includes('```') ? success : `\`\`\`json\n${success}\n\`\`\``;
    lines.push(`- **出参成功**:\n\n${fenced}`);
  } else {
    lines.push(`- **出参成功**: ${success}`);
  }

  const errors = (e.response.errors || '').trim();
  if (!weak(errors)) lines.push(`- **错误**: ${errors}`);

  return `### ${e.method} ${e.path}

${e.summary || '_（无摘要）_'}

${lines.join('\n')}

---
`;
}

export function renderApiMarkdown(exp: ApiExploration, profile: ProjectProfile): string {
  if (exp.skipped) {
    return `# API 文档

> 项目类型：${profile.projectType}

本仓库**未检测到**可文档化的 HTTP API（或判定为库/CLI 等非服务形态）。

${exp.notes || ''}
`;
  }

  const endpoints = exp.endpoints.filter((e) => e.path);
  const groups = groupApiEndpoints(endpoints);
  const toc = groups
    .map((g) => `- [${g.group}](#${slugifyHeading(g.group)})（${g.items.length}）`)
    .join('\n');

  const body = groups
    .map((g) => {
      const blocks = g.items.map(renderOneApiEndpoint).join('\n');
      return `## ${g.group}

${blocks}`;
    })
    .join('\n');

  const notes = compactExploreNotes(exp.notes);

  return `# API 文档

> 依据路由与 controller/handler 源码整理（CodeWiki 自动生成）。  
> 项目类型：${profile.projectType}

## 总览

| 项 | 说明 |
|----|------|
| 项目类型 | ${profile.projectType} |
| Base Path | ${exp.basePath || '源码未统一体现'} |
| 鉴权 | 见各接口「鉴权」字段；常见为 \`Authorization: Bearer <JWT>\` 或无鉴权 |
| 接口数量 | **${endpoints.length}** |
| 探索状态 | ${exp.complete ? '已完成' : '未完成'} |

### 目录

${toc || '- （无）'}

---

${body || '_未能从源码稳定抽取接口_'}

## 探索备注

${notes || '_无_'}
`;
}
