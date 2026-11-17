/**
 * Markdown 代码块「一键复制」共用逻辑。
 *
 * 阅读视图（markdown-it → render-markdown.ts）与富文本编辑器（md-html.ts）
 * 都会渲染 `.sl-md-codeblock`，这里统一提供按钮 HTML 与点击处理，避免两处重复实现。
 */

const COPY_ICON =
  '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
  'stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<rect x="9" y="9" width="11" height="11" rx="2.5"/>' +
  '<path d="M5.5 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v.5"/>' +
  '</svg>';

const CHECK_ICON =
  '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
  'stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M4 12.5 9 17.5 20 6.5"/></svg>';

/** 代码块工具条里的复制按钮 HTML */
export function codeCopyButtonHtml(): string {
  return (
    '<button type="button" class="sl-md-copy" data-copy-code="1" ' +
    'aria-label="复制代码" title="复制代码">' +
    `<span class="sl-md-copy__icon" aria-hidden="true">${COPY_ICON}</span>` +
    '<span class="sl-md-copy__text">复制</span>' +
    '</button>'
  );
}

/** 复制文本：优先 Clipboard API，非安全上下文（内网 http）回退 execCommand */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 权限被拒 / 无焦点：继续走兜底方案 */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

const resetTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

function flashResult(btn: HTMLButtonElement, ok: boolean): void {
  const text = btn.querySelector<HTMLElement>('.sl-md-copy__text');
  const icon = btn.querySelector<HTMLElement>('.sl-md-copy__icon');
  btn.classList.toggle('is-copied', ok);
  btn.classList.toggle('is-failed', !ok);
  if (text) text.textContent = ok ? '已复制' : '复制失败';
  if (icon) icon.innerHTML = ok ? CHECK_ICON : COPY_ICON;

  const prev = resetTimers.get(btn);
  if (prev) clearTimeout(prev);
  resetTimers.set(
    btn,
    setTimeout(() => {
      btn.classList.remove('is-copied', 'is-failed');
      if (text) text.textContent = '复制';
      if (icon) icon.innerHTML = COPY_ICON;
      resetTimers.delete(btn);
    }, 1600)
  );
}

/**
 * 处理代码块复制按钮点击。
 * 命中复制按钮时返回 true —— 调用方应 preventDefault + stopPropagation，
 * 避免在 contenteditable / 站内链接逻辑里产生副作用。
 */
export async function handleCodeCopyClick(target: EventTarget | null): Promise<boolean> {
  const el = target as HTMLElement | null;
  const btn = el?.closest?.('.sl-md-copy[data-copy-code]') as HTMLButtonElement | null;
  if (!btn) return false;

  const block = btn.closest('.sl-md-codeblock, .sl-md-diagram');
  const code = block?.querySelector('pre code');
  // 去掉 markdown-it 渲染时保留的结尾换行，避免粘贴出多余空行
  const text = (code?.textContent ?? '').replace(/\n$/, '');
  if (!text) return true;

  const ok = await copyTextToClipboard(text);
  flashResult(btn, ok);
  return true;
}
