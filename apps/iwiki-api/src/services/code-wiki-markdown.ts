/** 正文是否已包含仓库 URL（裸链或 Markdown 链接均可） */
export function contentHasRepoUrl(content: string, repoUrl: string): boolean {
  const raw = (repoUrl || '').trim();
  if (!raw) return true;
  const stripSlash = (u: string) => u.replace(/\/+$/, '');
  const stripGit = (u: string) => u.replace(/\.git$/i, '');
  const variants = new Set<string>();
  for (const v of [raw, stripSlash(raw), stripGit(raw), stripSlash(stripGit(raw))]) {
    if (v) variants.add(v);
  }
  for (const v of variants) {
    if (content.includes(v)) return true;
  }
  return false;
}

/**
 * 若正文缺少仓库链接则插入固定块。
 * 有首行 `# 标题` 时插在标题后；已存在则原样返回。
 */
export function ensureRepoLinkMarkdown(content: string, repoUrl: string): string {
  const url = (repoUrl || '').trim();
  if (!url) return content;
  if (contentHasRepoUrl(content, url)) return content;

  const block = `**仓库链接**：[${url}](${url})`;
  const trimmed = content.replace(/^\uFEFF/, '').trimStart();
  const heading = trimmed.match(/^(#[ \t]+[^\n]+)(\r?\n)*/);
  if (heading) {
    const rest = trimmed.slice(heading[0].length);
    return `${heading[1]}\n\n${block}\n\n${rest}`.replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
  }
  return `${block}\n\n${trimmed}`.replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}
