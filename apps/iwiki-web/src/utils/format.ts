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
  const plain = content.replace(/[#*`[\]()>-]/g, ' ').replace(/\s+/g, ' ').trim();
  return plain.length > maxLen ? `${plain.slice(0, maxLen)}…` : plain;
}

export function formatOAuthCallbackError(message: string) {
  if (message.includes('授权码') || message.includes('code')) {
    return `${message}。请返回重新登录，不要刷新本页。`;
  }
  return message;
}
