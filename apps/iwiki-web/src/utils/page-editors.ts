export interface PageEditorProfile {
  id: string;
  name: string;
}

/**
 * 姓名清洗：OAuth 同步历史上可能落库 "NULL"/"null"/纯空白等脏值，
 * 直接渲染会出现「名字是 NULL」或「编辑人：空」的观感问题。
 */
export function normalizePersonName(raw: string | null | undefined, fallback = '未知用户'): string {
  const text = (raw ?? '').trim();
  if (!text) return fallback;
  if (/^(null|undefined|nil|none|-|--)$/i.test(text)) return fallback;
  return text;
}

/** 文档阅读页编辑人摘要文案：始终给出真实姓名，不折叠成「全体成员」 */
export function formatPageEditorsSummary(
  editors: PageEditorProfile[]
): { label: string; expandable: boolean } {
  const named = editors
    .map((e) => ({ id: e.id, name: normalizePersonName(e.name) }))
    .filter((e) => Boolean(e.id) || Boolean(e.name));

  if (!named.length) {
    return { label: '未知', expandable: false };
  }

  const names = named.map((e) => e.name);
  if (names.length <= 2) {
    return {
      label: names.join('、'),
      expandable: names.length > 1,
    };
  }

  return {
    label: `${names.slice(0, 2).join('、')}等 ${names.length} 人`,
    expandable: true,
  };
}
