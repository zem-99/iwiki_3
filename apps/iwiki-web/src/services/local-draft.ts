/**
 * 本地草稿（localStorage）：编辑过程中的自动保存走这里，零请求、不进服务端。
 *
 * 两态设计：
 * - 本地草稿（这里）：输入即存，仅本浏览器可见；换设备/清缓存即丢，用于防误关。
 * - 云草稿（page_drafts 表）：点「暂存」才写入服务端，跨设备可恢复。
 *
 * Key 按 (pageId, userId) 隔离，避免共用浏览器时串稿。
 */
import { createTableSheet, tableToMarkdown } from '@/types/table';

const PREFIX = 'iwiki.local-draft.';

export interface LocalDraft {
  title: string;
  content: string;
  visibility: string;
  allowedUserIds: string[];
  /** 文档级用户组授权（可选，历史草稿可能没有） */
  allowedTeams?: { teamId: string; role: 'viewer' | 'editor' }[];
  savedAt: string;
  /** Revision the recovered content/config was edited against. */
  baseRevNo?: number;
  /** 以下字段仅「新建未发布草稿」使用（pageId='new'），用于恢复创建上下文 */
  editorMode?: string;
  collabMode?: string;
  pageType?: string;
  pageConfig?: Record<string, unknown>;
  spaceId?: string;
  parentId?: string | null;
  /**
   * 用户是否真的改过内容/标题（仅新建草稿写入）。
   * 旧草稿没有该字段：按模板默认值启发式兜底判断。
   */
  touched?: boolean;
}

function keyOf(pageId: string, userId: string) {
  return `${PREFIX}${userId || 'anon'}::${pageId}`;
}

export function loadLocalDraft(pageId: string, userId: string): LocalDraft | null {
  try {
    const raw = localStorage.getItem(keyOf(pageId, userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LocalDraft;
    if (typeof parsed.content !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveLocalDraft(
  pageId: string,
  userId: string,
  draft: Omit<LocalDraft, 'savedAt'>
): LocalDraft {
  const entry: LocalDraft = { ...draft, savedAt: new Date().toISOString() };
  try {
    localStorage.setItem(keyOf(pageId, userId), JSON.stringify(entry));
  } catch {
    /* 容量满/隐私模式：静默失败，不影响编辑 */
  }
  return entry;
}

export function removeLocalDraft(pageId: string, userId: string) {
  try {
    localStorage.removeItem(keyOf(pageId, userId));
  } catch {
    /* ignore */
  }
}

/**
 * 读取「新建未发布草稿」（pageId='new'），顺带清理历史 bug 的污染残留。
 *
 * 曾经的卸载兜底用「已切换后的路由 pageId」做草稿 key，把上一篇文档的全文
 * 误写进 ::new。这类假草稿带着 >0 的 baseRevNo——合法的新建会话从未进过
 * 服务端，baseRevNo 恒为 0/未定义——据此识别并直接删除，否则「新建」会一直
 * 被劫持进他人文档的副本（发布即产生重复文章）。
 */
export function loadRecoverableNewDraft(userId: string): LocalDraft | null {
  const draft = loadLocalDraft('new', userId);
  if (!draft) return null;
  if (typeof draft.baseRevNo === 'number' && draft.baseRevNo > 0) {
    removeLocalDraft('new', userId);
    return null;
  }
  return draft;
}

export function formatLocalDraftTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (sameDay) return `${hh}:${mm}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

/* ---------- 「新建未发布草稿」是否值得恢复 ---------- */

/** 编辑器自动生成的模板默认标题：出现这些标题不代表用户写过内容 */
const DRAFT_TITLE_DEFAULTS = new Set(['未命名文档', '无标题文档', '单击此处添加标题']);
/** 旧草稿（无 touched 标记）的模板默认正文：逐字等于这些内容视为没写过 */
const DRAFT_CONTENT_DEFAULTS: Set<string> = (() => {
  const set = new Set<string>();
  set.add('## 单击此处添加标题\n\n单击此处输入副标题');
  try {
    // 表格新建模板：用工厂生成同样的 Markdown，避免手写漂移
    set.add(tableToMarkdown({ version: 1, sheets: [createTableSheet()] }));
  } catch {
    /* 表格工厂不可用时跳过：仅影响旧草稿启发式的这一种情况 */
  }
  return set;
})();

/**
 * 「新建未发布草稿」（pageId='new'）里是否有用户的真实内容。
 *
 * 结构化类型（PPT/表格/流程图）的编辑器初始标题与正文由模板生成，不能因为
 * 「内容非空」就视为可恢复——否则一个只新建没写过的草稿会把「新建」入口
 * 永久劫持进同一份模板（选什么都跳回它）。保存端会写 touched 标记；
 * 旧草稿没有标记时按上面的模板默认值启发式兜底。
 */
export function draftHasUserContent(
  draft: Pick<LocalDraft, 'title' | 'content' | 'touched'> | null | undefined
): boolean {
  if (!draft) return false;
  if (draft.touched === true) return true;
  if (draft.touched === false) return false;
  const title = (draft.title ?? '').trim();
  if (title && !DRAFT_TITLE_DEFAULTS.has(title)) return true;
  const content = (draft.content ?? '').trim();
  if (!content) return false;
  return !DRAFT_CONTENT_DEFAULTS.has(content);
}
