/**
 * wikilink 语法层（FM 规范 v1 §3）—— `[[…]]` 解析与标题寻址的唯一实现。
 *
 * 约束（总体计划 M1）：API 路由、agent 工具（read_doc 的 doc_path）、链接索引、
 * 未来的同步引擎共用本模块，不允许在别处出现第二份标题解析逻辑。
 * 解析算法与 FM 规范 §3.3 一一对应；改行为先改规范。
 */

/** 从正文中解析出的一条 wikilink */
export type ParsedWikilink = {
  /** 链接目标原文：可能带「空间/」前缀；不含 #锚点、不含 |别名 */
  raw: string;
  /** #锚点（标题文本），无则 null */
  heading: string | null;
  /** |显示别名，无则 null */
  display: string | null;
};

/** 标题寻址候选（调用方决定范围：全库 or 某用户可见集合） */
export type LinkCandidate = {
  id: string;
  spaceId: string;
  parentId: string | null;
  title: string;
  updatedAt: string;
};

/** 解析输入：目标原文 + 上下文（源空间、候选集、空间名表、别名表） */
export type ResolveInput = {
  raw: string;
  /** 源文档所在空间；null 表示无空间上下文（此时仅「空间/标题」形式可解析） */
  sourceSpaceId: string | null;
  candidates: LinkCandidate[];
  /** spaceId → 空间名（跨空间前缀匹配用；key 为小写空间名 → spaceId 亦可，由调用方保证一致） */
  spaceNames: Map<string, string>;
  /** pageId → 历史标题列表（FM 规范 §3.5 别名回退；可省） */
  aliasesByPage?: Map<string, string[]>;
};

export type ResolveResult = { pageId: string } | null;

/*
 * 文法（规范 §3.1）：
 *   wikilink := "[[" target ("|" display)? "]]"
 *   target   := 非 "]" "|" 换行 且非空（内部至多一个 "/" 作空间前缀）
 *   display  := 非 "]" "|" 换行（可空）
 * 正则天然排除多管道（[[a|b|c]] 匹配失败 → 按普通文本，规范 §10-9）与空目标。
 */
const WIKILINK_RE = /\[\[([^\[\]|\n]+)(?:\|([^\]|\n]*))?\]\]/g;

/** 围栏行：``` 或 ~~~ 开头（允许缩进与语言标注） */
const FENCE_RE = /^\s{0,3}(```|~~~)/;

/**
 * 行内代码段切分（CommonMark 式反引号串匹配：N 个反引号开、恰好 N 个闭合）。
 * 朴素正则 `` (`+[^`]*`+) `` 在嵌套反引号（``` `` `…` `` ```）下会错切，
 * 把代码内容泄漏成普通文本——FM 走查夹具实测抓到过。返回应做 wikilink 匹配的纯文本片段。
 */
function splitPlainText(line: string): string[] {
  const out: string[] = [];
  let i = 0;
  let buf = '';
  while (i < line.length) {
    if (line[i] === '`') {
      let n = 0;
      while (line[i + n] === '`') n++;
      let j = i + n;
      let closed = -1;
      while (j < line.length) {
        if (line[j] === '`') {
          let m = 0;
          while (line[j + m] === '`') m++;
          if (m === n) {
            closed = j;
            break;
          }
          j += m;
        } else {
          j++;
        }
      }
      if (closed >= 0) {
        out.push(buf);
        buf = '';
        i = closed + n; // 整段代码跨过，不做链接匹配
      } else {
        buf += line.slice(i, i + n); // 未闭合的反引号串按普通文本
        i += n;
      }
    } else {
      buf += line[i];
      i++;
    }
  }
  out.push(buf);
  return out.filter((s) => s !== '');
}

/**
 * 扫描正文，提取全部 wikilink（规范 §3.2）。
 * 代码围栏内与行内代码内的 `[[…]]` 不解析；`![[…]]` 嵌入语法不属于 wikilink，不解析。
 * 行内代码跨行的极端情况 v1 不处理（与渲染器的差异仅在病理文本中出现）。
 */
export function parseWikilinks(content: string): ParsedWikilink[] {
  const out: ParsedWikilink[] = [];
  let inFence = false;
  for (const line of content.split('\n')) {
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    for (const span of splitPlainText(line)) {
      WIKILINK_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = WIKILINK_RE.exec(span))) {
        const target = m[1]!.trim();
        if (!target) continue;
        // ![[ 嵌入：紧邻 [ 前的 ! 表示嵌入语法，跳过（在片段内判，不受同文重复片段干扰）
        if (m.index > 0 && span[m.index - 1] === '!') continue;
        const hashIdx = target.indexOf('#');
        const raw = (hashIdx >= 0 ? target.slice(0, hashIdx) : target).trim();
        const heading = hashIdx >= 0 ? target.slice(hashIdx + 1).trim() : null;
        if (!raw) continue; // [[#锚点]] 指向本文档，v1 不入索引（渲染层自行处理页内锚点）
        out.push({ raw, heading: heading || null, display: (m[2] ?? '').trim() || null });
      }
    }
  }
  return out;
}

/**
 * 标题寻址（规范 §3.3）。确定性规则：歧义时按 updatedAt 降序、再按 id 排序取第一，
 * 保证同输入永远同输出（索引与渲染不漂移）。
 */
export function resolveWikilinkTarget(input: ResolveInput): ResolveResult {
  const parts = input.raw.split('/').map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return null;

  let scope: LinkCandidate[];
  let rest: string[];
  if (parts.length >= 2) {
    const prefix = parts[0]!.toLowerCase();
    const spaceHit = [...input.spaceNames.entries()].find(
      ([, name]) => name.toLowerCase() === prefix
    );
    if (spaceHit) {
      const spaceId = spaceHit[0];
      scope = input.candidates.filter((p) => p.spaceId === spaceId);
      rest = parts.slice(1);
    } else {
      // 前缀不是已知空间名：整串按标题处理（标题本身含 / 的容错路径）。
      // 有源空间 → 限源空间（wikilink 语义）；无源空间（read_doc 的 doc_path
      // 容错）→ 全候选集尽力匹配，与旧 resolveDocPath 行为一致
      scope = input.sourceSpaceId
        ? input.candidates.filter((p) => p.spaceId === input.sourceSpaceId)
        : input.candidates;
      rest = parts;
    }
  } else {
    scope = input.sourceSpaceId
      ? input.candidates.filter((p) => p.spaceId === input.sourceSpaceId)
      : input.candidates;
    rest = parts;
  }

  const title = rest.pop()!;
  if (!title) return null;
  const byTitle = scope.filter((p) => p.title.toLowerCase() === title.toLowerCase());
  const hits = byTitle.length ? byTitle : matchAliases(scope, title, input.aliasesByPage);
  if (!hits.length) return null;
  if (hits.length === 1 || !rest.length) return pickDeterministic(hits);

  // 多个同名标题：用中间段（父标题链）自底向上逐级收窄（同 read_doc 的 doc_path 语义）
  let group = hits;
  let chain = [...rest];
  while (chain.length && group.length > 1) {
    const parentTitle = chain.pop()!.toLowerCase();
    const parentIds = new Set(
      group
        .filter((p) => p.parentId)
        .map((p) => p.parentId)
        .filter((pid) =>
          scope.some((c) => c.id === pid && c.title.toLowerCase() === parentTitle)
        )
    );
    const narrowed = group.filter((p) => p.parentId && parentIds.has(p.parentId));
    if (!narrowed.length) break;
    group = narrowed;
  }
  return pickDeterministic(group);
}

function matchAliases(
  scope: LinkCandidate[],
  title: string,
  aliasesByPage?: Map<string, string[]>
): LinkCandidate[] {
  if (!aliasesByPage || aliasesByPage.size === 0) return [];
  const lower = title.toLowerCase();
  return scope.filter((p) =>
    (aliasesByPage.get(p.id) ?? []).some((a) => a.toLowerCase() === lower)
  );
}

/** 确定性择一：updatedAt 降序 → id 升序（规范 §3.3 步骤 3） */
function pickDeterministic(hits: LinkCandidate[]): ResolveResult {
  const sorted = [...hits].sort((a, b) => {
    if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return { pageId: sorted[0]!.id };
}
