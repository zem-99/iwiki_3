import { ref } from 'vue';

/**
 * 氛围守则全文的开关状态：只从首页横幅手动打开，绝不自动弹出。
 * （曾经的「登录自动弹一次」因打扰太大被移除——需要回看时点首页横幅即可。）
 */
const open = ref(false);

export function useProductRules() {
  return {
    open,
    openRules: () => { open.value = true; },
    closeRules: () => { open.value = false; },
  };
}
