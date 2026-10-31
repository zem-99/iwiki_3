import type { App } from 'vue';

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
import SlMarkdownView from './components/SlMarkdownView.vue';
import SlMarkdownEditor from './components/SlMarkdownEditor.vue';
import SlMarkdownSplitEditor from './components/SlMarkdownSplitEditor.vue';
import SlBlockEditor from './components/SlBlockEditor.vue';
import SlVideoInsertDialog from './components/SlVideoInsertDialog.vue';
import SlDocViewer from './components/SlDocViewer.vue';
import SlImageViewer from './components/SlImageViewer.vue';
import SlSpinner from './components/SlSpinner.vue';
import SlPagination from './components/SlPagination.vue';

import './styles/tokens.css';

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
  SlMarkdownView,
  SlMarkdownEditor,
  SlMarkdownSplitEditor,
  SlBlockEditor,
  SlVideoInsertDialog,
  SlDocViewer,
  SlImageViewer,
  SlSpinner,
  SlPagination,
};

export { normalizeMarkdownContent } from './markdown/normalize';
export { renderMarkdownToHtml } from './markdown/render-markdown';
export { parseVideoReference, videoEmbedIframeHtml } from './markdown/video-embed';
export { fitContentImages } from './utils/content-image-fit';
export { CaptionImage, captionOf } from './markdown/caption-image';
export { CaptionTable } from './markdown/caption-table';
export { CaptionWidgets } from './markdown/caption-widgets';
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
  SlMarkdownView,
  SlMarkdownEditor,
  SlMarkdownSplitEditor,
  SlBlockEditor,
  SlVideoInsertDialog,
  SlDocViewer,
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
