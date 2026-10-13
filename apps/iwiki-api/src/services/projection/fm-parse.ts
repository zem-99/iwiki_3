/**
 * FM 解析（规范 v1 §2/§4）—— fm.ts 序列化的逆过程：摄取方向唯一实现。
 *
 * YAML 子集：只解析契约字段（iwiki-id/space/rev/updated/type/visibility/tags），
 * 其余字段**整块透传**（规范原则 7：round-trip 不丢字段）——未知字段原文存
 * pages.fm_extra（JSON 对象），导出时原样写回。
 * 嵌入语法 ![[x.png]] 的单向转换也在此（规范 §5）。
 */

/** 结构化类型围栏语言标记（与 fm.ts STRUCTURED_TYPES 对应） */
const STRUCTURED_FENCE_RE = /```iwiki:(slides|table|diagram|canvas|resume|asset)\n([\s\S]*?)\n```/;

export type ParsedFmDoc = {
  /** 契约字段（缺省补全后） */
  iwikiId: string | null;
  iwikiSpace: string | null;
  iwikiRev: number;
  type: string;
  visibility: string | null;
  title: string;
  /** 正文（结构化围栏块已剥离；嵌入语法已按 assets 映射转换） */
  content: string;
  /** 结构化配置（围栏块 JSON）；非结构化页为 null */
  pageConfig: Record<string, unknown> | null;
  /** 未知 FM 字段透传（JSON 对象；写 pages.fm_extra，导出时写回） */
  fmExtra: Record<string, string> | null;
};

export type FmParseError = { file: string; error: string };

const KNOWN_KEYS = new Set(['iwiki-id', 'iwiki-space', 'iwiki-rev', 'iwiki-updated', 'type', 'visibility']);

/**
 * 解析单篇文档。title 取调用方传入的文件名（去扩展名）——FM 里没有标题字段，
 * 文件名即标题（与 Obsidian 语义一致；服务端 pages.title 权威）。
 */
export function parseFmDocument(file: string, raw: string, fallbackTitle: string): ParsedFmDoc | { error: string } {
  const { fmText, body } = splitFrontmatter(raw);
  if (fmText === null) {
    // 无 FM 块：合法（规范 §2.2-3），一切缺省
    return finalizeDoc(file, {}, {}, body, fallbackTitle, null);
  }
  const fields = parseSimpleYaml(file, fmText);
  if ('error' in fields) return { error: fields.error };

  // 结构化围栏块剥离
  let pageConfig: Record<string, unknown> | null = null;
  let content = body;
  const fence = STRUCTURED_FENCE_RE.exec(body);
  if (fence) {
    try {
      pageConfig = JSON.parse(fence[2]!) as Record<string, unknown>;
    } catch {
      return { error: `${file}: 结构化配置块 JSON 解析失败（规范 §4：拒绝落半截数据）` };
    }
    content = body.slice(0, fence.index) + body.slice(fence.index + fence[0].length);
  }

  const fmExtra: Record<string, string> = {};
  for (const [k, v] of Object.entries(fields.values)) {
    if (!KNOWN_KEYS.has(k)) fmExtra[k] = v;
  }

  const type = pageConfig ? fence![1]! : (fields.values['type'] ?? 'md');
  return finalizeDoc(file, fields.values, fmExtra, content, fallbackTitle, pageConfig, type);
}

/** 无 FM 与有 FM 的公共收尾：类型校验 + rev 解析 + 嵌入转换 */
function finalizeDoc(
  file: string,
  values: Record<string, string>,
  fmExtra: Record<string, string>,
  content: string,
  fallbackTitle: string,
  pageConfig: Record<string, unknown> | null,
  typeOverride?: string
): ParsedFmDoc | { error: string } {
  const type = typeOverride ?? 'md';
  if (!['doc', 'md', 'diagram', 'table', 'slides', 'canvas', 'resume', 'universal', 'asset'].includes(type)) {
    return { error: `${file}: 未知文档类型 type: ${type}` };
  }
  const revRaw = values['iwiki-rev'];
  const rev = revRaw === undefined ? 0 : Number.parseInt(revRaw, 10);
  if (Number.isNaN(rev) || rev < 0) {
    return { error: `${file}: iwiki-rev 必须是非负整数（规范 §2.2-1）` };
  }
  const title = fallbackTitle.trim() || '未命名文档';
  return {
    iwikiId: values['iwiki-id'] ?? null,
    iwikiSpace: values['iwiki-space'] ?? null,
    iwikiRev: rev,
    type,
    visibility: values['visibility'] ?? null,
    title,
    content: normalizeIngestContent(content),
    pageConfig,
    fmExtra: Object.keys(fmExtra).length ? fmExtra : null,
  };
}

/** 剥离 FM 块：--- 包裹的首块；非法（未闭合/非首块）按无 FM 处理 */
function splitFrontmatter(raw: string): { fmText: string | null; body: string } {
  if (!raw.startsWith('---\n')) return { fmText: null, body: raw };
  const end = raw.indexOf('\n---\n', 4);
  if (end < 0) return { fmText: null, body: raw };
  return { fmText: raw.slice(4, end), body: raw.slice(end + 5) };
}

/**
 * YAML 子集解析：`key: value` 扁平行（契约字段全是标量）+ **块序列列表**（Obsidian
 * frontmatter 的 tags 等高频结构，逐项 `- value` 聚合为 JSON 数组字符串透传）。
 * 其余嵌套结构仍拒绝——不解析、不破坏（规范 §2.2-3）。
 */
function parseSimpleYaml(file: string, fmText: string): { values: Record<string, string> } | { error: string } {
  const values: Record<string, string> = {};
  let lastKey: string | null = null;
  for (const line of fmText.split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const listItem = /^\s*-\s?(.*)$/.exec(line);
    if (listItem && lastKey !== null) {
      const arr = safeJsonArray(values[lastKey]!);
      arr.push(unquoteScalar(listItem[1]!.trim()));
      values[lastKey] = JSON.stringify(arr);
      continue;
    }
    const m = /^([A-Za-z][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (!m) return { error: `${file}: frontmatter 存在无法解析的行「${line.slice(0, 40)}」（规范 §2.2-3：拒绝部分解析）` };
    const key = m[1]!;
    values[key] = unquoteScalar(m[2]!.trim());
    lastKey = key;
  }
  return { values };
}

function unquoteScalar(value: string): string {
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1);
  }
  return value;
}

function safeJsonArray(json: string): string[] {
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

/**
 * 摄取内容规范化：
 * - 嵌入语法 ![[x.png]] → ![](assets/x.png)（规范 §5 单向转换；M4 摄取时 assets
 *   文件按名对齐后由 ingest 重写为平台上传地址，这里先统一为标准语法）
 * - 正文尾部空白收敛（与 normalizeMarkdownContent 的职责边界：这里只做语法转换，
 *   全量规范化在落库路径内完成）
 */
export function normalizeIngestContent(content: string): string {
  return content.replace(/!\[\[([^\[\]|\n]+?)\]\]/g, (_m, name: string) => `![](assets/${String(name).trim()})`);
}
