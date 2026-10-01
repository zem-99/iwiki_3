import { ref } from 'vue';

/**
 * 流程图画布的网格显示偏好。
 *
 * 阅读页把它做成页面级按钮（和分享/收藏/导出同一行），编辑器工具栏也有对应复选框，
 * 两边读写同一份状态并落到 localStorage，切换后立刻生效、刷新后保持。
 */
const GRID_KEY = 'iwiki-diagram-grid';

function read(): boolean {
  try {
    return window.localStorage.getItem(GRID_KEY) !== 'off';
  } catch {
    // 隐私模式下读不了 localStorage：默认不显示网格
    return false;
  }
}

const showGrid = ref(read());

function toggleGrid() {
  showGrid.value = !showGrid.value;
  try {
    window.localStorage.setItem(GRID_KEY, showGrid.value ? 'on' : 'off');
  } catch {
    /* 写不了就只在本次会话生效 */
  }
}

export function useDiagramGrid() {
  return { showGrid, toggleGrid };
}
