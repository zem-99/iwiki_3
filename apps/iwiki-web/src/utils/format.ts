export function formatReadTime(iso: string) {
  const d = new Date(iso);
  return d.toLocaleDateString('zh-CN', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDraftTime(iso: string | null) {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function excerptContent(content: string, maxLen = 80) {
  const plain = content
    // 图片与链接只留文字：! [alt](url) → alt、[text](url) → text（避免摘要里出现整段 URL）
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    // 结构化符号（表格管道、标题、强调、引用、代码、列表、HTML 标签）一律抹平；
    // 表格分隔线（---|---）去管道后残留的长横线串再折叠掉
    .replace(/<[^>]+>/g, ' ')
    .replace(/[#*`[\]()>~|-]/g, ' ')
    .replace(/-{2,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > maxLen ? `${plain.slice(0, maxLen)}…` : plain;
}

export function formatOAuthCallbackError(message: string) {
  if (message.includes('授权码') || message.includes('code')) {
    return `${message}。请返回重新登录，不要刷新本页。`;
  }
  return message;
}
