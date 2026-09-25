<script setup lang="ts">
import { computed, ref, watch, nextTick, onBeforeUnmount } from 'vue';
import { sanitizeMermaidSource } from '../utils/mermaid-sanitize';
import { renderMarkdownToHtml } from '../markdown/render-markdown';
import { handleCodeCopyClick } from '../utils/code-copy';

const props = defineProps<{ content?: string }>();
const emit = defineEmits<{ navigate: [path: string] }>();
const root = ref<HTMLElement | null>(null);

function isInternalHref(href: string) {
  if (!href || href.startsWith('#') || href.startsWith('mailto:')) return false;
  if (/^https?:\/\//i.test(href)) {
    try {
      const u = new URL(href);
      return typeof window !== 'undefined' && u.origin === window.location.origin;
    } catch {
      return false;
    }
  }
  return href.startsWith('/') || href.startsWith('./') || href.startsWith('../');
}

const html = computed(() => renderMarkdownToHtml(props.content || ''));

let mermaidReady = false;
let mermaidTimer: ReturnType<typeof setTimeout> | null = null;
const renderedCache = new Map<string, { ok: boolean; svg: string; errSvg: string }>();

async function ensureMermaid() {
  const mermaid = (await import('mermaid')).default;
  if (!mermaidReady) {
    mermaid.initialize({
      startOnLoad: false,
      theme: 'neutral',
      securityLevel: 'loose',
      suppressErrorRendering: false,
      flowchart: { curve: 'basis', htmlLabels: true },
      themeVariables: {
        fontFamily: 'inherit',
        primaryColor: '#eff6ff',
        primaryTextColor: '#0f172a',
        primaryBorderColor: '#93c5fd',
        lineColor: '#64748b',
      },
    });
    mermaidReady = true;
  }
  return mermaid;
}

async function renderMermaid() {
  if (!root.value) return;
  const nodes = root.value.querySelectorAll('.sl-mermaid[data-mermaid]');
  if (!nodes.length) return;

  try {
    const mermaid = await ensureMermaid();

    let i = 0;
    const cleanup = (id: string) => {
      document.getElementById(id)?.remove();
      document.getElementById(`d${id}`)?.remove();
    };

    const renderOne = async (text: string) => {
      const cached = renderedCache.get(text);
      if (cached) return cached;
      const id = `sl-mermaid-${Date.now()}-${i++}`;
      let result: { ok: boolean; svg: string; errSvg: string };
      try {
        const { svg } = await mermaid.render(id, text);
        cleanup(id);
        result = { ok: true, svg, errSvg: '' };
      } catch {
        const errHost = document.getElementById(id) || document.getElementById(`d${id}`);
        const errSvg = errHost?.innerHTML || '';
        cleanup(id);
        result = { ok: false, svg: '', errSvg };
      }
      renderedCache.set(text, result);
      return result;
    };

    for (const el of [...nodes]) {
      if (!el.isConnected) continue;
      const raw = decodeURIComponent(el.getAttribute('data-mermaid') ?? '');
      const src = sanitizeMermaidSource(raw);

      let result = await renderOne(src);
      if (!result.ok && src !== raw) {
        const rawResult = await renderOne(raw);
        if (rawResult.ok) result = rawResult;
        else if (!result.errSvg && rawResult.errSvg) result = rawResult;
      }

      if (result.ok) el.innerHTML = result.svg;
      else if (result.errSvg) el.innerHTML = result.errSvg;
    }
  } catch {
    /* mermaid 未安装时保留占位 */
  }
}

function onClick(e: MouseEvent) {
  const t = e.target as HTMLElement | null;

  // 代码块「一键复制」优先于链接处理（按钮位于 <article> 内部，避免被 wiki-link 分支吞掉）
  if (t?.closest?.('.sl-md-copy[data-copy-code]')) {
    e.preventDefault();
    e.stopPropagation();
    void handleCodeCopyClick(t);
    return;
  }

  const a = t?.closest?.('a[data-wiki-link]') as HTMLAnchorElement | null;
  if (!a) return;
  const href = a.getAttribute('href');
  if (!href || !isInternalHref(href)) return;
  e.preventDefault();
  try {
    // 相对路径 (./ ../) 基于当前页面 URL 解析为绝对路径
    const resolved = href.startsWith('./') || href.startsWith('../')
      ? new URL(href, window.location.href).pathname
      : href;
    const path = resolved.startsWith('http') ? new URL(resolved).pathname + new URL(resolved).search : resolved;
    emit('navigate', path);
  } catch {
    emit('navigate', href);
  }
}

watch(
  () => props.content,
  () => {
    if (mermaidTimer) clearTimeout(mermaidTimer);
    mermaidTimer = setTimeout(async () => {
      await nextTick();
      void renderMermaid();
    }, 400);
  },
  { immediate: true }
);

onBeforeUnmount(() => {
  if (mermaidTimer) clearTimeout(mermaidTimer);
});
</script>

<template>
  <article ref="root" class="sl-markdown" v-html="html" @click="onClick" />
</template>

<style scoped>
.sl-markdown {
  color: var(--sl-text-primary, #18181b);
  font-size: var(--sl-doc-font-size, 15px);
  /* 与阅读端、编辑器共用 tokens.css 的 --sl-prose-*（原先 1.75 太松散） */
  line-height: var(--sl-prose-line-height, 1.45);
  letter-spacing: var(--sl-doc-letter-spacing, -0.01em);
}
.sl-markdown :deep(img) {
  /* 图片统一按上限缩放（与阅读端、编辑器一致），块级图片居中 */
  max-width: min(100%, var(--sl-content-img-max-width, 720px));
  max-height: var(--sl-content-img-max-height, 540px);
  width: auto;
  height: auto;
  display: block;
  margin: 1rem auto;
  border-radius: 6px;
}
.sl-markdown :deep(.sl-md-video-embed) {
  display: block;
  width: 100%;
  aspect-ratio: 16 / 9;
  margin: 1.25rem 0;
  border: 0;
  border-radius: 0.65rem;
  overflow: hidden;
  background: #020617;
  box-shadow: 0 10px 30px rgba(15, 23, 42, 0.12);
}
.sl-markdown :deep(.sl-md-h) {
  font-weight: var(--sl-doc-heading-weight, 650);
  letter-spacing: var(--sl-doc-heading-letter-spacing, -0.02em);
  color: var(--sl-text-primary, #18181b);
  scroll-margin-top: 5rem;
}
.sl-markdown :deep(h1.sl-md-h) {
  font-size: var(--sl-doc-h1, 1.75rem);
  margin: 0 0 1rem;
  padding-bottom: 0.65rem;
  border-bottom: 1px solid var(--sl-border-subtle, #eef2f7);
  line-height: 1.3;
}
.sl-markdown :deep(h2.sl-md-h) {
  font-size: var(--sl-doc-h2, 1.35rem);
  margin: 2rem 0 0.75rem;
  line-height: 1.35;
}
.sl-markdown :deep(h3.sl-md-h) {
  font-size: var(--sl-doc-h3, 1.1rem);
  margin: 1.5rem 0 0.55rem;
}
.sl-markdown :deep(h4.sl-md-h) {
  font-size: var(--sl-doc-h4, 0.98rem);
  margin: 1.25rem 0 0.45rem;
  color: #334155;
}
.sl-markdown :deep(h5.sl-md-h) {
  font-size: var(--sl-doc-h5, 0.9rem);
  margin: 1.1rem 0 0.35rem;
  color: #475569;
}
.sl-markdown :deep(h6.sl-md-h) {
  font-size: var(--sl-doc-h6, 0.82rem);
  margin: 1rem 0 0.3rem;
  color: #64748b;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.sl-markdown :deep(p) {
  margin: 0 0 var(--sl-prose-para-gap, 0.4rem);
  line-height: var(--sl-prose-line-height, 1.45);
}
.sl-markdown :deep(ul),
.sl-markdown :deep(ol) {
  margin: 0 0 var(--sl-prose-para-gap, 0.4rem);
  padding-left: 1.35rem;
}
.sl-markdown :deep(li) {
  margin-bottom: 0.2rem;
  line-height: var(--sl-prose-line-height, 1.45);
}
.sl-markdown :deep(li::marker) {
  color: #94a3b8;
}
.sl-markdown :deep(blockquote) {
  margin: 0 0 1rem;
  padding: 0.75rem 1rem;
  border-left: 3px solid #93c5fd;
  background: linear-gradient(90deg, #f8fbff, #f8fafc);
  border-radius: 0 0.5rem 0.5rem 0;
  color: #475569;
}
.sl-markdown :deep(blockquote p:last-child) {
  margin-bottom: 0;
}
.sl-markdown :deep(hr) {
  border: none;
  height: 1px;
  background: linear-gradient(90deg, transparent, #e2e8f0 20%, #e2e8f0 80%, transparent);
  margin: 1.75rem 0;
}
.sl-markdown :deep(.sl-md-table-wrap) {
  overflow-x: auto;
  margin: 0 0 1rem;
  border-radius: 0.65rem;
  border: 1px solid var(--sl-border-subtle, #e8eef5);
}
.sl-markdown :deep(.sl-md-table) {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.875rem;
}
.sl-markdown :deep(.sl-md-table th),
.sl-markdown :deep(.sl-md-table td) {
  border-bottom: 1px solid var(--sl-border-subtle, #eef2f7);
  /* 空单元格也要保持单行内容的高度，和编辑态一致 */
  height: 2.5rem;
  padding: 0.6rem 0.85rem;
  text-align: left;
  vertical-align: top;
}
.sl-markdown :deep(.sl-md-table th) {
  background: #f8fafc;
  font-weight: 600;
  color: #334155;
  white-space: nowrap;
}
.sl-markdown :deep(.sl-md-table tr:last-child td) {
  border-bottom: 0;
}
.sl-markdown :deep(.sl-md-table tbody tr:hover td) {
  background: #fafbfc;
}
.sl-markdown :deep(.sl-md-task) {
  list-style: none;
  padding-left: 0.25rem;
}
.sl-markdown :deep(.sl-md-task li),
.sl-markdown :deep(.sl-md-task-item) {
  display: flex;
  align-items: flex-start;
  gap: 0.5rem;
}
.sl-markdown :deep(.sl-md-task-item p) {
  margin: 0;
}
.sl-markdown :deep(.sl-md-task-box) {
  width: 1rem;
  height: 1rem;
  border: 1px solid #cbd5e1;
  border-radius: 0.25rem;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 0.625rem;
  flex-shrink: 0;
  margin-top: 0.25rem;
  background: #fff;
}
.sl-markdown :deep(.sl-md-task li.is-done),
.sl-markdown :deep(.sl-md-task-item.is-done) {
  opacity: 0.72;
  text-decoration: line-through;
}
.sl-markdown :deep(.sl-md-diagram) {
  margin: 0 0 1.15rem;
  padding: 0;
  border: 1px solid #e8eef5;
  border-radius: 0.75rem;
  overflow: hidden;
  background: #fcfdff;
}
.sl-markdown :deep(.sl-md-diagram__cap) {
  margin: 0;
  padding: 0.4rem 0.85rem;
  font-size: 0.7rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: #94a3b8;
  background: #f8fafc;
  border-bottom: 1px solid #eef2f7;
}
.sl-markdown :deep(.sl-mermaid) {
  margin: 0;
  padding: 1.1rem 1rem;
  overflow-x: auto;
  text-align: center;
}
.sl-markdown :deep(.sl-mermaid svg) {
  max-width: 100%;
  height: auto;
}
.sl-markdown :deep(.sl-md-codeblock) {
  position: relative;
  margin: 0 0 1rem;
  border-radius: 0.7rem;
  overflow: hidden;
  border: 1px solid #1e293b;
  background: #0f172a;
}
/* 语言标签 + 复制按钮同处一条工具条：标签靠左，复制靠右 */
.sl-markdown :deep(.sl-md-codeblock__bar) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.25rem 0.4rem 0.25rem 0.85rem;
  background: #111827;
  border-bottom: 1px solid #1e293b;
}
.sl-markdown :deep(.sl-md-code-lang) {
  font-size: 0.65rem;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: #94a3b8;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sl-markdown :deep(.sl-md-copy) {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  flex-shrink: 0;
  padding: 0.2rem 0.5rem;
  border: 1px solid rgba(148, 163, 184, 0.28);
  border-radius: 0.4rem;
  background: rgba(148, 163, 184, 0.1);
  font-family: inherit;
  font-size: 0.6875rem;
  line-height: 1.4;
  color: #cbd5e1;
  cursor: pointer;
  /* 触摸设备没有 hover，默认保持可见；桌面端仅降低存在感 */
  opacity: 0.78;
  transition: opacity 0.15s ease, background-color 0.15s ease, color 0.15s ease,
    border-color 0.15s ease;
}
.sl-markdown :deep(.sl-md-copy:hover) {
  opacity: 1;
  background: rgba(148, 163, 184, 0.22);
  color: #f1f5f9;
}
.sl-markdown :deep(.sl-md-copy:active) {
  transform: translateY(0.5px);
}
.sl-markdown :deep(.sl-md-copy.is-copied) {
  opacity: 1;
  color: #86efac;
  border-color: rgba(134, 239, 172, 0.45);
  background: rgba(34, 197, 94, 0.14);
}
.sl-markdown :deep(.sl-md-copy.is-failed) {
  opacity: 1;
  color: #fca5a5;
  border-color: rgba(252, 165, 165, 0.45);
  background: rgba(239, 68, 68, 0.14);
}
.sl-markdown :deep(.sl-md-copy__icon) {
  display: inline-flex;
  align-items: center;
}
.sl-markdown :deep(code) {
  font-family: var(--sl-font-mono, ui-monospace, monospace);
  font-size: 0.88em;
  background: #f1f5f9;
  color: #0f172a;
  padding: 0.1em 0.4em;
  border-radius: 0.3rem;
}
.sl-markdown :deep(pre) {
  background: #0f172a;
  color: #cbd5e1;
  padding: 0.95rem 1rem;
  border-radius: 0;
  overflow: auto;
  margin: 0;
  font-family: var(--sl-font-mono, ui-monospace, monospace);
  font-size: 0.8125rem;
  line-height: 1.65;
}
.sl-markdown :deep(pre code) {
  background: none;
  padding: 0;
  color: inherit;
  font-size: inherit;
}
.sl-markdown :deep(a.sl-md-wiki-link) {
  color: #2563eb;
  text-decoration: none;
  border-bottom: 1px solid rgba(37, 99, 235, 0.28);
  transition: border-color 0.15s ease, color 0.15s ease;
}
.sl-markdown :deep(a.sl-md-wiki-link:hover) {
  color: #1d4ed8;
  border-bottom-color: #2563eb;
}
/* 评论里的 @提及：文本标签而非链接，正文中不承担跳转（点击由评论区自行处理） */
.sl-markdown :deep(.sl-md-mention) {
  display: inline-block;
  padding: 0 0.35em;
  border-radius: 0.35em;
  background: #eef2ff;
  color: #3730a3;
  font-weight: 500;
  white-space: nowrap;
}
.sl-markdown :deep(.sl-md-mention)::before {
  content: '@';
  opacity: 0.75;
}
.sl-markdown :deep(a.sl-md-ext-link) {
  color: #2563eb;
  text-decoration: none;
}
.sl-markdown :deep(a.sl-md-ext-link:hover) {
  text-decoration: underline;
}
.sl-markdown :deep(.sl-md-ext-icon) {
  font-size: 0.7em;
  margin-left: 0.15em;
  opacity: 0.65;
}
.sl-markdown :deep(strong) {
  font-weight: 650;
  color: #0f172a;
}
.sl-markdown :deep(em) {
  font-style: italic;
  color: #334155;
}
.sl-markdown :deep(del) {
  text-decoration: line-through;
  color: #64748b;
}
.sl-markdown :deep(.sl-md-figure) {
  /* 相框贴着图片走：图片被缩到上限后不该再撑着一个整栏宽的边框 */
  width: fit-content;
  max-width: 100%;
  margin: 0 auto 1.15rem;
  padding: 0;
  border: 1px solid #e8eef5;
  border-radius: 0.75rem;
  overflow: hidden;
  background: #fcfdff;
  display: block;
}
.sl-markdown :deep(.sl-md-img) {
  display: block;
  /* 与阅读端其它位置同一套上限（tokens.css 的 --sl-content-img-*）：
     width 必须是 auto，否则宽度吃满整栏、只被 max-height 压住会把图压变形 */
  width: auto;
  max-width: min(100%, var(--sl-content-img-max-width, 720px));
  max-height: var(--sl-content-img-max-height, 540px);
  height: auto;
  margin: 0 auto;
  vertical-align: middle;
}
.sl-markdown :deep(.sl-md-img-inline) {
  display: inline-block;
  max-width: min(100%, 20rem);
  max-height: 12rem;
  height: auto;
  vertical-align: middle;
  border-radius: 0.35rem;
  border: 1px solid #e8eef5;
}

/* ---------------------------------------------------------------- 移动端
 * 对标飞书文档手机版：正文放大到 16px、行距放宽、留白收紧；
 * 宽表格/代码块由自身容器横向滚动，不把整篇文档变成横向滚动区域。 */
@media (max-width: 900px) {
  .sl-markdown {
    font-size: var(--sl-doc-font-size-mobile, 16px);
    line-height: var(--sl-doc-line-height-mobile, 1.8);
    letter-spacing: 0;
  }
  .sl-markdown :deep(h1.sl-md-h) { font-size: var(--sl-doc-h1-mobile, 1.5rem); margin-bottom: 0.875rem; }
  .sl-markdown :deep(h2.sl-md-h) { font-size: var(--sl-doc-h2-mobile, 1.25rem); margin: 1.75rem 0 0.625rem; }
  .sl-markdown :deep(h3.sl-md-h) { font-size: var(--sl-doc-h3-mobile, 1.0625rem); margin: 1.35rem 0 0.5rem; }
  .sl-markdown :deep(h4.sl-md-h) { font-size: var(--sl-doc-h4-mobile, 1rem); }
  .sl-markdown :deep(p) { margin-bottom: var(--sl-prose-para-gap, 0.4rem); }
  .sl-markdown :deep(ul),
  .sl-markdown :deep(ol) { padding-left: 1.15rem; }
  .sl-markdown :deep(blockquote) { padding: 0.625rem 0.75rem; }

  /* 触摸惯性滚动，并保证容器不会撑宽父级 */
  .sl-markdown :deep(.sl-md-table-wrap),
  .sl-markdown :deep(pre),
  .sl-markdown :deep(.sl-mermaid) {
    max-width: 100%;
    -webkit-overflow-scrolling: touch;
  }
  .sl-markdown :deep(.sl-md-table) { font-size: 0.8125rem; }
  .sl-markdown :deep(.sl-md-table th),
  .sl-markdown :deep(.sl-md-table td) { padding: 0.5rem 0.625rem; }

  /* 长链接 / 长英文串不撑破屏幕（中文本身可换行，无需处理） */
  .sl-markdown :deep(p),
  .sl-markdown :deep(li),
  .sl-markdown :deep(td),
  .sl-markdown :deep(a),
  .sl-markdown :deep(code) {
    overflow-wrap: anywhere;
  }
}
</style>
