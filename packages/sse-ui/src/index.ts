import { defineAsyncComponent, type App, type Component } from 'vue';

import SlAppShell from './components/SlAppShell.vue';
import SlSidebar from './components/SlSidebar.vue';
import SlTopBar from './components/SlTopBar.vue';
import SlPageHeader from './components/SlPageHeader.vue';
import SlBreadcrumb from './components/SlBreadcrumb.vue';
import SlButton from './components/SlButton.vue';
import SlInput from './components/SlInput.vue';
import SlTextarea from './components/SlTextarea.vue';
import SlBadge from './components/SlBadge.vue';
import SlTag from './components/SlTag.vue';
import SlCard from './components/SlCard.vue';
import SlEmpty from './components/SlEmpty.vue';
import SlAlert from './components/SlAlert.vue';
import SlModal from './components/SlModal.vue';
import SlActionSheet from './components/SlActionSheet.vue';
import { longPress } from './directives/long-press';
import SlAvatar from './components/SlAvatar.vue';
import SlCopyField from './components/SlCopyField.vue';
import SlTree from './components/SlTree.vue';
import SlVideoInsertDialog from './components/SlVideoInsertDialog.vue';
import SlImageViewer from './components/SlImageViewer.vue';
import SlSpinner from './components/SlSpinner.vue';
import SlPagination from './components/SlPagination.vue';

import './styles/tokens.css';

/**
 * 重型组件（编辑器 / 阅读器）单独懒加载。
 *
 * 这一层是整站的公共入口：`main.ts` 里 `app.use(SseUi)` 会把这里列出的组件**全部**
 * 静态打进入口 chunk。而 SlBlockEditor / SlDocViewer / SlMarkdown* 各自拖着
 * tiptap + prosemirror + lowlight + markdown-it + pdfjs + mermaid，导致入口包
 * 1.85 MB（gzip 598 KB）——连登录页都要先把编辑器栈解析完才能出第一帧。
 *
 * 改成 defineAsyncComponent 后：注册照旧（模板里 `<SlDocViewer>` 等全局名字不变），
 * 但代码只在该组件第一次渲染时才拉自己的 chunk。首屏不再为编辑器买单。
 */
const lazyComponents: Record<string, () => Promise<{ default: Component }>> = {
  SlMarkdownView: () => import('./components/SlMarkdownView.vue'),
  SlMarkdownEditor: () => import('./components/SlMarkdownEditor.vue'),
  SlMarkdownSplitEditor: () => import('./components/SlMarkdownSplitEditor.vue'),
  SlBlockEditor: () => import('./components/SlBlockEditor.vue'),
  SlDocViewer: () => import('./components/SlDocViewer.vue'),
};

// 命名导出保持原样（调用方 `import { SlBlockEditor } from '@sse/ui'` 不受影响）；
// 用 re-export 语法而不是先 import 再 export，避免入口模块被动加载这些组件。
export { default as SlMarkdownView } from './components/SlMarkdownView.vue';
export { default as SlMarkdownEditor } from './components/SlMarkdownEditor.vue';
export { default as SlMarkdownSplitEditor } from './components/SlMarkdownSplitEditor.vue';
export { default as SlBlockEditor } from './components/SlBlockEditor.vue';
export { default as SlDocViewer } from './components/SlDocViewer.vue';

export {
  SlAppShell,
  SlSidebar,
  SlTopBar,
  SlPageHeader,
  SlBreadcrumb,
  SlButton,
  SlInput,
  SlTextarea,
  SlBadge,
  SlTag,
  SlCard,
  SlEmpty,
  SlAlert,
  SlModal,
  SlActionSheet,
  SlAvatar,
  SlCopyField,
  SlTree,
  SlVideoInsertDialog,
  SlImageViewer,
  SlSpinner,
  SlPagination,
};

export { normalizeMarkdownContent } from './markdown/normalize';
/*
 * 以下三条**故意不再从 barrel 导出**：它们是编辑器/阅读器内部用的 Markdown 管线，
 * 但 `renderMarkdownToHtml` → `md-html` → `inline-align-mark` 会运行时 import
 * `@tiptap/core`，`CaptionImage/CaptionTable/CaptionWidgets` 本身就是 tiptap 节点。
 * barrel 被 `main.ts` 直接 import，这些导出会把整套 tiptap + prosemirror
 * 静态拖进入口 chunk（连登录页都要下载解析），而 app 侧一个都没用到。
 * 需要它们的组件（SlMarkdownView / SlBlockEditor / SlDocViewer）已改为懒加载，
 * 直接在组件内部 import 即可。
 *
 *   import { renderMarkdownToHtml } from './markdown/render-markdown';
 *   import { CaptionImage, captionOf } from './markdown/caption-image';
 *   import { CaptionTable } from './markdown/caption-table';
 *   import { CaptionWidgets } from './markdown/caption-widgets';
 */
export { parseVideoReference, videoEmbedIframeHtml } from './markdown/video-embed';
export { fitContentImages } from './utils/content-image-fit';
export {
  applyGlossaryHighlight,
  clearGlossaryHighlight,
  highlightGlossaryHtml,
  GLOSSARY_ID_ATTR,
  GLOSSARY_SPAN_CLASS,
} from './markdown/glossary-highlight';
export type { GlossaryHighlightTerm } from './markdown/glossary-highlight';

export type { TreeNode } from './components/SlTree.vue';
export type { BreadcrumbItem } from './components/SlBreadcrumb.vue';
export type { SidebarItem } from './components/SlSidebar.vue';
export type { ActionSheetItem } from './components/SlActionSheet.vue';

const components = {
  SlAppShell,
  SlSidebar,
  SlTopBar,
  SlPageHeader,
  SlBreadcrumb,
  SlButton,
  SlInput,
  SlTextarea,
  SlBadge,
  SlTag,
  SlCard,
  SlEmpty,
  SlAlert,
  SlModal,
  SlActionSheet,
  SlAvatar,
  SlCopyField,
  SlTree,
  SlVideoInsertDialog,
  SlImageViewer,
  SlSpinner,
  SlPagination,
};

export default {
  install(app: App) {
    app.directive('long-press', longPress);
    for (const [name, component] of Object.entries(components)) {
      app.component(name, component);
    }
    // 重型组件按需加载：注册名不变，chunk 在首次渲染时才请求
    for (const [name, loader] of Object.entries(lazyComponents)) {
      app.component(name, defineAsyncComponent(loader));
    }
  },
};

// 流程图嵌入块：类型与 Markdown 语法工具（app 里的嵌入 nodeView 需要用到）
export { parseDiagramConfig, diagramToMarkdown, parseDiagramMarkdown } from './embed/diagram-types';
export type { DiagramEmbedConfig, DiagramNodeItem, DiagramEdgeItem } from './embed/diagram-types';

// 文件直链前缀注入（生产环境后端挂在 /iwiki-api 下）
export { setFileBasePath, getFileBasePath } from './embed/embed-types';

// 触屏长按指令与媒体查询（release 线移动端适配）
export { longPress } from './directives/long-press';
export { useMediaQuery, useIsTouch } from './composables/useMediaQuery';
