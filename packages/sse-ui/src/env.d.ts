declare module 'vue' {
  export interface GlobalComponents {
    SlAppShell: typeof import('./components/SlAppShell.vue')['default'];
    SlSidebar: typeof import('./components/SlSidebar.vue')['default'];
    SlTopBar: typeof import('./components/SlTopBar.vue')['default'];
    SlPageHeader: typeof import('./components/SlPageHeader.vue')['default'];
    SlBreadcrumb: typeof import('./components/SlBreadcrumb.vue')['default'];
    SlButton: typeof import('./components/SlButton.vue')['default'];
    SlInput: typeof import('./components/SlInput.vue')['default'];
    SlTextarea: typeof import('./components/SlTextarea.vue')['default'];
    SlBadge: typeof import('./components/SlBadge.vue')['default'];
    SlTag: typeof import('./components/SlTag.vue')['default'];
    SlCard: typeof import('./components/SlCard.vue')['default'];
    SlEmpty: typeof import('./components/SlEmpty.vue')['default'];
    SlAlert: typeof import('./components/SlAlert.vue')['default'];
    SlModal: typeof import('./components/SlModal.vue')['default'];
    SlAvatar: typeof import('./components/SlAvatar.vue')['default'];
    SlCopyField: typeof import('./components/SlCopyField.vue')['default'];
    SlTree: typeof import('./components/SlTree.vue')['default'];
    SlMarkdownView: typeof import('./components/SlMarkdownView.vue')['default'];
    SlMarkdownEditor: typeof import('./components/SlMarkdownEditor.vue')['default'];
    SlMarkdownSplitEditor: typeof import('./components/SlMarkdownSplitEditor.vue')['default'];
    SlBlockEditor: typeof import('./components/SlBlockEditor.vue')['default'];
    SlVideoInsertDialog: typeof import('./components/SlVideoInsertDialog.vue')['default'];
    SlSpinner: typeof import('./components/SlSpinner.vue')['default'];
  }
}

export {};
