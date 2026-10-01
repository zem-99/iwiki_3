/**
 * 评论提及的「显示形式 ↔ 存储形式」转换。
 *
 * 存储形式（可发信、带稳定 id）：`@[显示名](user:<userId>)`
 * 显示形式（输入框/正文里给人看的）：`@显示名`
 *
 * 输入框只展示显示形式，提交时再把「确实从下拉里选过」的名字还原成存储形式；
 * 手打的 `@名字` 不会被还原，因此不会误发通知。
 */

/** 存储形式的正则（全局：仅用于 replace / matchAll，两处都会自行归零 lastIndex） */
export const MENTION_TOKEN_RE = /@\[([^\]\n]{1,64})\]\(user:([A-Za-z0-9_-]{1,64})\)/g;

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 存储形式 → 显示形式 */
export function mentionToDisplay(content: string): string {
  return content.replace(MENTION_TOKEN_RE, (all, name: string) => (name ? `@${name}` : all));
}

/** 从存储形式里提取所有提及（用于回填已有评论的提及名单） */
export function extractMentionPicks(content: string): { name: string; userId: string }[] {
  const out: { name: string; userId: string }[] = [];
  for (const match of content.matchAll(MENTION_TOKEN_RE)) {
    if (match[1] && match[2]) out.push({ name: match[1], userId: match[2] });
  }
  return out;
}

/**
 * 显示形式 → 存储形式。
 * picks 为「本次编辑里选过的成员」（显示名 → userId）。名字后面若紧跟名字字符
 * （如选过「张三」而文本是「@张三丰」）则不替换，避免误配。
 */
export function mentionToStored(display: string, picks: Map<string, string>): string {
  if (!picks.size) return display;
  const names = [...picks.keys()].sort((a, b) => b.length - a.length).map(escapeRegExp);
  if (!names.length) return display;
  const re = new RegExp(`@(?:${names.join('|')})(?![\\w\\u4e00-\\u9fff-])`, 'g');
  return display.replace(re, (matched) => {
    const name = matched.slice(1);
    const userId = picks.get(name);
    return userId ? `@[${name}](user:${userId})` : matched;
  });
}
