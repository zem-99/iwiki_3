/**
 * 对齐（选区级覆盖）的共享定义：
 * 编辑器（SlBlockEditor / SlMarkdownEditor）与阅读端结构化渲染器（SlDocViewer）
 * 必须注册同一个 mark，否则阅读端 schema 里没有 inlineAlign，渲染含对齐标记的
 * 文档 JSON 时会直接抛错导致内容空白（与行内字体同一条约束）。
 *
 * 两层模型（与文档字体完全一致）：
 * - 文档级兜底：`pageConfig.align`，容器挂 data-doc-align，只影响没被覆盖过的段落；
 * - 选区级覆盖：本 mark，包裹选中的那一段文字，发布后同样生效。
 */
import { Mark, mergeAttributes } from '@tiptap/core';

export type DocAlign = 'left' | 'center' | 'right' | 'justify';

/** 对齐档位（工具栏与气泡共用）：icon 是 24×24 网格里的横线排布，三个编辑器共用 */
export const INLINE_ALIGNS = [
  { value: 'left', label: '左对齐', icon: 'M3 6h18M3 10h12M3 14h18M3 18h9' },
  { value: 'center', label: '居中', icon: 'M3 6h18M7 10h10M3 14h18M8 18h8' },
  { value: 'right', label: '右对齐', icon: 'M3 6h18M9 10h12M3 14h18M12 18h9' },
  { value: 'justify', label: '两侧对齐', icon: 'M3 6h18M3 10h18M3 14h18M3 18h18' },
] as const;

export const ALIGN_LABEL: Record<string, string> = {
  left: '左对齐',
  center: '居中对齐',
  right: '右对齐',
  justify: '两侧对齐',
};

/**
 * 行内对齐的 Markdown 语法：%%align:<档位> <文字>%%
 * Markdown 没有对齐语法，两端（编辑器序列化 / 阅读端 markdown-it）共用这一约定，
 * 与 %%font: 同族。分隔符必须用空格不能用 `|`：带竖线的行会被表格解析器误判。
 */
export const INLINE_ALIGN_SYNTAX = /%%align:(left|center|right|justify) ((?:[^%]|%(?!%))*)%%/;

/** 残缺的对齐前缀（没有闭合 %%）：只能当普通文本清理掉，否则代码会漏到正文 */
export const STRAY_ALIGN_PREFIX = /%%align:(?:left|center|right|justify)\s?/g;

/**
 * 剥掉文本里的对齐标记（保留文字本身），用于「改对齐前先清掉旧标记」：
 * 包裹式语法无法嵌套（内层的 %% 会被外层当成闭合），反复调整会留下
 * `align:right …%%%%` 之类的残骸，所以每次写入前都必须先彻底剥离。
 *
 * 取「最后一个 %% 作最外层闭合」：嵌套文本 `%%align:a X %%align:b Y%%%%`
 * 的尾部 %%%% 是「内层闭合 + 外层闭合」，这样剥离才能先拆外层、再拆内层。
 */
export function stripAlignMarks(text: string): string {
  if (!text || !text.includes('%%align:')) return text;
  let out = text;
  for (let round = 0; round < 10; round += 1) {
    const start = out.indexOf('%%align:');
    if (start < 0) break;
    const head = out.slice(start);
    const m = /^%%align:(left|center|right|justify)\s?/.exec(head);
    if (!m) break;
    const close = out.lastIndexOf('%%');
    if (close <= start) {
      // 没有闭合 %%（用户手删了一半）：只丢掉这段前缀，文字照常留下
      out = out.slice(0, start) + out.slice(start + m[0].length);
      continue;
    }
    const inner = out.slice(start + m[0].length, close);
    out = out.slice(0, start) + inner + out.slice(close + 2);
  }
  return out;
}

/** 读出文本当前的对齐档位（用于气泡/工具栏回显），没有标记返回空 */
export function readAlignMark(text: string): string {
  const m = /%%align:(left|center|right|justify)\s?/.exec(text ?? '');
  return m ? m[1] : '';
}

/**
 * 渲染兜底：清掉正文里的对齐语法残骸，保证「代码不影响正常文本」。
 * 只在文本里还有 `%%` 痕迹时才动手（说明确实跟语法有关），
 * 普通正文里的 "text-align: center" 之类不会被动到。
 *
 * 覆盖三种脏数据：
 * 1) 残缺前缀 `%%align:center 文字`（用户手删了一半）；
 * 2) 嵌套残骸 `align:right 内层%%%%`（旧版本反复调整留下的）；
 * 3) 随之残留的成对 `%%`。
 */
export function cleanAlignArtifacts(text: string): string {
  // 只处理「确实带 align: 字样」的片段：%%font:…%% 等同族语法不受影响
  if (!text || !text.includes('align:')) return text;
  return text
    .replace(STRAY_ALIGN_PREFIX, '')
    .replace(/align:(?:left|center|right|justify)\s?/g, '')
    .replace(/%{2,}/g, '');
}

export const InlineAlignMark = Mark.create({
  name: 'inlineAlign',
  addAttributes() {
    return {
      align: { default: null as string | null },
    };
  },
  parseHTML() {
    return [
      {
        tag: 'span[data-align]',
        getAttrs: (el) => ({ align: (el as HTMLElement).getAttribute('data-align') }),
      },
    ];
  },
  renderHTML({ mark, HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { 'data-align': mark.attrs.align }), 0];
  },
});
