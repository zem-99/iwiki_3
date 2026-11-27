import { sanitizeMermaidSource } from './mermaid-sanitize';

export interface MermaidRenderResult {
  ok: boolean;
  svg: string;
  errSvg: string;
}

let mermaidReady = false;
const renderedCache = new Map<string, MermaidRenderResult>();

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

function cleanupMermaidArtifacts(id: string) {
  document.getElementById(id)?.remove();
  document.getElementById(`d${id}`)?.remove();
}

/**
 * 渲染指定根节点下的所有 Mermaid 容器。
 * 兼容 SlMarkdownView（`.sl-mermaid[data-mermaid]`）与
 * SlMarkdownEditor（`figure.sl-md-mermaid-block[data-mermaid] > .sl-mermaid`）。
 */
export async function renderMermaidContainers(
  root: ParentNode,
  selector = '.sl-mermaid'
): Promise<void> {
  const nodes = Array.from(root.querySelectorAll<HTMLElement>(selector));
  if (!nodes.length) return;

  try {
    const mermaid = await ensureMermaid();
    let seq = 0;

    const renderOne = async (text: string): Promise<MermaidRenderResult> => {
      const cached = renderedCache.get(text);
      if (cached) return cached;
      const id = `sl-mermaid-${Date.now()}-${seq++}`;
      let result: MermaidRenderResult;
      try {
        const { svg } = await mermaid.render(id, text);
        cleanupMermaidArtifacts(id);
        result = { ok: true, svg, errSvg: '' };
      } catch {
        const errHost = document.getElementById(id) || document.getElementById(`d${id}`);
        const errSvg = errHost?.innerHTML || '';
        cleanupMermaidArtifacts(id);
        result = { ok: false, svg: '', errSvg };
      }
      renderedCache.set(text, result);
      return result;
    };

    for (const el of nodes) {
      if (!el.isConnected) continue;
      if (el.closest('.sl-md-mermaid-block.is-editing')) continue;
      const rawAttr =
        el.getAttribute('data-mermaid') ??
        el.closest<HTMLElement>('[data-mermaid]')?.getAttribute('data-mermaid') ??
        '';
      if (!rawAttr) continue;
      if (el.getAttribute('data-rendered-mermaid') === rawAttr && el.querySelector('svg')) {
        continue;
      }

      let raw: string;
      try {
        raw = decodeURIComponent(rawAttr);
      } catch {
        raw = rawAttr;
      }
      if (!raw.trim()) continue;

      const src = sanitizeMermaidSource(raw);
      let result = await renderOne(src);
      if (!result.ok && src !== raw) {
        const rawResult = await renderOne(raw);
        if (rawResult.ok) result = rawResult;
        else if (!result.errSvg && rawResult.errSvg) result = rawResult;
      }

      if (!el.isConnected) continue;
      if (result.ok) {
        el.innerHTML = result.svg;
        el.setAttribute('data-rendered-mermaid', rawAttr);
      } else if (result.errSvg) {
        el.innerHTML = result.errSvg;
        el.setAttribute('data-rendered-mermaid', rawAttr);
      }
    }
  } catch {
    /* mermaid 未安装时保留占位 */
  }
}
