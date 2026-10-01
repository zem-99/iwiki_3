/**
 * 解码历史通知里被 HTML 转义过的字符（如 &quot; &amp; &lt; &gt; &#039;）。
 * 早期通知在入库时做过 HTML 转义，前端按纯文本渲染会显示成字面实体；
 * 这里在展示时还原，保证新旧数据都正常。
 */
export function decodeHtmlEntities(text: string): string {
  if (!text) return text;
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&amp;/g, '&');
}
