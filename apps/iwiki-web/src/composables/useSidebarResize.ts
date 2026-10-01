import { onMounted, ref } from 'vue';

const STORAGE_KEY = 'iwiki-sidebar-width';
const MIN_W = 200;
const MAX_W = 520;
const DEFAULT_W = 248;

function clampWidth(w: number) {
  return Math.min(MAX_W, Math.max(MIN_W, w));
}

function applyWidth(w: number) {
  document.documentElement.style.setProperty('--iwiki-sidebar-w', `${w}px`);
}

export function useSidebarResize() {
  const width = ref(DEFAULT_W);
  const resizing = ref(false);

  onMounted(() => {
    const saved = Number(localStorage.getItem(STORAGE_KEY));
    if (Number.isFinite(saved) && saved > 0) {
      width.value = clampWidth(saved);
    }
    applyWidth(width.value);
  });

  function startResize(e: PointerEvent) {
    e.preventDefault();
    resizing.value = true;
    const startX = e.clientX;
    const startW = width.value;

    const onMove = (ev: PointerEvent) => {
      width.value = clampWidth(startW + ev.clientX - startX);
      applyWidth(width.value);
    };

    const onUp = () => {
      resizing.value = false;
      localStorage.setItem(STORAGE_KEY, String(width.value));
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
  }

  return { width, resizing, startResize };
}
