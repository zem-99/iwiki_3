import { defineAsyncComponent, type App } from 'vue';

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
import SlAvatar from './components/SlAvatar.vue';
import SlCopyField from './components/SlCopyField.vue';
import SlTree from './components/SlTree.vue';
import SlSpinner from './components/SlSpinner.vue';
import SlPagination from './components/SlPagination.vue';
import { longPress } from './directives/long-press';
import './styles/tokens.css';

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
  SlMarkdownView: defineAsyncComponent(() => import('./components/SlMarkdownView.vue')),
  SlMarkdownEditor: defineAsyncComponent(() => import('./components/SlMarkdownEditor.vue')),
  SlMarkdownSplitEditor: defineAsyncComponent(() => import('./components/SlMarkdownSplitEditor.vue')),
  SlBlockEditor: defineAsyncComponent(() => import('./components/SlBlockEditor.vue')),
  SlVideoInsertDialog: defineAsyncComponent(() => import('./components/SlVideoInsertDialog.vue')),
  SlDocViewer: defineAsyncComponent(() => import('./components/SlDocViewer.vue')),
  SlImageViewer: defineAsyncComponent(() => import('./components/SlImageViewer.vue')),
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
