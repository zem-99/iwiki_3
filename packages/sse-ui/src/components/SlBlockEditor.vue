<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { EditorContent, useEditor } from '@tiptap/vue-3';
import type { EditorEvents } from '@tiptap/core';
import { NodeSelection } from '@tiptap/pm/state';
import StarterKit from '@tiptap/starter-kit';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import { CaptionTable } from '../markdown/caption-table';
import { CaptionWidgets } from '../markdown/caption-widgets';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { CaptionImage, captionOf } from '../markdown/caption-image';
import { common, createLowlight } from 'lowlight';
import {
  defaultTableMarkdown,
  editableHtmlToMarkdown,
  markdownToEditableHtml,
} from '../markdown/md-html';
import { VideoEmbed } from '../markdown/video-node';
import SlVideoInsertDialog from './SlVideoInsertDialog.vue';

const props = withDefaults(
  defineProps<{
    modelValue?: string;
    /**
     * 结构化正文（编辑器文档 JSON）。有它就以此为准，Markdown 只作为检索/导出的投影，
     * 从而避免 Markdown 往返造成「编辑时和发布后不一致」。
     */
    docJson?: Record<string, unknown> | null;
    placeholder?: string;
    uploadImage?: (file: File, onProgress?: (percent: number) => void) => Promise<{ url: string; alt?: string }>;
  }>(),
  { modelValue: '', docJson: null, placeholder: '开始输入，或粘贴 Markdown…' }
);

const emit = defineEmits<{
  'update:modelValue': [value: string];
  'update:docJson': [value: Record<string, unknown>];
}>();
const lowlight = createLowlight(common);
const root = ref<HTMLElement | null>(null);
const composing = ref(false);
const dirtyDuringComposition = ref(false);
const pendingExternal = ref<string | null>(null);
const applyingExternal = ref(false);
const toolbar = ref<HTMLElement | null>(null);
const canvasRef = ref<HTMLElement | null>(null);
const bubbleVisible = ref(false);
const bubbleStyle = ref<Record<string, string>>({});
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

/** 结构化正文 → 编辑器初始文档；没有结构化正文时退回 Markdown */
function initialContent(): string | Record<string, unknown> {
  const doc = props.docJson;
  if (doc && typeof doc === 'object' && Array.isArray((doc as { content?: unknown }).content)) {
    // 深拷贝，避免直接持有父级响应式对象
    return JSON.parse(JSON.stringify(doc)) as Record<string, unknown>;
  }
  return markdownToHtml(props.modelValue);
}

function htmlToMarkdown() {
  const host = document.createElement('div');
  host.innerHTML = editor.value?.getHTML() ?? '';
  return editableHtmlToMarkdown(host);
}

const editor = useEditor({
  content: initialContent(),
  extensions: [
    StarterKit.configure({ codeBlock: false }),
    Link.configure({ openOnClick: false, autolink: true, linkOnPaste: true }),
    Placeholder.configure({ placeholder: props.placeholder }),
    VideoEmbed,
    // 图片：粘贴/拖入/选图后上传，节点里只存 URL；宽度交给样式约束。
    // 用 CaptionImage（在官方 Image 上加了一个 caption 属性，支持图注）
    CaptionImage.configure({ inline: false, allowBase64: false }),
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
      const images = imagesFrom((event as DragEvent).dataTransfer);
      if (!images.length) return false;
      event.preventDefault();
      const at = view.posAtCoords({ left: (event as DragEvent).clientX, top: (event as DragEvent).clientY });
      pendingPos = at?.pos ?? view.state.selection.from;
      void uploadImages(images);
      return true;
    },
  },
  onUpdate({ editor: instance }: EditorEvents['update']) {
    refreshTableAdd();
    if (applyingExternal.value) return;
    if (composing.value) {
      dirtyDuringComposition.value = true;
      return;
    }
    emit('update:modelValue', htmlToMarkdown());
    scheduleDocJsonCommit();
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

onBeforeUnmount(() => {
  flushDocJsonCommit();
});

/* ---------- 图注 / 表注 ---------- */
/** 当前选中的可加注对象：图片或表格（null 表示没选中，输入框不出现） */
const captionTarget = ref<'image' | 'table' | null>(null);
const captionDraft = ref('');

/** 选中图片 / 表格时把已有图注回填到工具栏输入框 */
function syncCaptionDraft() {
  const instance = editor.value;
  if (!instance || instance.isDestroyed) {
    captionTarget.value = null;
    return;
  }
  if (instance.isActive('image')) {
    captionTarget.value = 'image';
    captionDraft.value = captionOf(instance.getAttributes('image'));
    return;
  }
  if (instance.isActive('table')) {
    captionTarget.value = 'table';
    captionDraft.value = captionOf(instance.getAttributes('table'));
    return;
  }
  captionTarget.value = null;
}

function applyCaption() {
  const target = captionTarget.value;
  if (!target) return;
  const value = captionDraft.value.trim();
  run(
    () =>
      editor.value?.chain().focus().updateAttributes(target, { caption: value || null }).run() ??
      false
  );
}

function updateBubble() {
  const instance = editor.value;
  inTable.value = Boolean(instance?.isActive('table'));
  syncCaptionDraft();
  if (!instance || instance.isDestroyed || !root.value?.querySelector('.ProseMirror') || instance.state.selection.empty || composing.value) {
    bubbleVisible.value = false;
    return;
  }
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
}

function emitCommitted() {
  if (!editor.value) return;
  dirtyDuringComposition.value = false;
  // 结构化正文是权威存储；Markdown 是同一份内容的检索/导出投影
  emit('update:docJson', editor.value.getJSON() as Record<string, unknown>);
  emit('update:modelValue', htmlToMarkdown());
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
  if (!instance || value === htmlToMarkdown()) return;
  if (composing.value) {
    pendingExternal.value = value;
    return;
  }
  applyingExternal.value = true;
  try {
    instance.commands.setContent(markdownToHtml(value), { emitUpdate: false });
  } finally {
    applyingExternal.value = false;
  }
}

watch(
  () => props.modelValue,
  (value) => {
    // 有结构化正文时，Markdown 只是投影：外部 Markdown 变化不回灌编辑器
    if (props.docJson) return;
    const nextValue = value ?? '';
    if (nextValue === htmlToMarkdown()) return;
    applyExternal(nextValue);
  }
);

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

function toggleLink() {
  const instance = editor.value;
  if (!instance) return;
  const previous = instance.getAttributes('link').href as string | undefined;
  const href = window.prompt('链接地址', previous ?? 'https://');
  if (href === null) return;
  run(() => instance.chain().focus().extendMarkRange('link').setLink({ href }).run());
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
  editor.value?.commands.focus();
}

function onKeydown(event: KeyboardEvent) {
  if (event.isComposing) return;
  if (event.key === '/' && editor.value?.isActive('paragraph')) {
    // 斜杠命令先提供无侵入的键盘入口：输入 /code、/table、/todo 后按空格。
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    insertCode();
  }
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

function getSelectionMarkdownOffsets() {
  const instance = editor.value;
  if (!instance) return null;
  const { from, to } = instance.state.selection;
  const before = instance.state.doc.textBetween(0, from, '\n');
  const selected = instance.state.doc.textBetween(from, to, '\n');
  return { anchor: before.length, head: before.length + selected.length };
}

defineExpose({
  getEditorElement: () => root.value?.querySelector<HTMLElement>('.ProseMirror') ?? null,
  isFocused: () => Boolean(editor.value?.isFocused),
  getSelectionMarkdownOffsets,
  getMarkdownCaretRect: (offset: number) => {
    const instance = editor.value;
    if (!instance || instance.isDestroyed || !root.value?.querySelector('.ProseMirror')) return null;
    const pos = Math.min(instance.state.doc.content.size, Math.max(1, offset + 1));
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
</script>

<template>
  <div ref="root" class="sl-block" :class="{ 'sl-block--fullscreen': fullscreen }" @compositionstart="onCompositionStart" @compositionend="onCompositionEnd">
    <div class="sl-block__chrome" @mousedown="onChromeMouseDown">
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
      <button type="button" :class="{ 'sl-block__on': isActive('link') }" title="插入链接" @click="toggleLink">链接</button>

      <span class="sl-block__sep" aria-hidden="true" />
      <button type="button" :class="{ 'sl-block__on': isActive('bulletList') }" title="无序列表" @click="toggleBlock('bulletList')">列表</button>
      <button type="button" :class="{ 'sl-block__on': isActive('orderedList') }" title="有序列表" @click="toggleBlock('orderedList')">编号</button>
      <button type="button" :class="{ 'sl-block__on': isActive('blockquote') }" title="引用" @click="toggleBlock('blockquote')">引用</button>

      <span class="sl-block__sep" aria-hidden="true" />
      <button type="button" :class="{ 'sl-block__on': isActive('codeBlock') }" title="代码块" @click="toggleCodeBlock">代码块</button>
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
      <button type="button" title="插入表格" @click="insertTable">表格</button>
      <button type="button" title="插入集市视频" @click="openVideoDialog">视频</button>
      <button v-if="uploadImage" type="button" title="插入图片（也可以直接粘贴或把图片拖进来）" @click="pickImages">
        {{ uploading ? '上传中…' : '插图' }}
      </button>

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
    <div v-if="bubbleVisible" ref="toolbar" class="sl-block__bubble" :style="bubbleStyle">
      <button type="button" @click="toggleMark('bold')">粗体</button>
      <button type="button" @click="toggleMark('italic')">斜体</button>
      <button type="button" @click="toggleMark('code')">行内码</button>
      <button type="button" @click="toggleLink">链接</button>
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
    <div ref="canvasRef" class="sl-block__canvas" @keydown="onKeydown" @contextmenu="onTableContextMenu" @scroll.passive="refreshTableAdd">
      <div class="sl-block__paper">
        <EditorContent :editor="editor" class="sl-block__editor" />
      </div>
    </div>
    <SlVideoInsertDialog
      :model-value="videoDialogOpen"
      @update:model-value="onVideoDialogOpenChanged"
      @insert="insertVideo"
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
.sl-block__chrome { display: flex; flex-wrap: wrap; align-items: center; gap: .3rem; padding: .45rem 1.5rem; border-bottom: 1px solid #e5e7eb; background: #fff; }
.sl-block__chrome button, .sl-block__select, .sl-block__chrome select { border: 1px solid #dbe2ea; border-radius: 5px; background: #fff; color: #334155; padding: .3rem .5rem; font: inherit; font-size: .8125rem; cursor: pointer; }
.sl-block__chrome .sl-block__select { min-width: 6.5rem; padding: .3rem .45rem; }
.sl-block__chrome button:hover, .sl-block__chrome select:hover { background: #f8fafc; border-color: #94a3b8; }
.sl-block__chrome .sl-block__on { background: #eef4ff; border-color: #93b4ff; color: #1d4ed8; }
.sl-block__sep { width: 1px; height: 1rem; margin: 0 .1rem; background: #e2e8f0; }
.sl-block__mark { min-width: 1.7rem; padding: .28rem .35rem !important; font-weight: 600; }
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
  /* 与协同编辑的富文本（SlMarkdownEditor）保持同一套边距：白底、整幅、不留居中窄栏 */
  padding: 0.85rem 1.5rem 8rem;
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
/*
 * 正文排版。ProseMirror 节点由 Tiptap 运行时创建，拿不到 scoped 的 data-v 属性，
 * 因此必须从模板里的 .sl-block__canvas 用 :deep() 往下选——直接写
 * .sl-block__content :deep(x) 是匹配不上的（这也是表格没边框、字号不对的原因）。
 * 这里与阅读端 .iwiki-prose 使用同一组值，保证「编辑所见 = 发布所见」。
 */
.sl-block__canvas :deep(.sl-block__content) {
  min-height: 60vh;
  outline: none;
  color: #1f2937;
  font-size: 0.9375rem;
  /* 行高/段距与阅读端共用 tokens.css 的 --sl-prose-*（原先 1.6 太松散，没有 Word 的手感） */
  line-height: var(--sl-prose-line-height, 1.45);
}
.sl-block__canvas :deep(.sl-block__content):empty::before,
.sl-block__canvas :deep(.is-empty)::before {
  content: v-bind('props.placeholder');
  color: #94a3b8;
  pointer-events: none;
}

/* 块级：段落与标题 */
.sl-block__canvas :deep(p) { margin: 0 0 var(--sl-prose-para-gap, 0.4rem); }
/*
 * 标题：每一级都要明显强过正文——字号不小于正文（正文 0.9375rem）、字重加粗、颜色更深。
 * 原先 h4 与正文同字号，h5/h6 甚至比正文还小（0.875 / 0.8125 < 0.9375），
 * 再碰上只有单一字重的字体（腾讯体）连字重差异也没了，多级标题就彻底分不出来。
 */
.sl-block__canvas :deep(h1) { font-size: 1.625rem; font-weight: 700; font-style: italic; margin: 0 0 1rem; line-height: 1.35; letter-spacing: -0.02em; color: #0f172a; }
.sl-block__canvas :deep(h2) { font-size: 1.375rem; font-weight: 700; font-style: italic; margin: 2rem 0 .75rem; line-height: 1.4; color: #0f172a; }
.sl-block__canvas :deep(h3) { font-size: 1.1875rem; font-weight: 700; margin: 1.5rem 0 .5rem; color: #0f172a; }
.sl-block__canvas :deep(h4) { font-size: 1.0625rem; font-weight: 700; margin: 1.25rem 0 .4rem; color: #0f172a; }
.sl-block__canvas :deep(h5) { font-size: 1rem; font-weight: 700; margin: 1.1rem 0 .35rem; color: #0f172a; }
.sl-block__canvas :deep(h6) { font-size: .9375rem; font-weight: 700; margin: 1rem 0 .3rem; color: #1f2937; }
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
.sl-block__canvas :deep(ul), .sl-block__canvas :deep(ol) { padding-left: 1.5rem; margin: 0 0 0.6rem; }
.sl-block__canvas :deep(li) { margin-bottom: .2rem; }

/* 代码 */
.sl-block__canvas :deep(pre) { overflow: auto; max-height: 34rem; padding: 1rem; border-radius: 7px; background: #0f172a; color: #e2e8f0; }
.sl-block__canvas :deep(code) { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.sl-block__canvas :deep(:not(pre) > code) { padding: .1em .3em; border-radius: 3px; background: #eef2ff; }

/* 表格：边框、内边距、长文本换行与行高自适应 */
.sl-block__canvas :deep(.tableWrapper) { overflow-x: auto; margin: .6rem 0; }
.sl-block__canvas :deep(table) { width: 100%; border-collapse: collapse; table-layout: fixed; }
.sl-block__canvas :deep(td),
.sl-block__canvas :deep(th) {
  position: relative;
  min-width: 3rem;
  /* 空单元格也要保持和 Excel 一样的行高，不能塌成一条线 */
  height: 2.6rem;
  padding: .6rem .8rem;
  border: 1px solid #cbd5e1;
  vertical-align: top;
  line-height: 1.5;
  white-space: normal;
  word-break: break-word;
  overflow-wrap: anywhere;
}
.sl-block__canvas :deep(th) { background: #f4f5f7; font-weight: 600; text-align: left; }
.sl-block__canvas :deep(th p), .sl-block__canvas :deep(td p) { margin: 0; min-height: 1.5em; }
.sl-block__canvas :deep(.selectedCell) { outline: none; }
.sl-block__canvas :deep(.selectedCell)::after { border: 0; }
.sl-block__canvas :deep(.column-resize-handle) { background: var(--iwiki-primary, #3370ff); width: 2px; }
.sl-block__bubble { position: absolute; z-index: 10; display: flex; gap: .2rem; padding: .25rem; border: 1px solid #cbd5e1; border-radius: 6px; background: #0f172a; box-shadow: 0 5px 18px rgb(15 23 42 / 22%); }
.sl-block__bubble button { border: 0; border-radius: 4px; padding: .25rem .4rem; background: transparent; color: #fff; font: inherit; font-size: .72rem; cursor: pointer; }
.sl-block__bubble button:hover { background: rgb(255 255 255 / 15%); }
.sl-block__tablebar { display: flex; flex-wrap: wrap; align-items: center; gap: .25rem; padding: .35rem 1.5rem; border-bottom: 1px solid #e5e7eb; background: #f8fafc; }
.sl-block__tablebar-label { color: #64748b; font-size: .72rem; font-weight: 600; margin-right: .15rem; }
.sl-block__tablebar button { border: 1px solid #dbe2ea; border-radius: 5px; background: #fff; color: #334155; padding: .22rem .45rem; font: inherit; font-size: .7rem; cursor: pointer; }
.sl-block__tablebar button:hover { background: #eef2f7; border-color: #94a3b8; }
.sl-block__tablebar-danger { color: #b91c1c !important; border-color: #fecaca !important; }
.sl-block__tablebar-danger:hover { background: #fef2f2 !important; }
</style>
