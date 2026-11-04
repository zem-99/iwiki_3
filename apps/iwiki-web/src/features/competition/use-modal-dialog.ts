import { onBeforeUnmount, watch, type Ref } from 'vue';

/**
 * 用 showModal() 打开状态驱动的 <dialog>。
 * 只写 :open 属性的 <dialog> 没有 top layer，会按静态位置落在文档末尾（页面最底部）；
 * showModal() 才能获得真正的浮层与 ::backdrop。ESC / 原生关闭按钮会触发 close 事件，
 * 由组件自身的 @close 把状态置回 false，这里不再反向写状态。
 */
export function useModalDialog(open: Ref<boolean>, element: Ref<HTMLDialogElement | undefined>) {
  watch(open, (value) => {
    const dialog = element.value;
    if (!dialog) return;
    if (value && !dialog.open) dialog.showModal();
    else if (!value && dialog.open) dialog.close();
  });
  onBeforeUnmount(() => {
    const dialog = element.value;
    if (dialog?.open) dialog.close();
  });
}
