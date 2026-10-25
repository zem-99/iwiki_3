<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, toRaw, watch } from 'vue';
import type { Component } from 'vue';
import { EditorContent, useEditor } from '@tiptap/vue-3';
import { NodeSelection } from '@tiptap/pm/state';
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import {
  compileGlossaryTerms,
  createHighlightState,
  pickAllowedMatches,
  GLOSSARY_SPAN_CLASS,
  GLOSSARY_ID_ATTR,
  type GlossaryHighlightTerm,
} from '../markdown/glossary-highlight';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { EditorEvents } from '@tiptap/core';
import * as Y from 'yjs';
import StarterKit from '@tiptap/starter-kit';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import { CaptionTable } from '../markdown/caption-table';
import { CaptionWidgets } from '../markdown/caption-widgets';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { EmbedImage } from '../embed/image-node';
import { captionOf } from '../markdown/caption-image';
import {
  absolutePositionToRelativePosition,
  redoCommand,
  relativePositionToAbsolutePosition,
  undoCommand,
  ySyncPlugin,
  ySyncPluginKey,
  yUndoPlugin,
  yXmlFragmentToProsemirrorJSON,
} from 'y-prosemirror';
import { common, createLowlight } from 'lowlight';
import { InlineFontMark, INLINE_FONTS } from '../markdown/inline-font-mark';
import { InlineAlignMark, INLINE_ALIGNS } from '../markdown/inline-align-mark';
import {
  defaultTableMarkdown,
  editableHtmlToMarkdown,
  markdownToEditableHtml,
} from '../markdown/md-html';
import { VideoEmbed } from '../markdown/video-node';
import { docPosToTextOffset, posAtTextOffset } from '../utils/pm-text-offset';
import SlVideoInsertDialog from './SlVideoInsertDialog.vue';
import { RichEmbed } from '../embed/embed-node';
import type { EmbedKind } from '../embed/embed-types';
import { DiagramEmbed } from '../embed/diagram-node';
import SlEmbedModeDialog from '../embed/SlEmbedModeDialog.vue';

const props = withDefaults(
  defineProps<{
    modelValue?: string;
    /**
     * 结构化正文（编辑器文档 JSON）。有它就以此为准，Markdown 只作为检索/导出的投影，
     * 从而避免 Markdown 往返造成「编辑时和发布后不一致」。
     */
    docJson?: Record<string, unknown> | null;
    /**
     * 结构化实时协同（y-prosemirror）：传入即以此 Y.XmlFragment 为权威文档，
     * 双向实时同步；Markdown 降级为纯投影（本组件只发不收）。
     * 为 null 时走旧的「docJson 权威 + Markdown 往返」路径（离线/普通模式）。
     */
    collabFragment?: Y.XmlFragment | null;
    /** collabFragment 非空且 fragment 为空时，是否由本端负责播种初始内容 */
    seedAllowed?: boolean;
    /** 文档兜底字体（pageConfig.font）：无选区时顶部下拉修改的就是它 */
    docFont?: string;
    /** 文档兜底对齐（pageConfig.align）：left/center/right/justify，空＝默认左对齐 */
    docAlign?: string;
    placeholder?: string;
    /**
     * 评论锚点列表（正文红虚线标记）。协同模式下存 Yjs 相对位置编码，
     * 文本随协同编辑漂移时标记自动跟随。
     */
    commentAnchors?: { id: string; quote: string; anchorJson: string }[];
    /** 评论栏是否可用（可用时选区气泡才显示「评论」按钮） */
    commentsEnabled?: boolean;
    /**
     * 飞书式插入流（阅读页的万能文档用）：不显示常驻工具栏，
     * 改为「悬停某一段行首出现 + / 空段落输入『/』」唤出的插入面板；
     * 行内格式（粗斜体/行内码/链接/字体/对齐）走选中文字时的浮动气泡。
     */
    insertFlow?: boolean;
    /**
     * 协同块编辑器（共享在线文档）：结构化 doc 是权威、Markdown 只是投影。
     * 同步完成前 collabFragment 仍为 null，此标记防止 reconcile 把 Markdown
     * 回灌成权威、反向覆盖 pageConfig.doc（会毁掉已存的结构化正文）。
     */
    collabEditor?: boolean;
    uploadImage?: (file: File, onProgress?: (percent: number) => void) => Promise<{ url: string; alt?: string }>;
    /**
     * 富内容嵌入块的上传实现（由宿主注入，组件库不反向依赖 app 的 api）：
     * ppt 会走服务端转 PDF，html 走受控通道，其余走通用文件上传。
     */
    uploadEmbed?: (
      file: File,
      kind: EmbedKind,
      onProgress?: (percent: number) => void
    ) => Promise<{ fileId: string; srcFileId: string; name: string; size: number; warning?: string }>;
    /** 只读渲染（查看页）：隐藏工具栏、禁用编辑与上传，节点内的嵌入块仍可交互 */
    readonly?: boolean;
    /** 公共词库词条：编辑器用装饰（decoration）标注，不改文档内容，编辑态/只读态都安全 */
    glossaryTerms?: GlossaryHighlightTerm[] | null;
    /** 流程图嵌入块的 nodeView（由 app 注入平台完整流程图编辑器；不传则静态渲染） */
    diagramNodeView?: Component;
    /**
     * 开启 PDF 嵌入块的「按页评论」入口（评论当页按钮 / 翻页上报 / goEmbedPage）。
     * 默认关闭：编辑页不传即完全不生效，查看页按需打开。
     */
    embedPageComments?: boolean;
  }>(),
  { modelValue: '', docJson: null, collabFragment: null, seedAllowed: false, docFont: '', docAlign: '', placeholder: '开始输入，或粘贴 Markdown…', commentAnchors: () => [], commentsEnabled: false, collabEditor: false, embedPageComments: false }
);

const emit = defineEmits<{
  'update:modelValue': [value: string];
  'update:docJson': [value: Record<string, unknown>];
  'update:docFont': [value: string];
  'update:docAlign': [value: string];
  /** 气泡「评论」：把当前选区（文本 + Yjs 锚点编码）交给评论栏 */
  comment: [payload: { text: string; anchorJson: string }];
  /** 点击正文里的评论锚点标记 */
  anchorClick: [annotationId: string];
  /** 嵌入块右键「评论这块内容」：交给宿主打开评论输入（锚点=块 id） */
  embedComment: [payload: { blockId: string; blockName: string; kind: string }];
  /** PDF 嵌入块「评论当页」：把块 + 当前页码交给宿主发起页级评论 */
  embedPageComment: [payload: { blockId: string; blockName: string; kind: string; page: number }];
  /** PDF 嵌入块翻页：宿主据此切换页级评论卡的归属页 */
  embedPageChange: [payload: { blockId: string; page: number }];
}>();
const lowlight = createLowlight(common);

onMounted(() => {
  // 「插入」下拉 / 选区气泡：点击工具栏或其他区域时收起（捕获阶段，先于编辑器内部处理）
  document.addEventListener('pointerdown', onGlobalPointerDown, true);
  document.addEventListener('keydown', onGlobalKeydown);
  // 插入流：点面板外收起「/」唤出的插入面板；滚动时让「+」跟着段落走
  document.addEventListener('pointerdown', onWindowPointerDownForInsert);
  window.addEventListener('scroll', refreshPlusPosition, true);
});
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onGlobalPointerDown, true);
  document.removeEventListener('keydown', onGlobalKeydown);
  document.removeEventListener('pointerdown', onWindowPointerDownForInsert);
  window.removeEventListener('scroll', refreshPlusPosition, true);
});
const root = ref<HTMLElement | null>(null);
const composing = ref(false);
const dirtyDuringComposition = ref(false);
const pendingExternal = ref<string | null>(null);
const applyingExternal = ref(false);
/** 本地最后一次 emit 的 Markdown：用于识别父级把同一份内容写回的回声，避免覆盖更新的本地输入 */
let lastEmitted: string | null = null;
/** 本地最后一次回写给父级的 docJson 引用：识别父级回灌的回声（引用相同直接跳过 reconcile） */
let lastEmittedDocJson: Record<string, unknown> | null = null;
/** Markdown 往返比较忽略尾随空白：htmlToMarkdown 的输出以 \n 结尾而服务端正文往往没有，
 * 严格相等比较会让「docJson 回灌 → reconcile → applyExternal → 再回灌」无限循环（页面冻结） */
function sameMarkdown(a: string, b: string): boolean {
  return a.replace(/\s+$/, '') === b.replace(/\s+$/, '');
}
const toolbar = ref<HTMLElement | null>(null);
const canvasRef = ref<HTMLElement | null>(null);
  const bubbleVisible = ref(false);
  const bubbleStyle = ref<Record<string, string>>({});
  /** 选区是否带链接标记：气泡里据此显示「取消链接」 */
  const bubbleUnlinkable = ref(false);
const inTable = ref(false);
const fullscreen = ref(false);
const language = ref('plaintext');
const videoDialogOpen = ref(false);

/* ---------- 图片：粘贴 / 拖入 / 选图 → 上传（带百分比进度）→ 插到记下的位置 ---------- */
const uploading = ref(false);
const uploadPercent = ref(0);
const uploadError = ref('');
const imageInput = ref<HTMLInputElement | null>(null);
/** 发起上传时就记下插入点：上传耗时里用户可能点了别处，不能插到新光标处 */
let pendingPos: number | null = null;
let insertPos: number | null = null;

/** 从剪贴板/拖拽数据里挑出图片文件（截图、复制的图都是 file 类型） */
function imagesFrom(data: DataTransfer | null): File[] {
  if (!data) return [];
  const files: File[] = [];
  const items = data.items;
  if (items) {
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.kind !== 'file' || !item.type.startsWith('image/')) continue;
      const file = item.getAsFile();
      if (file) files.push(file);
    }
  }
  if (!files.length && data.files) {
    for (let i = 0; i < data.files.length; i += 1) {
      const file = data.files[i];
      if (file.type.startsWith('image/')) files.push(file);
    }
  }
  return files;
}

function markdownToHtml(value: string) {
  /*
   * 空文档直接给一个纯空段落。
   * markdownToEditableHtml('') 给的是 '<p><br></p>'——那个 <br> 会在编辑器里
   * 多撑出一行，新建文档时光标上方就凭空多了一个空行，看上去像
   * 「默认被插入了一个换行符」。那个 <br> 是给 contenteditable 用的
   * （保证空段落有高度），Tiptap 不需要，它自己会补 trailing break。
   */
  if (!value || !value.trim()) return '<p></p>';
  return markdownToEditableHtml(value);
}



/** 结构化正文 → 编辑器初始文档；协同模式优先取 fragment，没有结构化正文时退回 Markdown */
function initialContent(): string | Record<string, unknown> | undefined {
  if (props.collabFragment) {
    // ySyncPlugin 不负责首帧渲染：fragment 已有内容时先转成 PM JSON 作为初始文档，
    // 之后的增量由插件双向同步。空 fragment 返回 undefined（空编辑器），等待播种。
    if (props.collabFragment.length > 0) {
      return yXmlFragmentToProsemirrorJSON(props.collabFragment) as Record<string, unknown>;
    }
    return undefined;
  }
  const doc = props.docJson;
  if (doc && typeof doc === 'object' && Array.isArray((doc as { content?: unknown }).content)) {
    // 深拷贝，避免直接持有父级响应式对象；缺顶层 type:doc 时归一化（否则静默渲染成空白）
    const copy = JSON.parse(JSON.stringify(doc)) as Record<string, unknown>;
    return normalizeDocJson(copy);
  }
  return markdownToHtml(props.modelValue);
}

/**
 * 新输入回落到文档兜底字体：清除贴边残留的行内字体 stored mark。
 * 仅当光标严格处于覆盖区间内部（两侧都是同档位覆盖）时保留跟随覆盖；
 * 在覆盖段末尾/边缘继续输入时回落到兜底（pageConfig.font 经 CSS 生效）。
 */
const fallbackDocFontExtension = Extension.create({
  name: 'fallbackDocFont',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        appendTransaction: (transactions, _oldState, newState) => {
          if (!transactions.some((t) => t.selectionSet || t.docChanged)) return null;
          if (!newState.selection.empty) return null;
          const posMarks = newState.selection.$from.marks();
          const inline = posMarks.find((m) => m.type.name === 'inlineFont');
          if (!inline) return null;
          const same = (node: { marks: readonly { type: { name: string }; attrs: { font?: unknown } }[] } | null) =>
            Boolean(node?.marks.some((m) => m.type.name === 'inlineFont' && m.attrs.font === inline.attrs.font));
          const before = newState.selection.$from.nodeBefore;
          const after = newState.selection.$from.nodeAfter;
          if (same(before) && same(after)) return null; // 覆盖区间内部：跟随覆盖字体
          const tr = newState.tr;
          tr.storedMarks = posMarks.filter((m) => m.type.name !== 'inlineFont');
          return tr;
        },
      }),
    ];
  },
});

/**
 * 结构化协同插件：PM 文档 ↔ Y.XmlFragment 双向绑定 + Yjs 撤销/重做。
 * ySync 与 yUndo 必须在同一个扩展里、且 ySync 在前：
 * Tiptap 会对扩展数组做 reverse 再排序（同优先级保持反转后顺序），
 * 拆成两个扩展会让 yUndo 先于 ySync 初始化，其 init 里
 * ySyncPluginKey.getState(state) 拿到 undefined 而崩溃（编辑器无法创建）。
 */
const yCollabExtension = Extension.create({
  name: 'yCollab',
  addProseMirrorPlugins() {
    // 组件以 fragment 出现/消失为 key 重建：setup 时 props.collabFragment 已定
    if (!props.collabFragment) return [];
    return [ySyncPlugin(props.collabFragment), yUndoPlugin()];
  },
  addKeyboardShortcuts() {
    return {
      'Mod-z': () => undoCommand(this.editor.view.state, this.editor.view.dispatch) as boolean,
      'Shift-Mod-z': () => redoCommand(this.editor.view.state, this.editor.view.dispatch) as boolean,
      'Mod-y': () => redoCommand(this.editor.view.state, this.editor.view.dispatch) as boolean,
    };
  },
});

/* ---------- 评论锚点：Yjs 相对位置编码 ↔ PM 位置，正文红虚线 decoration ---------- */

interface CommentAnchorInput {
  id: string;
  quote: string;
  anchorJson: string;
}

const commentAnchorPluginKey = new PluginKey<CommentAnchorPluginState>('commentAnchors');
const glossaryPluginKey = new PluginKey('glossaryHighlight');

/**
 * 术语高亮装饰：只加「装饰」，不写进文档 —— 编辑态下不会污染内容，
 * 只读态（万能文档阅读页）与协同编辑都适用。
 * 重复策略与阅读端 DOM 高亮共用：同一块内同词只标一次、全篇最多 3 次。
 */
/**
 * 装饰只在 ProseMirror 事务里重算：词条是异步加载的，到位后必须主动
 * 派发一个空事务，否则第一次渲染算出的空装饰会一直挂着。
 */
watch(
  () => props.glossaryTerms,
  () => {
    const view = editor.value?.view;
    if (!view || view.isDestroyed) return;
    view.dispatch(view.state.tr.setMeta('addToHistory', false));
  }
);

const GlossaryHighlight = Extension.create({
  name: 'glossaryHighlight',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: glossaryPluginKey,
        props: {
          decorations(state) {
            const terms = props.glossaryTerms;
            if (!terms?.length) return DecorationSet.empty;
            const glossary = compileGlossaryTerms(terms);
            if (!glossary.byFirst.size) return DecorationSet.empty;
            // 全篇共用一张「已标注次数」总账；块内集合逐块重建（同词块内只标一次）
            const totals = new Map<string, number>();
            const decos: Decoration[] = [];
            state.doc.forEach((block, offset) => {
              const blockState = createHighlightState();
              blockState.totalById = totals;
              block.descendants((node, pos) => {
                if (!node.isText || !node.text) return;
                const from = offset + 1 + pos;
                for (const match of pickAllowedMatches(node.text, glossary, blockState)) {
                  decos.push(
                    Decoration.inline(from + match.start, from + match.end, {
                      class: GLOSSARY_SPAN_CLASS,
                      [GLOSSARY_ID_ATTR]: match.id,
                    })
                  );
                }
              });
            });
            return decos.length ? DecorationSet.create(state.doc, decos) : DecorationSet.empty;
          },
        },
      }),
    ];
  },
});
interface CommentAnchorPluginState {
  anchors: CommentAnchorInput[];
  /** 正在查看的锚点（点击评论卡跳转后短暂强调） */
  activeId: string;
}

function anchorBytesToB64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin);
}
function anchorB64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
/** anchorJson（{a,h} base64 相对位置）→ 解码后的两端编码；坏数据返回 null */
function decodeAnchorPayload(anchorJson: string): { a: Uint8Array; h: Uint8Array } | null {
  try {
    const parsed = JSON.parse(anchorJson) as { a?: unknown; h?: unknown };
    if (typeof parsed.a !== 'string' || typeof parsed.h !== 'string') return null;
    return { a: anchorB64ToBytes(parsed.a), h: anchorB64ToBytes(parsed.h) };
  } catch {
    return null;
  }
}

/**
 * 评论锚点 decoration：每次视图更新都从相对位置重新解析（协同编辑漂移自动跟随）。
 * 引用文本对不上（内容被改）时切换为灰色点线并标记 drift，由评论卡展示「原文已修改」。
 */
const commentAnchorExtension = Extension.create({
  name: 'commentAnchors',
  addProseMirrorPlugins() {
    if (!props.collabFragment) return [];
    return [
      new Plugin<CommentAnchorPluginState>({
        key: commentAnchorPluginKey,
        state: {
          init: () => ({ anchors: [], activeId: '' }),
          apply(tr, value) {
            const meta = tr.getMeta(commentAnchorPluginKey) as
              | { anchors?: CommentAnchorInput[]; activeId?: string }
              | undefined;
            if (meta) {
              return {
                anchors: meta.anchors ?? value.anchors,
                activeId: meta.activeId ?? value.activeId,
              };
            }
            return value;
          },
        },
        props: {
          decorations(state) {
            const pluginState = commentAnchorPluginKey.getState(state);
            const anchors = pluginState?.anchors ?? [];
            const fragment = props.collabFragment;
            const ydoc = fragment?.doc ?? null;
            if (!fragment || !ydoc || !anchors.length) return DecorationSet.empty;
            const yState = ySyncPluginKey.getState(state);
            const mapping = yState?.binding?.mapping ?? null;
            if (!mapping) return DecorationSet.empty;
            const decos: Decoration[] = [];
            for (const anchor of anchors) {
              let from = -1;
              let to = -1;
              const payload = decodeAnchorPayload(anchor.anchorJson);
              if (payload) {
                try {
                  const fromRaw = relativePositionToAbsolutePosition(
                    ydoc,
                    fragment,
                    Y.decodeRelativePosition(payload.a),
                    mapping
                  );
                  const toRaw = relativePositionToAbsolutePosition(
                    ydoc,
                    fragment,
                    Y.decodeRelativePosition(payload.h),
                    mapping
                  );
                  if (fromRaw != null && toRaw != null) {
                    from = Math.min(fromRaw, toRaw);
                    to = Math.max(fromRaw, toRaw);
                  }
                } catch {
                  /* 相对位置失效（文档被重建等）：回退到 quote 文本搜索 */
                }
              }
              // 查看态创建的锚点没有 anchorJson（或已失效）：用 quote 文本搜索兜底
              if (from < 0) {
                const located = locateQuote(state.doc, anchor.quote);
                if (!located) continue;
                from = located.from;
                to = located.to;
              }
              if (to <= from) continue;
              const text = state.doc.textBetween(from, to, '\n');
              const drift = text.replace(/\s+/g, '') !== anchor.quote.replace(/\s+/g, '');
              decos.push(
                Decoration.inline(
                  from,
                  to,
                  {
                    class: `sl-anno-anchor${drift ? ' sl-anno-anchor--drift' : ''}${
                      anchor.id === pluginState?.activeId ? ' sl-anno-anchor--active' : ''
                    }`,
                    'data-comment-anchor': anchor.id,
                  },
                  { id: anchor.id }
                )
              );
            }
            return decos.length ? DecorationSet.create(state.doc, decos) : DecorationSet.empty;
          },
        },
      }),
    ];
  },
});

function htmlToMarkdown() {
  const host = document.createElement('div');
  host.innerHTML = editor.value?.getHTML() ?? '';
  return editableHtmlToMarkdown(host);
}

/* ---------- PDF 嵌入块的按页评论（embedPageComments 开启时才启用） ---------- */
/** 块 id → 翻页接口（nodeView 挂载登记、卸载注销）；goEmbedPage 据此翻页 */
const embedViewers = new Map<string, { go: (page: number) => void }>();
function onEmbedPageComment(payload: { blockId: string; blockName: string; kind: string; page: number }) {
  emit('embedPageComment', payload);
}
function goEmbedPage(blockId: string, page: number): boolean {
  const viewer = embedViewers.get(blockId);
  if (!viewer) return false;
  viewer.go(page);
  return true;
}

const editor = useEditor({
  content: initialContent(),
  // 只读模式：查看页渲染万能文档时复用同一套 schema 与 nodeView（PDF 翻页等照常可用），
  // 但不可编辑 —— 独立渲染器（SlDocViewer）拿不到 Vue nodeView 的组件上下文。
  editable: !props.readonly,
  extensions: [
    // 结构化协同模式下用 yUndoPlugin 管撤销，关闭本地 undoRedo（会跨远端操作误撤销）
    // link 由下方显式注册（StarterKit v3 已内置 Link，这里必须关掉，否则重复注册：
    // 控制台会刷 Duplicate extension names found: ['link']，链接标记行为也会异常）
    StarterKit.configure({ codeBlock: false, undoRedo: props.collabFragment ? false : undefined, link: false }),
    fallbackDocFontExtension,
    yCollabExtension,
    commentAnchorExtension,
    GlossaryHighlight,
    Link.configure({ openOnClick: true, autolink: true, linkOnPaste: true }),
    Placeholder.configure({ placeholder: props.placeholder }),
    InlineFontMark,
    InlineAlignMark,
    VideoEmbed,
    RichEmbed.configure({
      // 评论入口只在「有评论栏」的页面出现（查看页）：编辑页没有评论栏，
      // 传 undefined 后 nodeView 里也不会渲染「评论」项。
      onComment: props.commentsEnabled
        ? (attrs, blockId) => {
        emit('embedComment', {
          blockId,
          blockName: attrs.name || '嵌入内容',
          kind: attrs.kind,
        });
          }
        : undefined,
      // 按页评论：仅在 embedPageComments 开启时接通（编辑页不传即零波及）
      onCommentPage: props.embedPageComments
        ? (attrs, blockId, page) =>
            onEmbedPageComment({ blockId, blockName: attrs.name || '嵌入内容', kind: attrs.kind, page })
        : undefined,
      onPageChange: props.embedPageComments
        ? (blockId, page) => emit('embedPageChange', { blockId, page })
        : undefined,
      registerViewer: props.embedPageComments
        ? (blockId, api) => {
            embedViewers.set(blockId, api);
          }
        : undefined,
      unregisterViewer: props.embedPageComments
        ? (blockId) => {
            embedViewers.delete(blockId);
          }
        : undefined,
    }),
    DiagramEmbed.configure({
      nodeViewComponent: props.diagramNodeView,
      onComment: props.commentsEnabled
        ? ({ name, blockId }) => emit('embedComment', { blockId, blockName: name, kind: 'diagram' })
        : undefined,
    }),
    // 图片：粘贴/拖入/选图后上传，节点里只存 URL；EmbedImage（= 官方 Image + caption
    // 属性 + 评论 nodeView）同时支持图注与「右键 → 评论这张图片」。
    EmbedImage.configure({
      inline: false,
      allowBase64: false,
      onComment: props.commentsEnabled
        ? ({ name, blockId }) => emit('embedComment', { blockId, blockName: name, kind: 'image' })
        : undefined,
    }),
    // allowTableNodeSelection：让整张表可以被选中（点表格边缘或全选单元格后），
    // 这样 Backspace/Delete 才有机会删掉整表——表格是容器节点，
    // 不开这一项时选区永远落在单元格里，删除键只能删字符，表格看上去「删不掉」。
    CaptionTable.configure({ resizable: true, allowTableNodeSelection: true }),
    TableRow,
    TableHeader,
    TableCell,
    CodeBlockLowlight.configure({ lowlight, defaultLanguage: 'plaintext' }),
    // 图注 / 表注 / 视频注的编辑器内显示（widget 装饰，见 caption-widgets.ts 的说明）
    CaptionWidgets,
  ],
  editorProps: {
    attributes: {
      class: 'sl-block__content',
      spellcheck: 'false',
      role: 'textbox',
      'aria-multiline': 'true',
    },
    handleKeyDown(view, event) {
      const instance = editor.value;
      if (!instance?.isActive('table')) return false;
      // Ctrl+Enter＝单元格内换行
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        instance.chain().focus().setHardBreak().run();
        return true;
      }
      // 回车：下面还有行就进下一行同一列；已经是最后一行才另起正文
      if (event.key === 'Enter' && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        enterNextRowOrParagraph();
        return true;
      }
      // 删除键：选中整张表时删掉整表；否则不拦，交给默认行为只删单元格里的字符
      if (event.key === 'Backspace' || event.key === 'Delete') {
        const { selection } = instance.state;
        if (selection instanceof NodeSelection && selection.node.type.name === 'table') {
          instance.chain().focus().deleteTable().run();
          emitCommitted();
          void nextTick(refreshTableAdd);
          return true;
        }
      }
      return false;
    },
    handlePaste(view, event) {
      // 流程图的结构化数据（自定义 MIME）不要当文本插进正文：
      // 交给「最近交互过的那张流程图」去粘贴节点，与平台流程图的 Ctrl+C/V 体验一致。
      const diagramData =
        event.clipboardData?.getData('application/x-iwiki-diagram-nodes') ||
        (/^\{"type":"iwiki-diagram-nodes"/.test(event.clipboardData?.getData('text/plain') ?? '')
          ? (event.clipboardData?.getData('text/plain') ?? '')
          : '');
      if (diagramData) {
        let hasDiagram = false;
        view.state.doc.descendants((node) => {
          if (node.type.name === 'diagramEmbed') hasDiagram = true;
          return !hasDiagram;
        });
        // 正文里没有流程图块时不拦，避免内容凭空消失
        if (hasDiagram) {
          event.preventDefault();
          window.dispatchEvent(new CustomEvent('iwiki:diagram-paste', { detail: diagramData }));
          return true;
        }
      }
      // 剪贴板里带 ppt/pdf/html 文件时，走富内容嵌入流程
      const embedFiles = embedFilesFrom(event.clipboardData);
      if (embedFiles.length) {
        event.preventDefault();
        pendingPos = view.state.selection.from;
        for (const item of embedFiles) void startEmbedUpload(item.file, item.kind);
        return true;
      }
      // 剪贴板里有图片（截图、复制的图）就走上传，别让浏览器把二进制塞进正文
      const images = imagesFrom(event.clipboardData);
      if (images.length) {
        event.preventDefault();
        pendingPos = view.state.selection.from;
        void uploadImages(images);
        return true;
      }
      const text = event.clipboardData?.getData('text/plain') ?? '';
      if (!text || (!text.includes('\n') && !/^\s*#{1,6}\s/.test(text))) return false;
      event.preventDefault();
      view.dispatch(view.state.tr.insertText(text));
      return true;
    },
    handleDrop(view, event) {
      const embedFiles = embedFilesFrom((event as DragEvent).dataTransfer);
      if (embedFiles.length) {
        event.preventDefault();
        const pos = view.posAtCoords({ left: (event as DragEvent).clientX, top: (event as DragEvent).clientY });
        pendingPos = pos?.pos ?? view.state.selection.from;
        for (const item of embedFiles) void startEmbedUpload(item.file, item.kind);
        return true;
      }
      const images = imagesFrom((event as DragEvent).dataTransfer);
      if (!images.length) return false;
      event.preventDefault();
      const at = view.posAtCoords({ left: (event as DragEvent).clientX, top: (event as DragEvent).clientY });
      pendingPos = at?.pos ?? view.state.selection.from;
      void uploadImages(images);
      return true;
    },
  },
  onUpdate({ editor: instance, transaction }: EditorEvents['update']) {
    refreshTableAdd();
    // 结构化协同：远端 yjs op（isChangeOrigin）不投影 Markdown——由发起输入的那一端
    // 投影一次即可，两端都投影会在 CRDT 里产生重复文本。
    if (props.collabFragment && transaction.getMeta(ySyncPluginKey)?.isChangeOrigin) return;
    if (applyingExternal.value) return;
    if (composing.value) {
      dirtyDuringComposition.value = true;
      return;
    }
    const md = htmlToMarkdown();
    lastEmitted = md;
    emit('update:modelValue', md);
    // 结构化正文同样是权威存储：节点内部的编辑器（流程图、PDF 等）改的是 attrs，
    // 不走工具栏，普通打字也不会经过 emitCommitted —— 这里补发一次节流 docJson
    // （失焦/卸载时 flushDocJsonCommit 立即补齐），
    // 否则「发布后查看页的流程图是空的」（doc 里没带上节点数据）。
    if (!props.collabFragment) {
      scheduleDocJsonCommit();
    }
    updateBubble();
  },
  onSelectionUpdate: () => {
    updateBubble();
    refreshTableAdd();
  },
  // 失焦时补齐：点击「发布」不一定经过 IME 结束，节流窗口内的改动不能丢
  onBlur: () => {
    flushDocJsonCommit();
  },
});

/* ---------- 评论锚点：编码 / 解析 / 滚动定位 ---------- */

/** 锚点列表变化 → 推给插件重建 decoration */
watch(
  () => props.commentAnchors,
  (list) => {
    const instance = editor.value;
    if (!instance || instance.isDestroyed) return;
    instance.view.dispatch(
      instance.state.tr.setMeta(commentAnchorPluginKey, { anchors: list ?? [] })
    );
  },
  { immediate: true, deep: true }
);

/** 取 y-sync binding 的 PM↔Y 映射（y-prosemirror 1.3+ 的 state.mapping 在 binding 里） */
type ProsemirrorMapping = Map<Y.AbstractType<unknown>, import('prosemirror-model').Node | import('prosemirror-model').Node[]>;
function ySyncMapping(instance: NonNullable<typeof editor.value>): ProsemirrorMapping | null {
  const yState = ySyncPluginKey.getState(instance.state);
  return (yState?.binding?.mapping as ProsemirrorMapping | undefined) ?? null;
}

/** 把选区编码成评论锚点（Yjs 相对位置 base64 对）；非协同模式返回空串 */
function encodeSelectionAnchor(instance: NonNullable<typeof editor.value>): string {
  const fragment = props.collabFragment;
  if (!fragment || !fragment.doc) return '';
  const mapping = ySyncMapping(instance);
  if (!mapping) {
    (window as unknown as { __encodeErr?: string }).__encodeErr = 'no mapping';
    return '';
  }
  try {
    const { from, to } = instance.state.selection;
    const a = absolutePositionToRelativePosition(from, fragment, mapping);
    const h = absolutePositionToRelativePosition(to, fragment, mapping);
    return JSON.stringify({
      a: anchorBytesToB64(Y.encodeRelativePosition(a)),
      h: anchorBytesToB64(Y.encodeRelativePosition(h)),
    });
  } catch (e) {
    (window as unknown as { __encodeErr?: string }).__encodeErr = `throw: ${e instanceof Error ? e.message : String(e)}`;
    return '';
  }
}

/** 气泡「评论」：当前选区文本 + 锚点编码交给评论栏 */
function emitCommentSelection() {
  const instance = editor.value;
  if (!instance || instance.isDestroyed) return;
  const { from, to } = instance.state.selection;
  if (to <= from) return;
  const text = instance.state.doc.textBetween(from, to, '\n');
  const anchorJson = encodeSelectionAnchor(instance);
  bubbleVisible.value = false;
  emit('comment', { text, anchorJson });
}

/** 在文档文本里搜索 quote（查看态创建的锚点没有 Yjs 编码时的兜底定位）。
 *  先按原样在单个文本节点内匹配（快路径）；失败后做忽略空白的跨节点匹配——
 *  跨段落/跨行内标记选中的 quote 带着序列化出来的换行，单节点 indexOf 永远匹配不上。 */
function locateQuote(doc: NonNullable<typeof editor.value>['state']['doc'], quote: string): { from: number; to: number } | null {
  if (!quote) return null;
  let result: { from: number; to: number } | null = null;
  doc.descendants((node, pos) => {
    if (result || !node.isText || !node.text) return;
    const idx = node.text.indexOf(quote);
    if (idx >= 0) result = { from: pos + idx, to: pos + idx + quote.length };
  });
  if (result) return result;
  const compactQuote = quote.replace(/\s+/g, '');
  if (!compactQuote) return null;
  let compact = '';
  const positions: number[] = [];
  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;
    for (let i = 0; i < node.text.length; i += 1) {
      if (/\s/.test(node.text[i]!)) continue;
      compact += node.text[i];
      positions.push(pos + i);
    }
  });
  const idx = compact.indexOf(compactQuote);
  if (idx < 0) return null;
  return { from: positions[idx]!, to: positions[idx + compactQuote.length - 1]! + 1 };
}

/** 解析锚点 → 当前文档位置与该处文本（text 与引用不符即「原文已修改」）。
 *  anchorJson 缺失/失效时用 quote 文本搜索兜底。 */
function resolveAnchor(anchorJson: string, quote?: string): { from: number; to: number; text: string } | null {
  const instance = editor.value;
  const fragment = props.collabFragment;
  if (!instance || instance.isDestroyed || !fragment || !fragment.doc) return null;
  let from = -1;
  let to = -1;
  const payload = decodeAnchorPayload(anchorJson);
  if (payload) {
    const mapping = ySyncMapping(instance);
    if (mapping) {
      try {
        const fromRaw = relativePositionToAbsolutePosition(
          fragment.doc,
          fragment,
          Y.decodeRelativePosition(payload.a),
          mapping
        );
        const toRaw = relativePositionToAbsolutePosition(
          fragment.doc,
          fragment,
          Y.decodeRelativePosition(payload.h),
          mapping
        );
        if (fromRaw != null && toRaw != null) {
          from = Math.min(fromRaw, toRaw);
          to = Math.max(fromRaw, toRaw);
        }
      } catch {
        /* 回退到 quote 搜索 */
      }
    }
  }
  if (from < 0) {
    const located = locateQuote(instance.state.doc, quote ?? '');
    if (!located) return null;
    from = located.from;
    to = located.to;
  }
  if (to <= from) return null;
  return { from, to, text: instance.state.doc.textBetween(from, to, '\n') };
}

/** 滚动正文使锚点可见（编辑器内部滚动容器，不带动外层页面） */
function scrollToAnchor(anchorJson: string, quote?: string): boolean {
  const instance = editor.value;
  const resolved = resolveAnchor(anchorJson, quote);
  const canvas = root.value?.querySelector('.sl-block__canvas');
  if (!instance || !resolved || !canvas) return false;
  try {
    const domAt = instance.view.domAtPos(resolved.from);
    const el =
      domAt.node instanceof Element
        ? domAt.node
        : (domAt.node.parentElement ?? null);
    if (!el) return false;
    const hostRect = canvas.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    const target = canvas.scrollTop + elRect.top - hostRect.top - hostRect.height / 2;
    canvas.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
    return true;
  } catch {
    return false;
  }
}

/** 短暂强调某个锚点（点评论卡跳转后） */
function flashAnchor(annotationId: string) {
  const instance = editor.value;
  if (!instance || instance.isDestroyed) return;
  instance.view.dispatch(
    instance.state.tr.setMeta(commentAnchorPluginKey, { activeId: annotationId })
  );
  window.setTimeout(() => {
    const live = editor.value;
    if (!live || live.isDestroyed) return;
    live.view.dispatch(live.state.tr.setMeta(commentAnchorPluginKey, { activeId: '' }));
  }, 2200);
}

/** 锚点当前的视口矩形（scrollspy 判断「评论锚点是否在屏幕中线附近」） */
function getAnchorRect(anchorJson: string, quote?: string): DOMRect | null {
  const instance = editor.value;
  if (!instance || instance.isDestroyed) return null;

  // 块级锚点（万能文档的嵌入块评论 / PDF 按页评论）：按块 id 找 nodeView DOM 取位置
  try {
    const parsed = JSON.parse(anchorJson) as { kind?: string; blockId?: string };
    if (parsed && (parsed.kind === 'block' || parsed.kind === 'embed-page') && parsed.blockId) {
      const el = root.value?.querySelector<HTMLElement>(
        `[data-embed-block=${CSS.escape(parsed.blockId)}]`
      );
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return new DOMRect(r.left, r.top, r.width, r.height);
    }
  } catch {
    /* 非 JSON 锚点走文本路径 */
  }

  const resolved = resolveAnchor(anchorJson, quote);
  if (!resolved) return null;
  try {
    const a = instance.view.coordsAtPos(resolved.from);
    const b = instance.view.coordsAtPos(resolved.to);
    const left = Math.min(a.left, b.left);
    const top = Math.min(a.top, b.top);
    return new DOMRect(
      left,
      top,
      Math.max(a.right, b.right) - left,
      Math.max(a.bottom, b.bottom) - top
    );
  } catch {
    return null;
  }
}

/** 点击正文里的锚点标记 → 选中该段文字（冒出编辑器气泡）并通知父级定位评论卡 */
function onCanvasClick(event: MouseEvent) {
  const mark = (event.target as HTMLElement | null)?.closest?.('[data-comment-anchor]') as
    | HTMLElement
    | null;
  const id = mark?.getAttribute('data-comment-anchor');
  if (!id) return;
  const instance = editor.value;
  const anchor = (props.commentAnchors ?? []).find((item) => item.id === id);
  if (instance && anchor) {
    const resolved = resolveAnchor(anchor.anchorJson, anchor.quote);
    if (resolved) {
      // 选中该段：selectionchange 让编辑器气泡出现（气泡里可继续评论/加粗等）
      instance.commands.setTextSelection({ from: resolved.from, to: resolved.to });
    }
  }
  emit('anchorClick', id);
}

onBeforeUnmount(() => {
  flushDocJsonCommit();
});

/* ---------- 图注 / 表注 ---------- */
/** 当前图注绑定的对象：图片或表格（null 表示未绑定，输入框不出现）。
 *  绑定采用「驻留」模式：点选图片/表格时绑定并保持，直到点击其他位置或图片被删。
 *  原因：浏览器会把 contenteditable=false 图片的原生选中改写成光标，选区状态天然
 *  抖动——按选区实时推导图注框可见性会让它闪现即逝。 */
const captionTarget = ref<'image' | 'table' | null>(null);
const captionDraft = ref('');
/** 图注绑定图片的锚点（位置 + src：用于写入图注与判断图片是否还在） */
let captionAnchor: { pos: number; src: string; doc: unknown } | null = null;

/** 选中图片 / 表格时绑定图注并回填输入框；未选中时保持现状（驻留不收起） */
function syncCaptionDraft() {
  const instance = editor.value;
  if (!instance || instance.isDestroyed) {
    captionTarget.value = null;
    captionAnchor = null;
    return;
  }
  // 绑定了图片且文档发生过变化：确认图片还在（被删除则收起）
  if (captionTarget.value === 'image' && captionAnchor && instance.state.doc !== captionAnchor.doc) {
    let exists = false;
    instance.state.doc.descendants((n) => {
      if (exists) return false;
      if (n.type.name === 'image' && String(n.attrs.src ?? '') === captionAnchor!.src) {
        exists = true;
        return false;
      }
      return true;
    });
    if (!exists) {
      captionTarget.value = null;
      captionAnchor = null;
      return;
    }
    captionAnchor.doc = instance.state.doc;
  }
  const spanned = spannedAtomNode();
  if (spanned && spanned.node.type.name === 'image') {
    captionTarget.value = 'image';
    captionAnchor = { pos: spanned.from, src: String(spanned.node.attrs.src ?? ''), doc: instance.state.doc };
    captionDraft.value = captionOf(spanned.node.attrs);
    return;
  }
  if (instance.isActive('image')) {
    captionTarget.value = 'image';
    captionAnchor = { pos: instance.state.selection.from, src: String(instance.getAttributes('image').src ?? ''), doc: instance.state.doc };
    captionDraft.value = captionOf(instance.getAttributes('image'));
    return;
  }
  if (instance.isActive('table')) {
    captionTarget.value = 'table';
    captionDraft.value = captionOf(instance.getAttributes('table'));
  }
}

/** 图注驻留期间的收起：点击图片与图注输入框以外的地方 */
function dismissCaptionOnPointerDown(event: PointerEvent) {
  if (!captionTarget.value) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest('.sl-image')) return;
  if (target?.closest('.sl-block__caption')) return;
  captionTarget.value = null;
  captionAnchor = null;
}
onMounted(() => document.addEventListener('pointerdown', dismissCaptionOnPointerDown, true));
onBeforeUnmount(() => document.removeEventListener('pointerdown', dismissCaptionOnPointerDown, true));

function applyCaption() {
  const target = captionTarget.value;
  if (!target) return;
  const value = captionDraft.value.trim();
  run(() => {
    const chain = editor.value?.chain().focus();
    if (!chain) return false;
    // 图片块按绑定锚点写入：跨节点文本选区下 updateAttributes 找不到目标节点，先显式选中
    if (target === 'image' && captionAnchor) {
      const nodeAt = editor.value!.state.doc.nodeAt(captionAnchor.pos);
      if (nodeAt?.type.name === 'image' && String(nodeAt.attrs.src ?? '') === captionAnchor.src) {
        return chain.setNodeSelection(captionAnchor.pos)
          .updateAttributes('image', { caption: value || null }).run() ?? false;
      }
    }
    return chain.updateAttributes(target, { caption: value || null }).run() ?? false;
  });
}

  /** 把「横跨单个原子节点（图片、嵌入等）」的文本选区视同选中该节点。
   *  点击这类块（contenteditable=false 区域）时，浏览器原生选中会被 PM 映射成这种
   *  文本选区而不是 NodeSelection；若派发 NodeSelection 归一化，写回 DOM 后浏览器
   *  又会改回去，来回打架导致图注框/格式气泡反复闪烁——所以在各判断处直接识别，
   *  不派发。 */
  function spannedAtomNode(): { node: { attrs: Record<string, unknown>; type: { name: string } }; from: number } | null {
    const instance = editor.value;
    if (!instance || instance.isDestroyed) return null;
    const { selection } = instance.state;
    if (selection.empty || selection instanceof NodeSelection) return null;
    const { from, to } = selection;
    const $from = instance.state.doc.resolve(from);
    const $to = instance.state.doc.resolve(to);
    if (!$from.sameParent($to)) return null;
    const child = $from.parent.childAfter($from.parentOffset);
    const node = child.node;
    if (!node || node.isText || !node.isAtom) return null;
    const nodeFrom = from - $from.parentOffset + child.offset;
    if (from !== nodeFrom || to !== nodeFrom + node.nodeSize) return null;
    return { node, from: nodeFrom };
  }

  function updateBubble() {
  const instance = editor.value;
  inTable.value = Boolean(instance?.isActive('table'));
  syncCaptionDraft();
  if (!instance || instance.isDestroyed || !root.value?.querySelector('.ProseMirror') || instance.state.selection.empty || composing.value) {
    bubbleVisible.value = false;
    return;
  }
    // 选中整个原子块（PDF/图片/流程图…）：NodeSelection 与「横跨该节点的文本选区」
    // 都视同选中节点——那是"选中块"而不是"选中文字"，不该弹格式气泡。
    if (instance.state.selection instanceof NodeSelection || spannedAtomNode()) {
      bubbleVisible.value = false;
      return;
    }
  bubbleUnlinkable.value = instance.isActive('link');
  const { from, to } = instance.state.selection;
  if (to <= from || !root.value) {
    bubbleVisible.value = false;
    return;
  }
  const start = instance.view.coordsAtPos(from);
  const end = instance.view.coordsAtPos(to);
  const host = root.value.getBoundingClientRect();
  bubbleStyle.value = {
    left: `${Math.max(8, (start.left + end.right) / 2 - host.left - 120)}px`,
    top: `${Math.max(4, start.top - host.top - 42)}px`,
  };
  bubbleVisible.value = true;
  // 渲染后按实测宽度做右缘钳制：先按估算宽度渲染，再贴回画布右缘内（max-content 已防挤压）
  void nextTick(() => {
    const el = root.value?.querySelector('.sl-block__bubble') as HTMLElement | null;
    if (!el || !root.value) return;
    const maxLeft = root.value.clientWidth - el.offsetWidth - 8;
    const current = Number.parseFloat(el.style.left);
    if (Number.isFinite(current) && current > maxLeft) {
      bubbleStyle.value = { ...bubbleStyle.value, left: `${Math.max(8, maxLeft)}px` };
    }
  });
}

function emitCommitted() {
  if (!editor.value) return;
  dirtyDuringComposition.value = false;
  // 结构化正文是权威存储；Markdown 是同一份内容的检索/导出投影。
  // 结构化协同模式下权威已在 Y.XmlFragment 里随 yjs_docs 落盘，
  // 不再回写 pageConfig.doc（否则每次工具栏操作都要 PATCH meta）。
  if (!props.collabFragment) {
    const json = editor.value.getJSON() as Record<string, unknown>;
    lastEmittedDocJson = json;
    emit('update:docJson', json);
  }
  const md = htmlToMarkdown();
  lastEmitted = md;
  emit('update:modelValue', md);
  updateBubble();
}

/*
 * ---------- 普通输入也要同步结构化正文 ----------
 * docJson 是权威存储（发布后阅读页就是拿它渲染的），Markdown 只是检索/导出的投影。
 * 原先只有 4 个时机写 docJson：IME 结束、工具栏按钮、插图、插表。
 * 于是打字、回车、退格、Tab 这些最普通的输入只更新了 Markdown，docJson 一直停在
 * 「打开文档那一刻的快照」——发布后阅读页渲染旧 JSON，看上去就是编辑的内容凭空消失。
 * 中文输入反而没事（走 onCompositionEnd），所以这个 bug 才显得时有时无。
 * 这里给普通输入补一条节流同步，失焦 / 卸载时立即补齐。
 */
const DOC_JSON_COMMIT_MS = 300;
let docJsonTimer: ReturnType<typeof setTimeout> | null = null;

function emitDocJson() {
  const instance = editor.value;
  if (!instance || instance.isDestroyed || composing.value) return;
  emit('update:docJson', instance.getJSON() as Record<string, unknown>);
}

function scheduleDocJsonCommit() {
  if (docJsonTimer) return;
  docJsonTimer = setTimeout(() => {
    docJsonTimer = null;
    emitDocJson();
  }, DOC_JSON_COMMIT_MS);
}

/** 失焦 / 卸载 / 发布前调用：把还没落出去的改动立即同步一次 */
function flushDocJsonCommit() {
  if (docJsonTimer) {
    clearTimeout(docJsonTimer);
    docJsonTimer = null;
  }
  emitDocJson();
}

function onCompositionStart() {
  composing.value = true;
  dirtyDuringComposition.value = false;
  pendingExternal.value = null;
  bubbleVisible.value = false;
}

function onCompositionEnd() {
  composing.value = false;
  void nextTick(() => {
    if (dirtyDuringComposition.value) emitCommitted();
    const queued = pendingExternal.value;
    pendingExternal.value = null;
    if (queued !== null && queued !== htmlToMarkdown()) applyExternal(queued);
  });
}

function applyExternal(value: string) {
  const instance = editor.value;
  if (!instance || instance.isDestroyed || sameMarkdown(value, htmlToMarkdown())) return;
  if (composing.value) {
    pendingExternal.value = value;
    return;
  }
  // 远端回灌：把本地选区映射到「可见纯文本偏移」（协同光标同一空间），setContent 后恢复，
  // 聚焦/输入中也不丢远端改动、不打飞光标。
  // 正向必须用 docPosToTextOffset：textBetween 对连续空块只补一个分隔符，空行会坍缩、
  // 还原后光标会错 N-1 行（与 posAtTextOffset 不再互逆）。
  const wasFocused = Boolean(instance.isFocused);
  const sel = instance.state.selection;
  const anchorLen = docPosToTextOffset(instance.state.doc, sel.anchor);
  const headLen = docPosToTextOffset(instance.state.doc, sel.head);
  applyingExternal.value = true;
  try {
    instance.commands.setContent(markdownToHtml(value), { emitUpdate: false });
  } finally {
    applyingExternal.value = false;
  }
  // doc-json 跟随正文：否则 pageConfig.doc 永远落后于远端改动（退出重进会加载过期结构）。
  // 记录本次 emit 的引用：父级把同一引用写回 props 时（防回声），reconcile 不再重复 applyExternal。
  const json = instance.getJSON() as Record<string, unknown>;
  lastEmittedDocJson = json;
  emit('update:docJson', json);
  if (wasFocused) {
    const doc = instance.state.doc;
    const anchor = posAtTextOffset(doc, anchorLen);
    const head = posAtTextOffset(doc, headLen);
    instance.commands.setTextSelection({ from: Math.min(anchor, head), to: Math.max(anchor, head) });
  }
}

watch(
  () => props.modelValue,
  (value) => {
    const nextValue = value ?? '';
    // 结构化协同：Markdown 是只发不收的投影，远端/回声的 Markdown 一律不回灌
    //（权威文档由 ySyncPlugin 直接双向同步，回灌会与 fragment 打架）。
    // collabEditor 覆盖同步完成前的窗口期（fragment 尚为 null）：此时 Markdown 投影同样不是权威。
    if (props.collabFragment || props.collabEditor) return;
    // 父级把本地最后一次 emit 原样写回＝回声，跳过（否则会覆盖回声到达前的新输入）
    if (nextValue === lastEmitted || sameMarkdown(nextValue, htmlToMarkdown())) return;
    // 不再因聚焦丢弃远端改动（会丢内容）：合成期间 applyExternal 排队，
    // 聚焦时直接应用并按纯文本偏移恢复选区；doc-json 与 Markdown 分歧时以同步中的 Markdown 为准。
    applyExternal(nextValue);
  }
);

/**
 * doc-json 与协同 Markdown 口径校验（仅离线/普通模式）：round-trip 一致才信结构化正文，
 * 不一致（服务端 doc 落后于正文、或初始化用了过期结构）以 Markdown 为准回灌，
 * 并在 applyExternal 里回写 update:docJson 让父级收敛。
 * 结构化协同模式下 fragment 是权威，Markdown 投影天然滞后，不参与校验。
 *
 * 注意比较必须忽略尾随空白：htmlToMarkdown 的输出以 \n 结尾而服务端正文往往没有，
 * 严格相等会让「docJson 回灌 → reconcile → applyExternal → 再回灌」变成无限循环
 * （页面 CPU 打满 + 父级 pageConfig 深度 watch 触发草稿/meta 保存风暴）。
 */
function reconcileDocJson() {
  // 协同块编辑器（含同步完成前的窗口期）：doc 是权威，Markdown 是投影，绝不反向回灌
  if (props.collabFragment || props.collabEditor) return;
  const instance = editor.value;
  if (!instance || instance.isDestroyed) return;
  const md = props.modelValue ?? '';
  if (md && !sameMarkdown(htmlToMarkdown(), md)) applyExternal(md);
}
// useEditor 异步创建实例；实例就绪后校验一次，父级换 doc（如服务端 PATCH 回写）时再校验。
// 父级回灌「本组件刚 emit 的同一引用」是回声，直接跳过（闭环防回声）。
watch(editor, () => void nextTick(reconcileDocJson), { immediate: true });
watch(
  () => props.docJson,
  (next) => {
    // 防回声：父级会把 doc 放进 reactive 的 pageConfig，回传时同一份数据变成 Proxy，
    // 只比较引用会让判断恒为 false，从而「props 变 → 重建 → emit → props 变」无限循环（页面卡死）。
    if (next && (next === lastEmittedDocJson || toRaw(next) === lastEmittedDocJson)) return;
    void nextTick(reconcileDocJson);
  }
);

/**
 * 结构化协同播种：fragment 为空且本端是「播种客户端」（clientID 最小者）时，
 * 把 docJson / Markdown 写入编辑器，ySyncPlugin 会把 PM 文档同步进 fragment
 * （随 yjs_docs 落盘、广播给对端）。setContent 用 emitUpdate:false——
 * Markdown 投影（Y.Text）由 useYjsCollab 的 sync 播种链路负责，这里不重复投影。
 */
/** docJson 防御性归一化：缺顶层 type:doc 时 Tiptap 会静默渲染成空白文档 */
function normalizeDocJson(json: Record<string, unknown>): Record<string, unknown> {
  if (json && typeof json === 'object' && json.type !== 'doc') {
    return { type: 'doc', ...json } as Record<string, unknown>;
  }
  return json;
}

function maybeSeedStructured() {
  const fragment = props.collabFragment;
  const instance = editor.value;
  if (!fragment || !instance || instance.isDestroyed || !props.seedAllowed) return;
  if (fragment.length > 0) return;
  const json = props.docJson;
  if (
    json &&
    Array.isArray((json as { content?: unknown[] }).content) &&
    (json as { content: unknown[] }).content.length > 0
  ) {
    instance.commands.setContent(normalizeDocJson(JSON.parse(JSON.stringify(json)) as Record<string, unknown>), {
      emitUpdate: false,
    });
    return;
  }
  const md = props.modelValue ?? '';
  if (md.trim()) {
    instance.commands.setContent(markdownToHtml(md), { emitUpdate: false });
  }
}
watch(
  [() => props.seedAllowed, () => props.modelValue, () => props.docJson],
  () => void nextTick(maybeSeedStructured),
  { immediate: true }
);
/** 编辑器实例就绪也可能晚于 seedAllowed / 锚点列表（本地网络下同步极快、组件重挂载）：
 *  就绪后补一次播种判定与锚点 meta 派发，否则 decoration 永远为空。 */
watch(editor, (instance) => {
  if (!instance) return;
  void nextTick(() => {
    maybeSeedStructured();
    const live = editor.value;
    if (live && !live.isDestroyed) {
      live.view.dispatch(
        live.state.tr.setMeta(commentAnchorPluginKey, { anchors: props.commentAnchors ?? [] })
      );
    }
  });
});

/** 当前段落的样式（供下拉回显） */
const headingValue = computed(() => {
  const instance = editor.value;
  if (!instance) return '0';
  for (const level of [1, 2, 3, 4, 5, 6] as const) {
    if (instance.isActive('heading', { level })) return String(level);
  }
  return '0';
});

function isActive(name: string): boolean {
  return Boolean(editor.value?.isActive(name));
}

function toggleBlock(name: 'bulletList' | 'orderedList' | 'blockquote') {
  const instance = editor.value;
  if (!instance) return;
  if (name === 'bulletList') run(() => instance.chain().focus().toggleBulletList().run() ?? false);
  else if (name === 'orderedList') run(() => instance.chain().focus().toggleOrderedList().run() ?? false);
  else run(() => instance.chain().focus().toggleBlockquote().run() ?? false);
}

/** 代码块与表格是块结构，切换后同步回 markdown */
function toggleCodeBlock() {
  const instance = editor.value;
  if (!instance) return;
  run(() => instance.chain().focus().toggleCodeBlock().run() ?? false);
}

function applyLanguage() {
  const instance = editor.value;
  if (!instance) return;
  run(() => instance.chain().focus().updateAttributes('codeBlock', { language: language.value }).run() ?? false);
}

/**
 * 执行一条命令，并把结果同步出去（Markdown 投影 + 结构化正文）。
 * 所有结构性改动都必须走这里：不走就只有 Markdown 更新、docJson 停在旧快照上，
 * 发布后「增删的行」会凭空消失（docJson 才是权威存储）。
 */
function run(command: () => boolean) {
  command();
  emitCommitted();
}

function setHeading(level: 0 | 1 | 2 | 3 | 4 | 5 | 6) {
  if (level === 0) run(() => editor.value?.chain().focus().setParagraph().run() ?? false);
  else run(() => editor.value?.chain().focus().toggleHeading({ level: level as 1 | 2 | 3 | 4 | 5 | 6 }).run() ?? false);
}

function insertCode() {
  const instance = editor.value;
  if (!instance) return;
  const lang = language.value === 'plaintext' ? '' : language.value;
  run(() => {
    const chain = instance.chain().focus();
    // 空段落直接转换为代码块；非空段落在光标处插入独立代码块，避免吞掉当前段落内容
    const { $from } = instance.state.selection;
    const currentParaEmpty = $from.parent.type.name === 'paragraph' && $from.parent.textContent.trim() === '';
    if (currentParaEmpty) return chain.setCodeBlock({ language: lang }).run();
    return chain.insertContent({ type: 'codeBlock', attrs: { language: lang || null }, content: [] }).run();
  });
}

/* ---------------- 富内容嵌入块：上传 → 模式选择 → 插入 ---------------- */

const EMBED_EXT_KIND: Record<string, EmbedKind> = {
  pptx: 'ppt',
  ppt: 'ppt',
  pdf: 'pdf',
  html: 'html',
  htm: 'html',
};

function embedKindOf(file: File): EmbedKind | null {
  const ext = (file.name.split('.').pop() ?? '').toLowerCase();
  return EMBED_EXT_KIND[ext] ?? null;
}

/** 从粘贴/拖拽数据里挑出 ppt/pdf/html 文件（未配置 uploadEmbed 时不接管） */
function embedFilesFrom(data: DataTransfer | null): { file: File; kind: EmbedKind }[] {
  if (!data || !props.uploadEmbed) return [];
  const out: { file: File; kind: EmbedKind }[] = [];
  const push = (file: File) => {
    const kind = embedKindOf(file);
    if (kind) out.push({ file, kind });
  };
  if (data.items) {
    for (const item of Array.from(data.items)) {
      if (item.kind !== 'file') continue;
      const file = item.getAsFile();
      if (file) push(file);
    }
  }
  if (!out.length && data.files) {
    for (const file of Array.from(data.files)) push(file);
  }
  return out;
}

/** 「插入」下拉：点击工具栏其他区域自动收回 */
const insertMenuOpen = ref(false);
function onGlobalPointerDown(event: PointerEvent) {
  const target = event.target as HTMLElement | null;
  // 「插入」下拉：点击工具栏其他区域自动收回
  if (!target?.closest('.sl-block__insert-wrap')) insertMenuOpen.value = false;
  // 选区气泡：点到气泡与编辑器以外的地方收起。
  // 此前只在「选区变化」时刷新，点到工具栏/文档外时气泡会一直挂着关不掉。
  if (
    bubbleVisible.value &&
    target &&
    !target.closest('.sl-block__bubble') &&
    !root.value?.contains(target)
  ) {
    bubbleVisible.value = false;
  }
}

/** Esc 收起选区气泡 */
function onGlobalKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') bubbleVisible.value = false;
}

interface EmbedDialogState {
  kind: EmbedKind;
  fileName: string;
  size: number;
  busy: boolean;
  progress: number;
  error: string;
  warning: string;
  attrs: { fileId: string; srcFileId: string; name: string; size: number } | null;
  file: File | null;
}
const embedDialog = ref<EmbedDialogState | null>(null);
const embedInputRef = ref<HTMLInputElement | null>(null);
let embedPickKind: EmbedKind = 'pdf';

function pickEmbedFile(kind: EmbedKind) {
  insertMenuOpen.value = false;
  embedPickKind = kind;
  const input = embedInputRef.value;
  if (!input) return;
  input.accept = kind === 'ppt' ? '.ppt,.pptx' : kind === 'pdf' ? '.pdf' : '.html,.htm';
  input.click();
}

function onEmbedFilePicked(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0] ?? null;
  input.value = '';
  if (file) void startEmbedUpload(file, embedKindOf(file) ?? embedPickKind);
}

async function startEmbedUpload(file: File, kind: EmbedKind) {
  const upload = props.uploadEmbed;
  if (!upload) return;
  embedDialog.value = {
    kind,
    fileName: file.name,
    size: file.size,
    busy: true,
    progress: 0,
    error: '',
    warning: '',
    attrs: null,
    file,
  };
  try {
    const result = await upload(file, kind, (percent) => {
      if (embedDialog.value) embedDialog.value.progress = percent;
    });
    if (!embedDialog.value) return;
    embedDialog.value = {
      ...embedDialog.value,
      busy: false,
      progress: 100,
      attrs: result,
      warning: result.warning ?? '',
    };
  } catch (e) {
    if (!embedDialog.value) return;
    embedDialog.value = {
      ...embedDialog.value,
      busy: false,
      error: e instanceof Error ? e.message : '上传失败',
      attrs: null,
    };
  }
}

function retryEmbedUpload() {
  const state = embedDialog.value;
  if (state?.file) void startEmbedUpload(state.file, state.kind);
}

function closeEmbedDialog() {
  embedDialog.value = null;
}

/** 弹窗确认：按所选渲染方式插入节点 */
function confirmEmbedInsert(mode: 'render' | 'card') {
  const state = embedDialog.value;
  if (!state?.attrs) return;
  insertEmbedBlock(
    {
      kind: state.kind,
      fileId: state.attrs.fileId,
      srcFileId: state.attrs.srcFileId || state.attrs.fileId,
      name: state.attrs.name || state.fileName,
      size: state.attrs.size || state.size,
    },
    mode,
  );
  embedDialog.value = null;
}

function insertEmbedBlock(
  attrs: { kind: EmbedKind; fileId: string; srcFileId: string; name: string; size: number },
  mode: 'render' | 'card',
) {
  const instance = editor.value;
  if (!instance) return;
  const blockId = `embed-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const node = { type: 'richEmbed', attrs: { ...attrs, mode, blockId } };
  const at = pendingPos;
  pendingPos = null;
  // focus(null, { scrollIntoView: false })：插入后不要滚回旧选区
  // （否则点「插入」会跳到上一个被选中的 PDF/图片块那里）
  const focusOpts = { scrollIntoView: false } as { scrollIntoView: boolean };
  if (typeof at === 'number' && at >= 0) {
    instance.chain().focus(null, focusOpts).insertContentAt(at, node).run();
  } else {
    // 光标停在某个原子块上时，insertContent 会「替换」它 —— 改为插到选区之后
    const { to } = instance.state.selection;
    instance.chain().focus(null, focusOpts).insertContentAt(to, node).run();
  }
  // 关键：插入动作也要把结构化 doc 回传父级（与其他工具栏插入一致），
  // 否则 pageConfig.doc 一直是空的，查看页只能退回 Markdown 静态渲染、嵌入块无法交互。
  emitCommitted();
}

function insertDiagramBlock() {
  const instance = editor.value;
  if (!instance) return;
  // 插一张空白流程图，形状在画布内的面板里选（与独立流程图页一致）
  const config = { version: 2, nodes: [], edges: [] };
  const blockId = `diagram-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const node = { type: 'diagramEmbed', attrs: { config: JSON.stringify(config), blockId } };
  const at = pendingPos;
  pendingPos = null;
  const focusOpts = { scrollIntoView: false } as { scrollIntoView: boolean };
  if (typeof at === 'number' && at >= 0) instance.chain().focus(null, focusOpts).insertContentAt(at, node).run();
  else {
    const { to } = instance.state.selection;
    instance.chain().focus(null, focusOpts).insertContentAt(to, node).run();
  }
  insertMenuOpen.value = false;
  emitCommitted();
}

async function uploadImages(files: File[]) {
  if (!props.uploadImage || !files.length) return;
  insertPos = pendingPos ?? editor.value?.state.selection.from ?? null;
  uploadError.value = '';
  uploadPercent.value = 0;
  uploading.value = true;
  try {
    // 逐张串行：进度条一次只表示一张，失败也不影响后面的图
    for (const file of files) await uploadOne(file);
  } finally {
    uploading.value = false;
    pendingPos = null;
    insertPos = null;
  }
  emitCommitted();
}


async function uploadOne(file: File) {
  const upload = props.uploadImage;
  if (!upload) return;
  uploadPercent.value = 0;
  try {
    const res = await upload(file, (percent) => {
      uploadPercent.value = percent;
    });
    uploadPercent.value = 100;
    insertImage(res.url, res.alt || file.name.replace(/\.[^.]+$/, ''));
  } catch (e) {
    uploadError.value = e instanceof Error ? e.message : '图片上传失败';
  }
}

/** 将图片节点插到上传开始时记下的位置（多张图依次排在后面） */
function insertImage(src: string, alt: string) {
  const instance = editor.value;
  if (!instance || instance.isDestroyed) return;
  const at = Math.min(insertPos ?? instance.state.selection.from, instance.state.doc.content.size);
  instance.chain().insertContentAt(at, { type: 'image', attrs: { src, alt } }).run();
  insertPos = at + 1;
  emitCommitted();
}

function pickImages() {
  imageInput.value?.click();
}

function onImagesPicked(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files ?? []).filter((file) => file.type.startsWith('image/'));
  input.value = '';
  pendingPos = editor.value?.state.selection.from ?? null;
  void uploadImages(files);
}

function insertTable() {
  run(() => editor.value?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() ?? false);
  if (!htmlToMarkdown().includes(defaultTableMarkdown())) emitCommitted();
}

function openVideoDialog() {
  videoDialogOpen.value = true;
}

function insertVideo(videoID: number) {
  const instance = editor.value;
  if (!instance) return;
  run(() =>
    instance
      .chain()
      .focus()
      .insertContent([
        { type: 'videoEmbed', attrs: { videoID } },
        { type: 'paragraph' },
      ])
      .run(),
  );
}

function onVideoDialogOpenChanged(value: boolean) {
  videoDialogOpen.value = value;
}

function toggleMark(mark: 'bold' | 'italic' | 'strike' | 'code') {
  run(() => {
    const chain = editor.value?.chain().focus();
    if (!chain) return false;
    if (mark === 'bold') return chain.toggleBold().run();
    if (mark === 'italic') return chain.toggleItalic().run();
    if (mark === 'strike') return chain.toggleStrike().run();
    return chain.toggleCode().run();
  });
}

/** 气泡回显：光标处的覆盖档位（无则空＝跟随兜底） */
const currentInlineFont = computed(
  () => (editor.value?.getAttributes('inlineFont').font as string | undefined) ?? ''
);

/**
 * 顶部工具栏字体下拉 = 文档兜底字体（pageConfig.font）：
 * 改它只影响「没有被气泡覆盖过的文字」和以后的新输入，
 * 已被气泡覆盖的段落保持不动（两层模型的核心语义）。
 */
function onDocFontSelect(font: string) {
  emit('update:docFont', font);
}

/** 气泡回显：光标处的对齐覆盖档位（无则空＝跟随文档兜底） */
const currentInlineAlign = computed(
  () => (editor.value?.getAttributes('inlineAlign').align as string | undefined) ?? ''
);

/**
 * 顶部工具栏「对齐」= 文档兜底对齐（pageConfig.align）：
 * 只影响没有被气泡覆盖过的文字（两层模型，与文档字体同一套语义）。
 */
function onDocAlignSelect(align: string) {
  emit('update:docAlign', align);
}

/** 气泡「对齐」= 选区覆盖：只改选中的那一段文字 */
function setInlineAlign(align: string) {
  // 与文档兜底同档（默认都是 left）时清掉标记，正文里不留多余结构
  const base = props.docAlign || 'left';
  run(() => {
    const chain = editor.value?.chain().focus();
    if (!chain) return false;
    if (!align || align === base) return chain.unsetMark('inlineAlign').run();
    return chain.setMark('inlineAlign', { align }).run();
  });
}

/**
 * 气泡里的下拉/输入控件会抢走焦点，导致编辑器选区塌陷（变成光标），
 * 于是 setMark 作用在空选区上 —— 表现为「选了字体没反应」。
 * 所以打开控件前先记住选区，应用时先恢复再加 mark。
 */
let bubbleSelection: { from: number; to: number } | null = null;
function rememberBubbleSelection() {
  const instance = editor.value;
  if (!instance) return;
  const { from, to } = instance.state.selection;
  if (to > from) bubbleSelection = { from, to };
}

/** 气泡字体下拉 = 行内覆盖：只改选中的那一段，font 为空＝清除覆盖（回落兜底） */
function onBubbleFontSelect(font: string) {
  run(() => {
    const instance = editor.value;
    if (!instance) return false;
    const saved = bubbleSelection;
    const chain = instance.chain().focus();
    if (saved) chain.setTextSelection({ from: saved.from, to: saved.to });
    if (!font) return chain.unsetMark('inlineFont').run();
    return chain.setMark('inlineFont', { font }).run();
  });
}

/**
 * 链接弹层状态：顶栏「链接」＝光标处直接插入链接（无选区）或把选中文字转为链接；
 * 选区气泡「链接」＝把选中文字转为链接。href 留空提交＝移除链接。
 */
const linkPopover = ref<{ text: string; href: string; hasSelection: boolean } | null>(null);

function openLinkDialog() {
  const instance = editor.value;
  if (!instance) return;
  const { from, to } = instance.state.selection;
  const hasSelection = to > from;
  const selectedText = hasSelection ? instance.state.doc.textBetween(from, to, ' ') : '';
  const existing = instance.getAttributes('link').href as string | undefined;
  linkPopover.value = { text: selectedText, href: existing ?? 'https://', hasSelection };
}

function confirmLink() {
  const pop = linkPopover.value;
  linkPopover.value = null;
  if (!pop) return;
  const href = pop.href.trim();
  run(() => {
    const chain = editor.value?.chain().focus();
    if (!chain) return false;
    if (!href) return chain.unsetLink().run();
    if (pop.hasSelection) return chain.setLink({ href }).run();
    const text = pop.text.trim() || href;
    return chain.insertContent([{ type: 'text', text, marks: [{ type: 'link', attrs: { href } }] }]).run();
  });
}
/** 弹层里点输入框要聚焦（不能 preventDefault），其余区域拦下默认行为保住编辑器选区 */
function onLinkpopMousedown(event: MouseEvent) {
  if ((event.target as HTMLElement | null)?.tagName !== 'INPUT') event.preventDefault();
}
/** 气泡「取消链接」：仅当选区带链接标记时出现，一键移除 */
function unsetLinkSelection() {
  bubbleVisible.value = false;
  run(() => editor.value?.chain().focus().unsetLink().run() ?? false);
}

type TableOp =
  | 'addRowBefore' | 'addRowAfter' | 'deleteRow'
  | 'addColumnBefore' | 'addColumnAfter' | 'deleteColumn'
  | 'toggleHeaderRow' | 'deleteTable';

function tableOp(op: TableOp) {
  run(() => {
    const chain = editor.value?.chain().focus();
    if (!chain) return false;
    switch (op) {
      case 'addRowBefore': return chain.addRowBefore().run();
      case 'addRowAfter': return chain.addRowAfter().run();
      case 'deleteRow': return chain.deleteRow().run();
      case 'addColumnBefore': return chain.addColumnBefore().run();
      case 'addColumnAfter': return chain.addColumnAfter().run();
      case 'deleteColumn': return chain.deleteColumn().run();
      case 'toggleHeaderRow': return chain.toggleHeaderRow().run();
      case 'deleteTable': return chain.deleteTable().run();
      default: return false;
    }
  });
}

/**
 * 点击工具栏按钮时不要抢走编辑器的焦点；
 * 但 <select> 必须保留原生 mousedown，否则下拉根本展不开。
 */
function onChromeMouseDown(event: MouseEvent) {
  const target = event.target as HTMLElement | null;
  if (!target?.closest('button')) return;
  event.preventDefault();
  // 工具栏操作不应顺带弹出选区气泡
  bubbleVisible.value = false;
  editor.value?.commands.focus();
}

function onKeydown(event: KeyboardEvent) {
  if (event.isComposing) return;
  if (event.key === '/' && editor.value?.isActive('paragraph')) {
    // 阅读页的插入流：空段落里输入「/」直接唤出插入面板（飞书式）
    if (props.insertFlow && !props.readonly && editor.value.state.selection.$from.parent.content.size === 0) {
      event.preventDefault();
      openInsertPanel();
      return;
    }
    // 斜杠命令先提供无侵入的键盘入口：输入 /code、/table、/todo 后按空格。
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    insertCode();
  }
}

/* ------------------------------------------------------------------ */
/* 飞书式插入流（insertFlow，阅读页的万能文档）                            */
/* 常驻工具栏撤掉：悬停哪一段，哪一段行首出现「+」；空段落输入「/」同样唤出   */
/* 插入面板；行内格式继续走选中文字的浮动气泡。                            */
/* ------------------------------------------------------------------ */

const plusVisible = ref(false);
const plusStyle = ref<Record<string, string>>({});
const insertPanel = ref<{ top: number; left: number } | null>(null);
const hoverBlock = ref<HTMLElement | null>(null);
let hidePlusTimer: ReturnType<typeof setTimeout> | null = null;

type InsertItem = { key: string; icon: string; label: string; run: () => void };

/** 正文的顶层块（ProseMirror 根的直接子节点）：悬停与插入都以它为锚点 */
function topBlockAt(el: HTMLElement | null): HTMLElement | null {
  const pm = editor.value?.view.dom as HTMLElement | undefined;
  if (!pm || !el) return null;
  let cur: HTMLElement | null = el;
  while (cur && cur.parentElement && cur.parentElement !== pm) cur = cur.parentElement;
  return cur && cur.parentElement === pm ? cur : null;
}

/** 「+」摆到该段首行左侧留白里（Teleport 到 body，用视口坐标，滚动时重算） */
function positionPlus(box: { top: number; left: number; height?: number }) {
  const size = 22;
  const firstLineOffset = Math.min(Math.max(0, ((box.height ?? size) - size) / 2), 4);
  plusStyle.value = {
    top: `${Math.round(box.top + firstLineOffset)}px`,
    left: `${Math.round(Math.max(8, box.left - 30))}px`,
  };
  plusVisible.value = true;
}

/** 滚动时让「+」跟着当前段落的行首走 */
function refreshPlusPosition() {
  if (!props.insertFlow || insertPanel.value) return;
  const block = hoverBlock.value;
  if (block && block.isConnected) {
    positionPlus(block.getBoundingClientRect());
    return;
  }
  plusVisible.value = false;
}

/** 鼠标从正文移向「+」会先离开画布：延迟收起，进「+」即取消 */
function cancelHidePlus() {
  if (hidePlusTimer) {
    clearTimeout(hidePlusTimer);
    hidePlusTimer = null;
  }
}
function scheduleHidePlus() {
  cancelHidePlus();
  hidePlusTimer = setTimeout(() => {
    hidePlusTimer = null;
    hoverBlock.value = null;
    plusVisible.value = false;
  }, 220);
}

function onCanvasMouseMove(e: MouseEvent) {
  if (!props.insertFlow || props.readonly || insertPanel.value) return;
  const target = e.target as HTMLElement | null;
  if (target?.closest('.sl-block__plus')) return;
  const block = topBlockAt(target);
  if (!block || block === hoverBlock.value) return;
  hoverBlock.value = block;
  positionPlus(block.getBoundingClientRect());
}

function openInsertPanel() {
  const ed = editor.value;
  const block = hoverBlock.value;
  // 把光标放进这一段：随后选「标题 1 / 列表」等就是改这一行的样式
  if (ed && block) {
    try {
      const pos = ed.view.posAtDOM(block, 0);
      ed.chain().focus().setTextSelection(pos).run();
    } catch {
      /* 定位失败就按当前光标插入 */
    }
  }
  const anchor =
    block?.getBoundingClientRect() ??
    (editor.value?.view.dom as HTMLElement | undefined)?.getBoundingClientRect();
  if (!anchor) return;
  insertPanel.value = {
    top: Math.max(12, Math.min(window.innerHeight - 420, anchor.bottom + 6)),
    left: Math.max(12, Math.min(window.innerWidth - 300, anchor.left)),
  };
  plusVisible.value = false;
}

function closeInsertPanel() {
  insertPanel.value = null;
}

function runInsert(item: InsertItem) {
  closeInsertPanel();
  item.run();
}

const INSERT_ITEMS = computed<InsertItem[]>(() => {
  const items: InsertItem[] = [
    { key: 'h1', icon: 'H1', label: '标题 1', run: () => setHeading(1) },
    { key: 'h2', icon: 'H2', label: '标题 2', run: () => setHeading(2) },
    { key: 'h3', icon: 'H3', label: '标题 3', run: () => setHeading(3) },
    { key: 'ul', icon: '•', label: '无序列表', run: () => toggleBlock('bulletList') },
    { key: 'ol', icon: '1.', label: '有序列表', run: () => toggleBlock('orderedList') },
    { key: 'quote', icon: '❝', label: '引用', run: () => toggleBlock('blockquote') },
    { key: 'code', icon: '{ }', label: '代码块', run: () => toggleCodeBlock() },
    { key: 'table', icon: '▦', label: '表格', run: () => insertTable() },
    { key: 'link', icon: '🔗', label: '链接', run: () => openLinkDialog() },
  ];
  if (props.uploadImage) items.push({ key: 'image', icon: '🖼', label: '图片', run: () => pickImages() });
  items.push({ key: 'video', icon: '▶', label: '视频', run: () => openVideoDialog() });
  if (props.uploadEmbed) {
    items.push({ key: 'ppt', icon: 'P', label: 'PPT 嵌入', run: () => pickEmbedFile('ppt') });
    items.push({ key: 'pdf', icon: 'P', label: 'PDF 嵌入', run: () => pickEmbedFile('pdf') });
    items.push({ key: 'html', icon: '<>', label: 'HTML 嵌入', run: () => pickEmbedFile('html') });
    items.push({ key: 'diagram', icon: '◇', label: '流程图', run: () => insertDiagramBlock() });
  }
  return items;
});

function onWindowPointerDownForInsert(e: PointerEvent) {
  if (!insertPanel.value) return;
  const target = e.target as HTMLElement | null;
  if (!target?.closest('.sl-block__insert-panel')) closeInsertPanel();
}

/* ---------- 表格：底部「＋」加行、右侧「＋」加列 ---------- */
/** 两个加号用 fixed 定位贴着表格边缘，避免换算滚动偏移 */
const tableAdd = ref<{ rowTop: number; rowLeft: number; colTop: number; colLeft: number } | null>(null);
/** 表格右上角的「删除整表」按钮，同样 fixed 定位 */
const tableDelete = ref<{ top: number; left: number } | null>(null);

/** 光标所在表格的 <table> 元素；光标不在表格里则为 null */
function currentTableDom(): HTMLTableElement | null {
  const instance = editor.value;
  if (!instance) return null;
  const { $from } = instance.state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type.name !== 'table') continue;
    const dom = instance.view.nodeDOM($from.before(depth));
    if (!(dom instanceof HTMLElement)) return null;
    return dom instanceof HTMLTableElement ? dom : dom.querySelector('table');
  }
  return null;
}

function refreshTableAdd() {
  const instance = editor.value;
  // 文档里有多张表时不能取第一个——要跟着光标所在的那张
  const table = currentTableDom();
  if (!instance || !table || !instance.isActive('table')) {
    tableAdd.value = null;
    tableDelete.value = null;
    return;
  }
  const rect = table.getBoundingClientRect();
  tableAdd.value = {
    rowTop: rect.bottom + 6,
    rowLeft: rect.left + rect.width / 2 - 11,
    colTop: rect.top + rect.height / 2 - 11,
    colLeft: rect.right + 6,
  };
  tableDelete.value = { top: rect.top - 13, left: rect.right - 13 };
}

/**
 * 回车：下面还有行 → 进下一行同一列；已是最后一行 → 在表格后另起一段正文。
 * 与表格软件一致，键盘就能纵向录入。
 */
function enterNextRowOrParagraph() {
  const instance = editor.value;
  if (!instance) return;
  const { state } = instance;
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type.name !== 'table') continue;
    const rowIndex = $from.index(depth);
    const cellIndex = $from.index(depth - 1);
    const table = $from.node(depth);
    const nextRow = table.child(rowIndex + 1);
    if (nextRow && cellIndex < nextRow.childCount) {
      // 下一行同一列：把光标放进那个单元格
      let pos = $from.start(depth) + 1;
      for (let r = 0; r < rowIndex + 1; r += 1) {
        pos += table.child(r).nodeSize;
      }
      const target = table.child(rowIndex + 1);
      let cellPos = pos + 1;
      for (let c = 0; c < cellIndex; c += 1) {
        cellPos += target.child(c).nodeSize;
      }
      instance.chain().focus().setTextSelection(Math.min(cellPos + 1, state.doc.content.size)).run();
      void nextTick(refreshTableAdd);
      return;
    }
    insertParagraphAfterTable();
    return;
  }
}

/** 在光标所在表格之后插入一个空段落并落位，便于继续写文档 */
function insertParagraphAfterTable() {
  const instance = editor.value;
  if (!instance) return;
  const { state } = instance;
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type.name !== 'table') continue;
    const after = $from.after(depth);
    instance.chain().focus().insertContentAt(after, { type: 'paragraph' }).run();
    void nextTick(refreshTableAdd);
    return;
  }
}

/** 表格右键：只在这里加行/删行 */
const tableMenu = ref<{ x: number; y: number; row: number } | null>(null);

/**
 * 表格右键菜单：按「点到的那个单元格」定位，而不是要求光标已经在表格里。
 * 用户右键某一行时意图很明确，没必要先点进去。
 */
function onTableContextMenu(event: MouseEvent) {
  const instance = editor.value;
  const cell = (event.target as HTMLElement | null)?.closest?.('td,th') as HTMLElement | null;
  if (!instance || !cell) return;
  event.preventDefault();
  try {
    // 把点击位置换算成文档位置，再回溯到所在表格与行号
    const pos = instance.view.posAtDOM(cell, 0);
    const $pos = instance.state.doc.resolve(pos);
    for (let depth = $pos.depth; depth > 0; depth -= 1) {
      if ($pos.node(depth).type.name !== 'table') continue;
      // 先把光标放到该单元格，后续 addRowBefore/After 才有正确的参照
      instance.chain().focus().setTextSelection(pos).run();
      tableMenu.value = { x: event.clientX, y: event.clientY, row: $pos.index(depth) };
      window.addEventListener('pointerdown', closeTableMenu, { once: true });
      return;
    }
  } catch {
    /* 位置换算失败就不弹菜单，不影响编辑 */
  }
}

function closeTableMenu() {
  tableMenu.value = null;
}

/** 右键菜单里的行操作 + 删除整表（都要走 run() 同步 docJson，否则改动会丢） */
function tableRowOp(op: 'addRowBefore' | 'addRowAfter' | 'deleteRow' | 'deleteTable') {
  tableMenu.value = null;
  run(() => {
    const chain = editor.value?.chain().focus();
    if (!chain) return false;
    if (op === 'addRowBefore') return chain.addRowBefore().run();
    if (op === 'addRowAfter') return chain.addRowAfter().run();
    if (op === 'deleteRow') return chain.deleteRow().run();
    return chain.deleteTable().run();
  });
  void nextTick(refreshTableAdd);
}

/** 表格右上角的 ✕：删掉整张表 */
function deleteTableAtCursor() {
  run(() => editor.value?.chain().focus().deleteTable().run() ?? false);
  void nextTick(refreshTableAdd);
}

function addTableRow() {
  run(() => editor.value?.chain().focus().addRowAfter().run() ?? false);
  void nextTick(refreshTableAdd);
}
function addTableColumn() {
  run(() => editor.value?.chain().focus().addColumnAfter().run() ?? false);
  void nextTick(refreshTableAdd);
}

function setFullscreen() {
  fullscreen.value = !fullscreen.value;
}

/**
 * 光标落在段落边界 token 上（点击段落缝隙 / 空行边缘时 posAtCoords 常给出这种位置）
 * 就吸附到其后第一个 textblock 的内容起点：本端渲染、广播值、远端解码三方指向同一行，
 * 消除「点空白处两端差一行」的歧义。段落内部的位置不受影响。
 */
function snapIntoTextblock(instance: NonNullable<typeof editor.value>, pos: number): number {
  const doc = instance.state.doc;
  if (pos <= 0 || pos >= doc.content.size) return pos;
  const $pos = doc.resolve(pos);
  if ($pos.parent.isTextblock) return pos;
  let target = -1;
  doc.descendants((node, nodePos) => {
    if (target >= 0) return false;
    if (node.isTextblock && nodePos + 1 >= pos) {
      target = nodePos + 1;
      return false;
    }
    return true;
  });
  return target >= 0 ? target : pos;
}

function getSelectionMarkdownOffsets() {
  const instance = editor.value;
  if (!instance) return null;
  const { from, to } = instance.state.selection;
  const fromSnapped = snapIntoTextblock(instance, from);
  const toSnapped = snapIntoTextblock(instance, to);
  // 吸附改变了位置时同步本端真实选区：本端所见与广播值永远一致
  if (fromSnapped !== from || toSnapped !== to) {
    instance.commands.setTextSelection({ from: Math.min(fromSnapped, toSnapped), to: Math.max(fromSnapped, toSnapped) });
  }
  const before = docPosToTextOffset(instance.state.doc, fromSnapped);
  const selected = docPosToTextOffset(instance.state.doc, toSnapped) - before;
  return { anchor: before, head: before + selected };
}

// 光标偏移 ↔ PM pos 的换算见 ../utils/pm-text-offset（docPosToTextOffset / posAtTextOffset 严格互逆，含空块与嵌套结构）

defineExpose({
  getEditorElement: () => root.value?.querySelector<HTMLElement>('.ProseMirror') ?? null,
  isFocused: () => Boolean(editor.value?.isFocused),
  getSelectionMarkdownOffsets,
  /** 解析评论锚点 → 当前文档位置与该处文本（null = 锚点已失效） */
  resolveAnchor,
  /** 滚动编辑器让锚点进入视口 */
  scrollToAnchor,
  /** 短暂强调锚点标记 */
  flashAnchor,
  /** 锚点当前视口矩形（scrollspy 用） */
  getAnchorRect,
  /** PDF 嵌入块翻到指定页（embedPageComments 开启时有效；false = 没有该块的可翻页渲染器） */
  goEmbedPage: (blockId: string, page: number) => goEmbedPage(blockId, page),
  getMarkdownCaretRect: (offset: number) => {
    const instance = editor.value;
    if (!instance || instance.isDestroyed || !root.value?.querySelector('.ProseMirror')) return null;
    const pos = Math.min(
      instance.state.doc.content.size,
      Math.max(1, posAtTextOffset(instance.state.doc, offset))
    );
    return instance.view.coordsAtPos(pos) as unknown as DOMRect;
  },
});

// Composition events bubble from the editor; bind on the stable wrapper because
// useEditor mounts its view asynchronously and manages destruction itself.

const headingLabel = computed(() => {
  for (let level = 1; level <= 6; level += 1) {
    if (editor.value?.isActive('heading', { level })) return `标题 ${level}`;
  }
  return '正文';
});
const mobileToolsOpen = ref(false);
</script>

<template>
  <div ref="root" class="sl-block" :class="{ 'sl-block--fullscreen': fullscreen, 'sl-block--tools-open': mobileToolsOpen }" @compositionstart="onCompositionStart" @compositionend="onCompositionEnd">
    <div class="sl-block__mobile-bar" v-if="!readonly">
      <button v-if="!insertFlow" type="button" :aria-expanded="mobileToolsOpen" @click="mobileToolsOpen = !mobileToolsOpen">{{ mobileToolsOpen ? '收起格式工具' : '格式与插入' }}</button>
      <button v-else type="button" @mousedown.prevent @click="openInsertPanel()">＋ 插入内容</button>
    </div>
    <div v-if="!readonly && !insertFlow" class="sl-block__chrome" @mousedown="onChromeMouseDown">
      <!-- 段落样式：当前行是标题就显示对应级别，否则是正文 -->
      <select
        class="sl-block__select"
        :value="headingValue"
        aria-label="段落样式"
        title="段落样式：正文或 1–6 级标题"
        @change="setHeading(Number(($event.target as HTMLSelectElement).value) as 0|1|2|3|4|5|6)"
      >
        <option value="0">正文</option>
        <option v-for="level in 6" :key="level" :value="level">标题 {{ level }}</option>
      </select>

      <span class="sl-block__sep" aria-hidden="true" />
      <button type="button" class="sl-block__mark" :class="{ 'sl-block__on': isActive('bold') }" title="粗体 Ctrl+B" @click="toggleMark('bold')">B</button>
      <button type="button" class="sl-block__mark sl-block__mark--italic" :class="{ 'sl-block__on': isActive('italic') }" title="斜体 Ctrl+I" @click="toggleMark('italic')">I</button>
      <button type="button" class="sl-block__mark sl-block__mark--strike" :class="{ 'sl-block__on': isActive('strike') }" title="删除线" @click="toggleMark('strike')">S</button>
      <button type="button" class="sl-block__mark" :class="{ 'sl-block__on': isActive('code') }" title="行内代码 Ctrl+E" @click="toggleMark('code')">‹›</button>
      <button type="button" :class="{ 'sl-block__on': isActive('link') }" title="插入链接" @click="openLinkDialog">链接</button>
      <select
        class="sl-block__select"
        :value="docFont"
        aria-label="文档字体"
        title="文档字体（兜底）：只影响未被气泡覆盖的文字"
        @change="onDocFontSelect(($event.target as HTMLSelectElement).value)"
      >
        <option value="">默认</option>
        <option v-for="f in INLINE_FONTS" :key="f.value" :value="f.value">{{ f.label }}</option>
      </select>

      <span class="sl-block__sep" aria-hidden="true" />
      <!-- 对齐（全文兜底）：只影响没被气泡覆盖过的文字，与字体下拉同一层语义 -->
      <button
        v-for="a in INLINE_ALIGNS"
        :key="a.value"
        type="button"
        class="sl-block__align"
        :class="{ 'sl-block__on': (docAlign || 'left') === a.value }"
        :title="`${a.label}（全文兜底）`"
        :aria-label="a.label"
        @click="onDocAlignSelect(a.value)"
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
          <path :d="a.icon" />
        </svg>
      </button>

      <span class="sl-block__sep" aria-hidden="true" />
      <button type="button" :class="{ 'sl-block__on': isActive('bulletList') }" title="无序列表" @click="toggleBlock('bulletList')">列表</button>
      <button type="button" :class="{ 'sl-block__on': isActive('orderedList') }" title="有序列表" @click="toggleBlock('orderedList')">编号</button>
      <button type="button" :class="{ 'sl-block__on': isActive('blockquote') }" title="引用" @click="toggleBlock('blockquote')">引用</button>

      <span class="sl-block__sep" aria-hidden="true" />
      <!-- 插入：代码块 / 表格 / 视频 / 插图 / 富内容（PPT·PDF·HTML）；点击工具栏其他区域自动收回 -->
      <span class="sl-block__insert-wrap">
        <button
          type="button"
          class="sl-block__insert"
          :class="{ 'sl-block__on': insertMenuOpen }"
          title="插入内容"
          :aria-expanded="insertMenuOpen"
          @click="insertMenuOpen = !insertMenuOpen"
        >插入 ▾</button>
        <div v-if="insertMenuOpen" class="sl-block__insert-menu" role="menu">
          <button type="button" role="menuitem" @click="toggleCodeBlock(); insertMenuOpen = false">代码块</button>
          <button type="button" role="menuitem" @click="insertTable(); insertMenuOpen = false">表格</button>
          <button type="button" role="menuitem" @click="openVideoDialog(); insertMenuOpen = false">视频</button>
          <button v-if="uploadImage" type="button" role="menuitem" @click="pickImages(); insertMenuOpen = false">插图</button>
          <template v-if="uploadEmbed">
            <span class="sl-block__insert-sep" aria-hidden="true" />
            <button type="button" role="menuitem" @click="pickEmbedFile('ppt')">PPT（在线预览 · 可放映）</button>
            <button type="button" role="menuitem" @click="pickEmbedFile('pdf')">PDF（在线预览 · 滚轮翻页）</button>
            <button type="button" role="menuitem" @click="pickEmbedFile('html')">HTML（内嵌网页）</button>
            <button type="button" role="menuitem" @click="insertDiagramBlock()">流程图</button>
          </template>
        </div>
      </span>
      <!-- 代码语言只在光标位于代码块内时出现，平时不占位 -->
      <select v-if="isActive('codeBlock')" v-model="language" class="sl-block__select" aria-label="代码语言" @change="applyLanguage">
        <option value="plaintext">纯文本</option>
        <option value="javascript">JavaScript</option>
        <option value="typescript">TypeScript</option>
        <option value="json">JSON</option>
        <option value="python">Python</option>
        <option value="bash">Bash</option>
        <option value="sql">SQL</option>
      </select>

      <button type="button" class="sl-block__fullscreen" @click="setFullscreen">{{ fullscreen ? '退出全屏' : '全屏' }}</button>

      <!-- 图注 / 表注：选中图片或表格时才出现，回车或失焦即写入 -->
      <input
        v-if="captionTarget"
        v-model="captionDraft"
        class="sl-block__caption"
        type="text"
        :placeholder="captionTarget === 'table' ? '表注：显示在表格下方' : '图注：显示在图片下方'"
        :aria-label="captionTarget === 'table' ? '表注' : '图注'"
        @keydown.enter.prevent="applyCaption"
        @change="applyCaption"
      />
    </div>
    <p
      v-if="uploading"
      class="sl-block__uploading"
      role="progressbar"
      aria-live="polite"
      :aria-valuenow="uploadPercent"
      aria-valuemin="0"
      aria-valuemax="100"
    >
      <span class="sl-block__upload-bar"><i :style="{ width: uploadPercent + '%' }" /></span>
      <span class="sl-block__upload-pct">图片上传中 {{ uploadPercent }}%</span>
    </p>
    <p v-if="uploadError" class="sl-block__upload-error">{{ uploadError }}</p>
    <input ref="imageInput" type="file" accept="image/*" multiple class="sl-block__file" @change="onImagesPicked" />
    <div
      v-if="bubbleVisible && !readonly"
      ref="toolbar"
      class="sl-block__bubble"
      :style="bubbleStyle"
      @mousedown.prevent
      @pointerdown.stop
    >
      <button type="button" @click="toggleMark('bold')">粗体</button>
      <button type="button" @click="toggleMark('italic')">斜体</button>
      <button type="button" @click="toggleMark('code')">行内码</button>
      <button type="button" @click="openLinkDialog">链接</button>
      <button v-if="bubbleUnlinkable" type="button" title="移除选中文字的链接" @click="unsetLinkSelection">取消链接</button>
      <button v-if="commentsEnabled" type="button" title="对选中文字发起评论" @click="emitCommentSelection">评论</button>
      <span class="sl-block__bubble-sep" aria-hidden="true" />
      <!-- 对齐（选区覆盖）：只改选中的那一段，覆盖全文兜底 -->
      <button
        v-for="a in INLINE_ALIGNS"
        :key="a.value"
        type="button"
        class="sl-block__bubble-align"
        :class="{ 'sl-block__bubble-align--on': currentInlineAlign === a.value }"
        :title="`${a.label}（选中文字）`"
        :aria-label="a.label"
        @click="setInlineAlign(a.value)"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
          <path :d="a.icon" />
        </svg>
      </button>
      <select
        class="sl-block__bubble-font"
        :value="currentInlineFont"
        aria-label="选中文字字体"
        title="设置选中文字的字体（覆盖兜底）"
        @mousedown.stop="rememberBubbleSelection"
        @change="onBubbleFontSelect(($event.target as HTMLSelectElement).value)"
      >
        <option value="">字体</option>
        <option v-for="f in INLINE_FONTS" :key="f.value" :value="f.value">{{ f.label }}</option>
      </select>
    </div>
    <!-- 链接弹层：顶栏＝插入/转换，气泡＝转换选中文本；地址留空提交＝移除链接 -->
    <div v-if="linkPopover" class="sl-block__linkpop" @mousedown="onLinkpopMousedown">
      <!-- 点击输入框必须放行默认行为才能聚焦；拦掉的是弹层其余区域（保住编辑器选区不被清掉） -->
      <input
        v-model="linkPopover.text"
        class="sl-block__linkpop-input"
        placeholder="显示文字（留空用链接地址）"
        :disabled="linkPopover.hasSelection"
        @keydown.enter.prevent="confirmLink"
      />
      <input
        v-model="linkPopover.href"
        class="sl-block__linkpop-input"
        placeholder="链接地址 https://…（留空＝移除链接）"
        @keydown.enter.prevent="confirmLink"
      />
      <button type="button" class="sl-block__linkpop-ok" @click="confirmLink">确定</button>
      <button type="button" @click="linkPopover = null">取消</button>
    </div>
    <div v-if="inTable" class="sl-block__tablebar">
      <span class="sl-block__tablebar-label">表格</span>
      <button type="button" @click="tableOp('addRowBefore')">上方插行</button>
      <button type="button" @click="tableOp('addRowAfter')">下方插行</button>
      <button type="button" @click="tableOp('deleteRow')">删除行</button>
      <button type="button" @click="tableOp('addColumnBefore')">左侧插列</button>
      <button type="button" @click="tableOp('addColumnAfter')">右侧插列</button>
      <button type="button" @click="tableOp('deleteColumn')">删除列</button>
      <button type="button" @click="tableOp('toggleHeaderRow')">表头行</button>
      <button type="button" class="sl-block__tablebar-danger" @click="tableOp('deleteTable')">删除表格</button>
    </div>
    <div
      ref="canvasRef"
      class="sl-block__canvas"
      @keydown="onKeydown"
      v-long-press
      @contextmenu="onTableContextMenu"
      @click="onCanvasClick"
      @mousemove="onCanvasMouseMove"
      @mouseleave="scheduleHidePlus"
      @scroll.passive="refreshTableAdd"
    >
      <div class="sl-block__paper" :data-doc-align="docAlign || undefined">
        <EditorContent :editor="editor" class="sl-block__editor" />
      </div>
    </div>
    <!-- 插入流：悬停某一段时行首出现的「+」；Teleport 到 body 固定定位才能落在栏外留白 -->
    <Teleport to="body">
      <button
        v-if="insertFlow && !readonly && plusVisible"
        type="button"
        class="sl-block__plus"
        :style="plusStyle"
        title="插入内容 / 改这一段样式（空段落输入 / 也可以）"
        aria-label="插入内容"
        @mousedown.prevent
        @mouseenter="cancelHidePlus"
        @mouseleave="scheduleHidePlus"
        @click="openInsertPanel()"
      >
        +
      </button>
    </Teleport>
    <!-- 插入面板：飞书式「+ / 斜杠」唤出的内容插入菜单（不占正文版面） -->
    <Teleport to="body">
      <div
        v-if="insertPanel"
        class="sl-block__insert-panel"
        :style="{ top: `${insertPanel.top}px`, left: `${insertPanel.left}px` }"
        role="menu"
        aria-label="插入内容"
        @mousedown.prevent
        @pointerdown.stop
      >
        <p class="sl-block__insert-group">插入</p>
        <div class="sl-block__insert-grid">
          <button
            v-for="item in INSERT_ITEMS"
            :key="item.key"
            type="button"
            class="sl-block__insert-item"
            role="menuitem"
            @click="runInsert(item)"
          >
            <span class="sl-block__insert-ico" aria-hidden="true">{{ item.icon }}</span>
            <span>{{ item.label }}</span>
          </button>
        </div>
        <p class="sl-block__insert-group">整篇样式（有选中文字时改选中）</p>
        <div class="sl-block__insert-fallback">
          <select
            class="sl-block__insert-select"
            :value="docFont"
            aria-label="文档字体"
            @change="onDocFontSelect(($event.target as HTMLSelectElement).value)"
          >
            <option value="">文档字体</option>
            <option v-for="f in INLINE_FONTS" :key="f.value" :value="f.value">{{ f.label }}</option>
          </select>
          <span class="sl-block__insert-aligns" role="group" aria-label="对齐方式">
            <button
              v-for="a in INLINE_ALIGNS"
              :key="a.value"
              type="button"
              class="sl-block__insert-align"
              :class="{ 'sl-block__insert-align--on': (docAlign || 'left') === a.value }"
              :title="a.label"
              :aria-label="a.label"
              @click="onDocAlignSelect(a.value)"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
                <path :d="a.icon" />
              </svg>
            </button>
          </span>
        </div>
      </div>
    </Teleport>
    <SlVideoInsertDialog
      :model-value="videoDialogOpen"
      @update:model-value="onVideoDialogOpenChanged"
      @insert="insertVideo"
    />

    <!-- 富内容嵌入：文件选择器（PPT / PDF / HTML）+ 上传完成后的模式选择弹窗 -->
    <input
      ref="embedInputRef"
      type="file"
      class="sl-block__embed-file"
      @change="onEmbedFilePicked"
    />
    <SlEmbedModeDialog
      v-if="embedDialog"
      :kind="embedDialog.kind"
      :file-name="embedDialog.fileName"
      :size="embedDialog.size"
      :busy="embedDialog.busy"
      :progress="embedDialog.progress"
      :error="embedDialog.error"
      :can-render-inline="embedDialog.kind !== 'file'"
      @confirm="confirmEmbedInsert"
      @cancel="closeEmbedDialog"
      @retry="retryEmbedUpload"
    />

    <Teleport to="body">
      <div
        v-if="tableMenu"
        class="sl-block__table-menu"
        :style="{ top: `${tableMenu.y}px`, left: `${tableMenu.x}px` }"
        role="menu"
        @pointerdown.stop
        @contextmenu.prevent
      >
        <button type="button" role="menuitem" @click="tableRowOp('addRowBefore')">在上方插入行</button>
        <button type="button" role="menuitem" @click="tableRowOp('addRowAfter')">在下方插入行</button>
        <button type="button" role="menuitem" @click="tableRowOp('deleteRow')">删除本行</button>
        <button type="button" role="menuitem" class="sl-block__table-menu-danger" @click="tableRowOp('deleteTable')">
          删除整个表格
        </button>
      </div>
    </Teleport>

    <!--
      表格右上角的删除按钮：整表删除原本只有一个藏在顶部工具条里的入口，
      表格在正文中间时几乎找不到，这里让按钮常驻在表格边上。
    -->
    <button
      v-if="tableDelete"
      type="button"
      class="sl-block__table-del"
      :style="{ top: `${tableDelete.top}px`, left: `${tableDelete.left}px` }"
      title="删除整个表格"
      aria-label="删除整个表格"
      @click="deleteTableAtCursor"
    >
      <svg viewBox="0 0 14 14" width="11" height="11" aria-hidden="true">
        <path d="M3 3l8 8m0-8l-8 8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
      </svg>
    </button>

    <!-- 表格边缘的两个加号：底部加行、右侧加列 -->
    <template v-if="tableAdd">
      <button
        type="button"
        class="sl-block__table-add sl-block__table-add--row"
        :style="{ top: `${tableAdd.rowTop}px`, left: `${tableAdd.rowLeft}px` }"
        title="在下方添加一行"
        aria-label="添加行"
        @click="addTableRow"
      >＋</button>
      <button
        type="button"
        class="sl-block__table-add sl-block__table-add--col"
        :style="{ top: `${tableAdd.colTop}px`, left: `${tableAdd.colLeft}px` }"
        title="在右侧添加一列"
        aria-label="添加列"
        @click="addTableColumn"
      >＋</button>
    </template>
  </div>
</template>

<style scoped>
.sl-block { position: relative; display: flex; flex-direction: column; min-height: 0; height: 100%; background: transparent; }
.sl-block--fullscreen { position: fixed; inset: 0; z-index: 100; background: #fff; }
/* 图片上传进度：与 Markdown 编辑器同一套观感（细进度条 + 百分比） */
.sl-block__uploading { display: flex; align-items: center; gap: .5rem; margin: 0; padding: .3rem 1.5rem; font-size: .75rem; color: #475569; background: #f8fafc; border-bottom: 1px solid #eef2f7; }
.sl-block__upload-bar { flex: 1; height: .3rem; max-width: 12rem; border-radius: 999px; background: #e2e8f0; overflow: hidden; }
.sl-block__upload-bar i { display: block; height: 100%; border-radius: 999px; background: #3b82f6; transition: width .15s ease; }
.sl-block__upload-pct { min-width: 2.6rem; font-variant-numeric: tabular-nums; }
.sl-block__upload-error { margin: 0; padding: .35rem 1.5rem; font-size: .78rem; color: #b91c1c; background: #fef2f2; border-bottom: 1px solid #fee2e2; }
.sl-block__file { display: none; }
/*
 * 粘贴进来的截图统一缩到不超过版心：宽高比不变、居中、不裁切。
 * 不再给高度设限——原先的 540px 上限会把竖长流程图压成中间一条窄条。
 * 具体宽度在阅读端由 utils/content-image-fit 按 naturalWidth 计算，
 * 编辑器这里只做「不超过版心」的兜底，避免干扰 ProseMirror 的 DOM。
 * 注意：编辑器内容由 Tiptap 生成，`.sl-block__content` 上没有 scoped 属性，
 * 必须从模板里的 `.sl-block__canvas` 用 :deep() 往下选（见下方同款注释）。
 */
.sl-block__canvas :deep(.sl-block__content img) {
  max-width: min(100%, var(--sl-content-img-max-width, 720px));
  max-height: var(--sl-content-img-max-height, 540px);
  width: auto; height: auto;
  display: block; margin: 1rem auto;
  border-radius: 4px;
}
.sl-block__chrome { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; padding: .35rem .25rem; border-bottom: 1px solid var(--iwiki-border-subtle, #eef0f3); background: #fff; }
/* ghost 工具栏控件：无边框、统一 28px 高，hover 浮出浅灰底（飞书/腾讯文档样式） */
.sl-block__chrome button, .sl-block__chrome .sl-block__select { height: 28px; border: none; border-radius: 4px; background: transparent; color: #334155; padding: 0 7px; font: inherit; font-size: .8125rem; cursor: pointer; }
.sl-block__chrome button { min-width: 28px; display: inline-flex; align-items: center; justify-content: center; }
.sl-block__chrome .sl-block__select { width: auto; min-width: 0; padding: 0 4px 0 7px; }
.sl-block__chrome button:hover, .sl-block__chrome select:hover { background: var(--iwiki-muted, #f2f3f5); }
.sl-block__chrome .sl-block__on, .sl-block__chrome .sl-block__on:hover { background: var(--iwiki-primary-soft, #eef4ff); color: var(--iwiki-primary, #1d4ed8); }
.sl-block__sep { width: 1px; height: 16px; margin: 0 5px; background: var(--iwiki-border-subtle, #eef0f3); }
/* 「插入」下拉 */
.sl-block__insert-wrap { position: relative; display: inline-flex; }
.sl-block__insert-menu {
  position: absolute;
  top: calc(100% + 0.3rem);
  left: 0;
  z-index: 60;
  min-width: 12rem;
  padding: 0.25rem;
  border: 1px solid var(--iwiki-border, #e5e7eb);
  border-radius: 10px;
  background: var(--iwiki-card, #fff);
  box-shadow: 0 10px 28px rgb(15 23 42 / 16%);
}
.sl-block__insert-menu button {
  display: block;
  width: 100%;
  padding: 0.38rem 0.55rem;
  border: 0;
  border-radius: 6px;
  background: transparent;
  text-align: left;
  font: inherit;
  font-size: 0.78rem;
  color: var(--iwiki-fg, #111827);
  cursor: pointer;
  white-space: nowrap;
}
.sl-block__insert-menu button:hover { background: var(--iwiki-muted, #f2f3f5); }
.sl-block__insert-sep {
  display: block;
  height: 1px;
  margin: 0.25rem 0.35rem;
  background: var(--iwiki-border-subtle, #eef0f3);
}
.sl-block__embed-file { display: none; }
.sl-block__sep { width: 1px; height: 1rem; margin: 0 .1rem; background: #e2e8f0; }
.sl-block__mark { min-width: 28px; font-weight: 600; }
.sl-block__align { min-width: 28px; padding: 0 5px; }
.sl-block__bubble-sep { width: 1px; height: 14px; margin: 0 2px; background: rgb(255 255 255 / 25%); }
.sl-block__bubble-align { display: inline-flex; align-items: center; justify-content: center; padding: 0.25rem 0.3rem; }
.sl-block__bubble-align--on { background: rgb(255 255 255 / 20%); }
.sl-block__mark--italic { font-style: italic; }
.sl-block__mark--strike { text-decoration: line-through; }
.sl-block__fullscreen { margin-left: auto; }
.sl-block__caption {
  min-width: 11rem;
  max-width: 18rem;
  padding: .3rem .5rem;
  border: 1px solid #dbe2ea;
  border-radius: 5px;
  background: #fff;
  color: #334155;
  font: inherit;
  font-size: .8125rem;
}
.sl-block__caption:focus { outline: none; border-color: var(--iwiki-primary, #3370ff); }
.sl-block__canvas {
  flex: 1; min-height: 0; overflow: auto;
  /* 正文左右内边距归零：与阅读端 .doc-article__body（padding:0）同一起笔位置 */
  padding: 0.85rem 0 8rem;
  background: #fff;
}
.sl-block__canvas :deep(.sl-block__paper),
.sl-block__paper { box-sizing: border-box; width: 100%; }
/* ProseMirror 节点由 Tiptap 在运行时创建，拿不到 scoped 属性，
   必须用 :deep 才能盖掉全局 :focus-visible 的焦点描边（否则整个编辑区会被套一圈蓝框） */
/* 表格加号：贴在表格右缘与下缘的小圆钮，悬停高亮 */
.sl-block__table-menu {
  position: fixed;
  z-index: 60;
  display: flex;
  flex-direction: column;
  min-width: 9.5rem;
  padding: .25rem;
  border: 1px solid #dbe2ea;
  border-radius: 6px;
  background: #fff;
  box-shadow: 0 8px 24px rgb(15 23 42 / 14%);
}
.sl-block__table-menu button {
  padding: .4rem .55rem;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: .78rem;
  text-align: left;
  cursor: pointer;
}
.sl-block__table-menu button:hover { background: var(--iwiki-primary-soft, #eef4ff); color: var(--iwiki-primary, #3370ff); }
.sl-block__table-add {
  position: fixed;
  z-index: 20;
  width: 22px;
  height: 22px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 1px solid var(--iwiki-border, #d7dbe2);
  border-radius: 50%;
  background: #fff;
  color: var(--iwiki-muted-fg, #64748b);
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
  box-shadow: 0 1px 3px rgb(15 23 42 / 12%);
}
.sl-block__table-add:hover {
  border-color: var(--iwiki-primary, #3370ff);
  color: var(--iwiki-primary, #3370ff);
}
.sl-block__table-del {
  position: fixed;
  z-index: 21;
  width: 22px;
  height: 22px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 1px solid #cbd5e1;
  border-radius: 999px;
  background: #fff;
  color: #64748b;
  cursor: pointer;
  box-shadow: 0 1px 3px rgb(15 23 42 / 12%);
}
.sl-block__table-del:hover {
  border-color: #fca5a5;
  background: #fef2f2;
  color: #b91c1c;
}
.sl-block__table-menu-danger {
  margin-top: .15rem;
  border-top: 1px solid #eef2f7;
  border-radius: 0 0 4px 4px !important;
  color: #b91c1c !important;
}
.sl-block__table-menu-danger:hover {
  background: #fef2f2 !important;
  color: #b91c1c !important;
}
.sl-block__canvas :deep(.ProseMirror) { outline: none; }
.sl-block__canvas :deep(.ProseMirror-focused) { outline: none; }
/* 评论锚点：红虚线（与阅读端 .anno-mark--comment 同一观感），点击可定位评论卡 */
.sl-block__canvas :deep(.sl-anno-anchor) {
  border-bottom: 2px dashed rgba(224, 79, 79, 0.85);
  background: rgba(224, 79, 79, 0.05);
  cursor: pointer;
}
.sl-block__canvas :deep(.sl-anno-anchor:hover) { background: rgba(224, 79, 79, 0.1); }
.sl-block__canvas :deep(.sl-anno-anchor--active) { background: rgba(224, 79, 79, 0.18); }
/* 原文已被修改：锚点变灰点线（评论卡上会标注「原文已修改」） */
.sl-block__canvas :deep(.sl-anno-anchor--drift) {
  border-bottom: 2px dotted rgba(100, 116, 139, 0.7);
  background: rgba(148, 163, 184, 0.1);
}
/*
 * 正文排版。ProseMirror 节点由 Tiptap 运行时创建，拿不到 scoped 的 data-v 属性，
 * 因此必须从模板里的 .sl-block__canvas 用 :deep() 往下选——直接写
 * .sl-block__content :deep(x) 是匹配不上的（这也是表格没边框、字号不对的原因）。
 * 这里与阅读端 SlMarkdownView 使用同一组 tokens（--sl-doc-*），保证「编辑所见 = 发布所见」。
 */
.sl-block__canvas :deep(.sl-block__content) {
  min-height: 60vh;
  outline: none;
  color: var(--sl-text-primary, #18181b);
  font-size: var(--sl-doc-font-size, 15px);
  /* 行高/段距与阅读端共用 tokens.css 的 --sl-prose-*（原先 1.6 太松散，没有 Word 的手感） */
  line-height: var(--sl-prose-line-height, 1.45);
  letter-spacing: var(--sl-doc-letter-spacing, -0.01em);
}
.sl-block__canvas :deep(.sl-block__content):empty::before,
.sl-block__canvas :deep(.is-empty)::before {
  content: v-bind('props.placeholder');
  color: #94a3b8;
  pointer-events: none;
}

/* 块级：段落与标题（与阅读端 .sl-md-h 同刻度，标题为正体、无斜体） */
.sl-block__canvas :deep(p) { margin: 0 0 var(--sl-prose-para-gap, 0.4rem); }
/*
 * 标题：每一级都要明显强过正文——字号不小于正文、字重统一 700（650 非标准值，
 * 单一字重字体下会被浏览器取整掉粗细差异）、颜色比正文更深。
 * 刻度走 tokens.css 的 --sl-doc-*（与阅读端 SlMarkdownView/SlDocViewer 同源）。
 */
.sl-block__canvas :deep(h1), .sl-block__canvas :deep(h2), .sl-block__canvas :deep(h3),
.sl-block__canvas :deep(h4), .sl-block__canvas :deep(h5), .sl-block__canvas :deep(h6) {
  font-weight: var(--sl-doc-heading-weight, 700);
  letter-spacing: var(--sl-doc-heading-letter-spacing, -0.02em);
  font-style: normal;
  color: #0f172a;
}
.sl-block__canvas :deep(h1) { font-size: var(--sl-doc-h1, 1.75rem); margin: 0 0 1rem; line-height: 1.3; padding-bottom: 0.65rem; border-bottom: 1px solid var(--sl-border-subtle, #eef2f7); }
.sl-block__canvas :deep(h2) { font-size: var(--sl-doc-h2, 1.375rem); margin: 2rem 0 .75rem; line-height: 1.35; }
.sl-block__canvas :deep(h3) { font-size: var(--sl-doc-h3, 1.1875rem); margin: 1.5rem 0 .55rem; }
.sl-block__canvas :deep(h4) { font-size: var(--sl-doc-h4, 1.0625rem); margin: 1.25rem 0 .45rem; }
.sl-block__canvas :deep(h5) { font-size: var(--sl-doc-h5, 1rem); margin: 1.1rem 0 .35rem; }
.sl-block__canvas :deep(h6) { font-size: var(--sl-doc-h6, 0.9375rem); margin: 1rem 0 .3rem; color: #1f2937; }
/*
 * 图注 / 表注 / 视频注在编辑器内的显示（widget 装饰，见 caption-widgets.ts）。
 * pointer-events: none 是关键——点击会直接穿过它落到文档上，
 * 不影响图片 / 表格的选中；user-select: none 避免拖选时把图注文字裹进去。
 */
.sl-block__canvas :deep(.sl-caption-widget) {
  pointer-events: none;
  user-select: none;
  margin: -0.35rem 0 0.6rem;
  color: #64748b;
  font-size: 0.8125rem;
  line-height: 1.5;
  text-align: center;
}
.sl-block__canvas :deep(ul) { padding-left: 1.35rem; margin: 0 0 var(--sl-prose-para-gap, 0.4rem); }
/* 有序列表标记右对齐、向左伸展：两位数序号（"10."）比 1.35rem 宽，画布左右内边距为 0 时会被左缘裁掉（"10."→"0."），多留一档 */
.sl-block__canvas :deep(ol) { padding-left: 2rem; margin: 0 0 var(--sl-prose-para-gap, 0.4rem); }
.sl-block__canvas :deep(li) { margin-bottom: .2rem; line-height: var(--sl-prose-line-height, 1.45); }

/* 引用 / 分隔线：与阅读端同一套几何，逐段等高 */
.sl-block__canvas :deep(blockquote) {
  margin: 0 0 1rem;
  padding: 0.75rem 1rem;
  border-left: 3px solid #93c5fd;
  background: linear-gradient(90deg, #f8fbff, #f8fafc);
  border-radius: 0 0.5rem 0.5rem 0;
  color: #475569;
}
.sl-block__canvas :deep(blockquote p:last-child) { margin-bottom: 0; }
.sl-block__canvas :deep(hr) {
  border: none;
  height: 1px;
  background: linear-gradient(90deg, transparent, #e2e8f0 20%, #e2e8f0 80%, transparent);
  margin: 1.75rem 0;
}

/* 代码 */
.sl-block__canvas :deep(pre) { overflow: auto; max-height: 34rem; padding: 0.95rem 1rem; border-radius: 0.7rem; background: #0f172a; color: #e2e8f0; margin: 0 0 1rem; border: 1px solid #1e293b; font-family: var(--sl-font-mono, ui-monospace, monospace); font-size: 0.8125rem; line-height: 1.65; }
.sl-block__canvas :deep(code) { font-family: var(--sl-font-mono, ui-monospace, monospace); }
.sl-block__canvas :deep(:not(pre) > code) { font-size: 0.88em; padding: .1em .4em; border-radius: 0.3rem; background: #f1f5f9; color: #0f172a; }

/* 表格：边框、内边距、长文本换行与行高自适应（高度与阅读端一致） */
.sl-block__canvas :deep(.tableWrapper) { overflow-x: auto; margin: 0 0 1rem; }
.sl-block__canvas :deep(table) { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 0.875rem; }
.sl-block__canvas :deep(td),
.sl-block__canvas :deep(th) {
  position: relative;
  min-width: 3rem;
  /* 空单元格也要保持和 Excel 一样的行高，不能塌成一条线（与阅读端 2.5rem 一致） */
  height: 2.5rem;
  padding: .6rem .85rem;
  border: 1px solid #cbd5e1;
  vertical-align: top;
  line-height: var(--sl-prose-line-height, 1.45);
  white-space: normal;
  word-break: break-word;
  overflow-wrap: anywhere;
}
.sl-block__canvas :deep(th) { background: #f8fafc; font-weight: 600; text-align: left; color: #334155; white-space: nowrap; }
.sl-block__canvas :deep(th p), .sl-block__canvas :deep(td p) { margin: 0; min-height: 1.5em; }
.sl-block__canvas :deep(.selectedCell) { outline: none; }
.sl-block__canvas :deep(.selectedCell)::after { border: 0; }
.sl-block__canvas :deep(.column-resize-handle) { background: var(--iwiki-primary, #3370ff); width: 2px; }
.sl-block__bubble { position: absolute; z-index: 10; display: flex; gap: .2rem; padding: .25rem; border: 1px solid #334155; border-radius: 6px; background: #0f172a; box-shadow: 0 5px 18px rgb(15 23 42 / 22%); width: max-content; box-sizing: border-box; }
/* 绝对定位的 shrink-to-fit 在贴右时会按容纳块剩余宽度挤压气泡，按钮文字会逐字竖排——max-content 保宽度，定位侧再做右缘钳制 */
/* 插入流：行首「+」与插入面板（与富文档编辑器同一套观感） */
.sl-block__plus { position: fixed; z-index: 9998; width: 22px; height: 22px; display: inline-flex; align-items: center; justify-content: center; padding: 0; border: none; border-radius: 6px; background: transparent; color: #98a2b3; font-size: 1.0625rem; line-height: 1; cursor: pointer; transition: background-color .12s ease, color .12s ease; }
.sl-block__plus:hover { background: var(--iwiki-muted, #f2f4f7); color: var(--iwiki-primary, #3370ff); }
.sl-block__insert-panel { position: fixed; z-index: 9998; width: 272px; max-height: 400px; overflow-y: auto; padding: .5rem .5rem .6rem; border: 1px solid var(--iwiki-border-subtle, #e5e7eb); border-radius: 12px; background: #fff; box-shadow: 0 12px 32px rgb(15 23 42 / 14%); }
.sl-block__insert-group { margin: .25rem .5rem .35rem; color: #94a3b8; font-size: .75rem; }
.sl-block__insert-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 2px; }
.sl-block__insert-item { display: flex; align-items: center; gap: .5rem; padding: .4rem .5rem; border: none; border-radius: 8px; background: transparent; color: var(--iwiki-fg, #111827); font: inherit; font-size: .8125rem; text-align: left; cursor: pointer; }
.sl-block__insert-item:hover { background: var(--iwiki-muted, #f3f4f6); }
.sl-block__insert-ico { flex: none; width: 20px; text-align: center; color: #64748b; font-size: .75rem; }
.sl-block__insert-fallback { display: flex; align-items: center; gap: .375rem; padding: 0 .5rem; }
.sl-block__insert-select { flex: 1; min-width: 0; padding: .25rem .4rem; border: 1px solid var(--iwiki-border-subtle, #e5e7eb); border-radius: 8px; background: #fff; color: #334155; font: inherit; font-size: .8125rem; }
.sl-block__insert-aligns { display: inline-flex; align-items: center; gap: 2px; }
.sl-block__insert-align { display: inline-flex; align-items: center; justify-content: center; padding: .25rem .3rem; border: none; border-radius: 6px; background: transparent; color: #64748b; cursor: pointer; }
.sl-block__insert-align:hover { background: var(--iwiki-muted, #f3f4f6); }
.sl-block__insert-align--on { color: var(--iwiki-primary, #3370ff); background: var(--iwiki-primary-soft, #eef4ff); }
.sl-block__bubble button { border: 0; border-radius: 4px; padding: .25rem .4rem; background: transparent; color: #fff; font: inherit; font-size: .72rem; cursor: pointer; }
.sl-block__bubble button:hover { background: rgb(255 255 255 / 15%); }
.sl-block__bubble-font { border: 0; border-radius: 4px; padding: .22rem .25rem; background: transparent; color: #fff; font: inherit; font-size: .72rem; cursor: pointer; max-width: 5.5rem; }
.sl-block__bubble-font option { color: #0f172a; }
/* 链接弹层：贴着工具栏下方的小输入条 */
.sl-block__linkpop { position: absolute; z-index: 30; top: 3rem; left: 1.5rem; display: flex; gap: .35rem; align-items: center; padding: .4rem; border: 1px solid #cbd5e1; border-radius: 6px; background: #fff; box-shadow: 0 5px 18px rgb(15 23 42 / 18%); }
.sl-block__linkpop-input { width: 11rem; padding: .28rem .45rem; border: 1px solid #dbe2ea; border-radius: 4px; font: inherit; font-size: .75rem; }
.sl-block__linkpop-input:disabled { background: #f1f5f9; color: #94a3b8; }
.sl-block__linkpop button { border: 1px solid #dbe2ea; border-radius: 4px; padding: .26rem .5rem; background: #fff; color: #334155; font: inherit; font-size: .72rem; cursor: pointer; }
.sl-block__linkpop button:hover { background: #f8fafc; }
.sl-block__linkpop-ok { background: var(--iwiki-primary-soft, #eef4ff) !important; border-color: #93b4ff !important; color: #1d4ed8 !important; }
.sl-block__tablebar { display: flex; flex-wrap: wrap; align-items: center; gap: .25rem; padding: .35rem 1.5rem; border-bottom: 1px solid #e5e7eb; background: #f8fafc; }
.sl-block__tablebar-label { color: #64748b; font-size: .72rem; font-weight: 600; margin-right: .15rem; }
.sl-block__tablebar button { border: 1px solid #dbe2ea; border-radius: 5px; background: #fff; color: #334155; padding: .22rem .45rem; font: inherit; font-size: .7rem; cursor: pointer; }
.sl-block__tablebar button:hover { background: #eef2f7; border-color: #94a3b8; }
.sl-block__tablebar-danger { color: #b91c1c !important; border-color: #fecaca !important; }
.sl-block__tablebar-danger:hover { background: #fef2f2 !important; }

/* 移动端（<=900px）：与阅读端 SlMarkdownView 的移动端刻度一致 */
@media (max-width: 900px) {
  .sl-block__canvas :deep(.sl-block__content) {
    font-size: var(--sl-doc-font-size-mobile, 16px);
    line-height: var(--sl-doc-line-height-mobile, 1.8);
    letter-spacing: 0;
  }
  .sl-block__canvas :deep(h1) { font-size: var(--sl-doc-h1-mobile, 1.5rem); margin-bottom: 0.875rem; }
  .sl-block__canvas :deep(h2) { font-size: var(--sl-doc-h2-mobile, 1.25rem); margin: 1.75rem 0 0.625rem; }
  .sl-block__canvas :deep(h3) { font-size: var(--sl-doc-h3-mobile, 1.0625rem); margin: 1.35rem 0 0.5rem; }
  .sl-block__canvas :deep(h4) { font-size: var(--sl-doc-h4-mobile, 1rem); }
  .sl-block__canvas :deep(ul) { padding-left: 1.15rem; }
  .sl-block__canvas :deep(ol) { padding-left: 2rem; }
  .sl-block__canvas :deep(blockquote) { padding: 0.625rem 0.75rem; }
}

.sl-block__mobile-bar{display:none}
@media(max-width:900px){.sl-block__mobile-bar{display:flex;gap:8px;padding:6px 12px;border-bottom:1px solid #eef0f3}.sl-block__mobile-bar button{min-height:44px;padding:0 12px;border:1px solid #dbe2ea;border-radius:8px;background:white;color:#475569;font:inherit;font-size:14px}.sl-block:not(.sl-block--tools-open) .sl-block__chrome{display:none}}
@media(hover:none) and (pointer:coarse){.sl-block__plus{width:44px;height:44px;background:white;box-shadow:0 2px 10px #0f172a12}.sl-block__insert-item{min-height:44px}.sl-block__tablebar{overflow-x:auto;flex-wrap:nowrap}.sl-block__tablebar button{min-height:44px;white-space:nowrap;flex:none}}
@media(max-width:640px){.sl-block__insert-panel,.sl-block__insert{left:12px!important;right:12px;max-width:calc(100vw - 24px);width:auto!important;max-height:65dvh;overflow:auto}}

</style>
