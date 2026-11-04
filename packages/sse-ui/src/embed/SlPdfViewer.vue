<script setup lang="ts">
/**
 * 文档内嵌 PDF 查看器（pdfjs-dist）。
 *
 * 万能文档里的 PDF 与 PPT（服务端转 PDF）共用这一个渲染器：
 * - 悬停时滚轮 → 上一页 / 下一页（左右翻页）；
 * - 容器足够宽时自动双页并排（宽屏阅读体验）；
 * - 底部工具条：页码跳转、上一页/下一页、双页开关、放映、下载。
 * 只渲染当前可见页（+-1 预取），长文档也不会卡。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import * as pdfjsLib from 'pdfjs-dist';
import { isPdfPreviewUrl } from './pdf-source';

/**
 * pdfjs worker：指向前端 public/ 下的 pdf.worker.min.mjs（随构建自动复制、随 dist 一起部署）。
 *
 * 之前用 `?url` 让 Vite 输出到 assets/，部署时一旦漏掉该文件（或前端挂在子路径下
 * 导致路径算错），worker 就 404，PDF 直接报 "Setting up fake worker failed" 整块打不开；
 * 尝试 `?worker&inline` 内联也被 Vite 对含动态导入的 ESM worker 回退成独立文件。
 * 放 public/ 根目录并用 document.baseURI 解析：文件必然随 dist 一起同步，且子路径部署也正确。
 */
// 用 CDN（jsDelivr）加载 worker，版本与已安装的 pdfjs-dist 严格一致（自动跟随，不用手改）。
// 原因：部署环境的前端静态服务在「主站 Nginx」上、开发者无权改配置，
// 自托管的 worker 文件一旦没同步上去就 404，PDF 直接罢工；CDN 则与部署解耦。
pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjsLib.version}/legacy/build/pdf.worker.min.mjs`;

const props = withDefaults(
  defineProps<{
    /** PDF 地址（/api/uploads/files/xxx.pdf） */
    url: string;
    name?: string;
    /** Optional same-origin worker for private/offline previews; legacy calls keep their default. */
    workerSrc?: string;
    /** 只读（查看页）下依然允许翻页/放映，只是不显示「移除」类操作 */
    readonly?: boolean;
    /** 连续平铺模式：全部页面纵向瀑布排列（资源页阅读形态），滚动翻页 */
    continuous?: boolean;
    /** 传入即显示「评论当页」按钮（宿主的页级评论入口），不传不渲染；连续模式下回调带页码 */
    onCommentPage?: (page?: number) => void;
  }>(),
  { name: '', readonly: false }
);

/** 翻页即上报（含滚轮/按键/按钮/放映全部入口）：宿主用它驱动「按页评论」的显隐 */
const emit = defineEmits<{ 'page-change': [page: number] }>();

/**
 * 懒加载前收到翻页请求（点页级评论卡时 PDF 可能还没进过视口）：
 * 先记下，加载完成后补跳，避免被 maxPage=1 钳到第 1 页而丢目标。
 */
let pendingGo: number | null = null;
function goToPage(target: number) {
  if (!doc.value) {
    pendingGo = target;
    return;
  }
  go(target);
}
/** 供宿主跳转（点击页级评论卡 → 翻到对应页） */
defineExpose({ go: goToPage });

const wrapRef = ref<HTMLElement | null>(null);
const canvasARef = ref<HTMLCanvasElement | null>(null);
const canvasBRef = ref<HTMLCanvasElement | null>(null);
/** 放映层独立 canvas：与内联视图共用一个 ref 名会互相覆盖 */
const presentCanvasRef = ref<HTMLCanvasElement | null>(null);
const doc = shallowRef<pdfjsLib.PDFDocumentProxy | null>(null);
/** v6 里 destroy 挂在 loadingTask 上（PDFDocumentProxy 不再直接暴露） */
const loadingTask = shallowRef<ReturnType<typeof pdfjsLib.getDocument> | null>(null);
const numPages = ref(0);
const page = ref(1);
const loading = ref(true);
const failed = ref('');
const wide = ref(false);
const renderTick = ref(0);

const maxPage = computed(() => Math.max(1, numPages.value));
const showSecond = computed(() => wide.value && page.value + 1 <= maxPage.value);
const secondPage = computed(() => page.value + 1);

let observer: ResizeObserver | null = null;
/** 懒渲染：还没进过视口就不加载 PDF */
let viewObserver: IntersectionObserver | null = null;
let started = false;
/** 上一次的容器宽度：只有宽度变化才重新判定双页，避免滚动条引起的抖动循环 */
let lastWidth = -1;
let rendering = false;
/** 每页渲染任务，切页时取消避免并发绘制同一个 canvas */
let renderTask: { cancel: () => void } | null = null;

/* ---------- 连续平铺模式（continuous）：全页瀑布 + 视口附近懒渲染 ---------- */
interface FlowPage { no: number; width: number; height: number; rendered: boolean; failed: boolean }
const flowPages = ref<FlowPage[]>([]);
const flowRef = ref<HTMLElement | null>(null);
const flowCanvases = new Map<number, HTMLCanvasElement>();
let flowObserver: IntersectionObserver | null = null;
let flowPageObserver: IntersectionObserver | null = null;
let flowTasks = new Map<number, { cancel: () => void }>();
let flowWidth = 0;
/** 当前页（滚动位置判定），驱动宿主的页级评论 */
const flowCurrent = ref(1);

async function renderFlowPage(pageNo: number) {
  const pdf = doc.value;
  const entry = flowPages.value.find(p => p.no === pageNo);
  const canvas = flowCanvases.get(pageNo);
  if (!pdf || !entry || !canvas || entry.rendered) return;
  try {
    const target = await pdf.getPage(pageNo);
    const host = flowRef.value;
    const availableW = Math.max(240, (host?.clientWidth ?? 720) - 44);
    const base = target.getViewport({ scale: 1 });
    const scale = Math.min(2.2, Math.max(0.4, availableW / base.width));
    const viewport = target.getViewport({ scale });
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.floor(viewport.width * ratio);
    canvas.height = Math.floor(viewport.height * ratio);
    canvas.style.width = `${Math.floor(viewport.width)}px`;
    canvas.style.height = `${Math.floor(viewport.height)}px`;
    // 该页真实高宽可能不同于第 1 页（混合页面尺寸的 PDF）：渲染前先修正占位高度，
    // 避免后续页沿用第 1 页宽高比导致的排版错位。
    entry.height = Math.floor(viewport.height);
    const task = target.render({
      canvas,
      viewport,
      transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
    } as Parameters<typeof target.render>[0]);
    flowTasks.set(pageNo, task);
    await task.promise;
    entry.rendered = true;
  } catch {
    flowTasks.delete(pageNo);
    // 渲染失败不再静默吞掉：此前占位格永远停在“第 N 页”，看起来就像“PDF 只有一页”。
    if (doc.value) entry.failed = true;
  }
}

/** 单页重试：IntersectionObserver 只在交叉状态变化时触发，失败后必须给手动入口。 */
function retryFlowPage(pageNo: number) {
  const entry = flowPages.value.find(p => p.no === pageNo);
  if (entry) entry.failed = false;
  void renderFlowPage(pageNo);
}

function setupFlowPages() {
  const pdf = doc.value;
  const host = flowRef.value;
  if (!pdf || !host) return;
  const width = Math.max(240, host.clientWidth - 44);
  const base = pdf.getPage(1).then(page1 => page1.getViewport({ scale: 1 }));
  base.catch(() => { failed.value = 'PDF 页面信息加载失败，请重试。'; });
  base.then(viewport => {
    if (!doc.value) return;
    const ratio = viewport.height / viewport.width;
    flowWidth = width;
    flowPages.value = Array.from({ length: numPages.value }, (_, i) => ({
      no: i + 1,
      width,
      height: Math.floor(width * ratio),
      rendered: false,
      failed: false,
    }));
    void nextTick(() => {
      flowObserver?.disconnect();
      // 与 viewObserver 同款环境守卫：无 IntersectionObserver 的宿主（测试桩/老内核）退化为直接渲染
      if (typeof IntersectionObserver === 'undefined') {
        for (const page of flowPages.value) void renderFlowPage(page.no);
        return;
      }
      flowObserver = new IntersectionObserver(entries => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const no = Number((entry.target as HTMLElement).dataset.page);
          void renderFlowPage(no);
        }
      }, { rootMargin: '600px 0px' });
      for (const el of Array.from(host.querySelectorAll<HTMLElement>('[data-page]'))) flowObserver.observe(el);
      window.setTimeout(() => { if (props.continuous) onFlowScroll(); }, 150);
    });
  });
}

function trackFlowCurrent() {
  const host = flowRef.value;
  if (!host) return;
  const center = window.innerHeight / 2;
  let current = flowCurrent.value;
  let best = Infinity;
  for (const el of Array.from(host.querySelectorAll<HTMLElement>('[data-page]'))) {
    const rect = el.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > window.innerHeight) continue;
    const dist = Math.abs(rect.top + rect.height / 2 - center);
    if (dist < best) { best = dist; current = Number(el.dataset.page); }
  }
  if (current !== flowCurrent.value) {
    flowCurrent.value = current;
    page.value = current;
    emit('page-change', current);
  }
}

function onFlowScroll() {
  if (!props.continuous) return;
  if (scrollThrottle) return;
  scrollThrottle = window.setTimeout(() => { scrollThrottle = 0; trackFlowCurrent(); }, 120);
}
let scrollThrottle = 0;
let privateWorker: pdfjsLib.PDFWorker | null = null;
let privateWorkerPort: Worker | null = null;
function stopPrivateWorker() {
  privateWorker?.destroy(); privateWorker = null;
  privateWorkerPort?.terminate(); privateWorkerPort = null;
}

async function load() {
  loading.value = true;
  failed.value = '';
  // 渲染前先校验地址：地址缺失/非法直接给友好提示，别让 pdfjs 把
  // "expected either 'data', 'range', or 'url'" 这类内部报错抛给用户。
  const rawUrl = String(props.url ?? '').trim();
  if (!isPdfPreviewUrl(rawUrl, window.location.origin)) {
    failed.value = rawUrl ? '文件地址无效，无法预览' : '缺少文件地址，无法预览';
    return;
  }
  try {
    void loadingTask.value?.destroy();
    stopPrivateWorker();
    if (props.workerSrc) {
      const workerUrl = new URL(props.workerSrc, document.baseURI);
      if (workerUrl.origin !== window.location.origin) throw new Error('私有预览需要同源 PDF worker');
      privateWorkerPort = new Worker(workerUrl.href, {type:'module'});
      privateWorker = pdfjsLib.PDFWorker.create({port:privateWorkerPort});
    }
    // Blob URLs do not provide a directory for decoder/font lookup. Serve the
    // matching PDF.js assets locally, respecting both root and /iwiki mounts.
    const assetBase = new URL(props.workerSrc || document.baseURI, document.baseURI);
    loadingTask.value = pdfjsLib.getDocument({
      url: rawUrl,
      wasmUrl: new URL('pdfjs/wasm/', assetBase).href,
      cMapUrl: new URL('pdfjs/cmaps/', assetBase).href,
      cMapPacked: true,
      standardFontDataUrl: new URL('pdfjs/standard_fonts/', assetBase).href,
      ...(privateWorker ? {worker:privateWorker} : {}),
    });
    const loaded = await loadingTask.value.promise;
    doc.value = loaded;
    numPages.value = loaded.numPages;
    page.value = 1;
    if (props.continuous) {
      flowCurrent.value = 1;
      flowTasks = new Map();
      setupFlowPages();
    } else {
      await render();
    }
    // 懒加载期间收到过的跳页请求：现在页数已知，补跳到位
    if (pendingGo !== null) {
      const target = pendingGo;
      pendingGo = null;
      goToPage(target);
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : '';
    failed.value = /expected either|Missing PDF|Invalid PDF/i.test(msg)
      ? '文件地址无效或文件不存在（可能上传未完成）'
      : /404|Not Found/i.test(msg)
        ? '文件不存在或已被删除'
        : msg || 'PDF 加载失败';
  } finally {
    loading.value = false;
  }
}

async function renderOne(canvas: HTMLCanvasElement | null, pageNo: number) {
  const pdf = doc.value;
  if (!canvas || !pdf) return;
  const target = await pdf.getPage(pageNo);
  const host = wrapRef.value;
  const base = target.getViewport({ scale: 1 });
  /**
   * 可用区域：
   * - 放映态：按屏幕尺寸等比铺满（两侧/上下只留黑边）——原来一律按嵌入块宽度算，
   *   导致全屏后画面仍只有一小块（max-width 只能封顶、不能放大）。
   * - 正文内：按容器宽度自适应，高度不限。
   */
  let availableW: number;
  let availableH = Number.POSITIVE_INFINITY;
  if (presenting.value) {
    availableW = Math.max(240, Math.floor(window.innerWidth * 0.96));
    availableH = Math.max(180, Math.floor(window.innerHeight * 0.86));
  } else {
    availableW = Math.max(240, (host?.clientWidth ?? 720) - (showSecond.value ? 44 : 22));
  }
  const scale = Math.min(2.2, Math.max(0.4, Math.min(availableW / base.width, availableH / base.height)));
  const viewport = target.getViewport({ scale });
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.floor(viewport.width * ratio);
  canvas.height = Math.floor(viewport.height * ratio);
  canvas.style.width = `${Math.floor(viewport.width)}px`;
  canvas.style.height = `${Math.floor(viewport.height)}px`;
  renderTask?.cancel();
  const task = target.render({
    canvas,
    viewport,
    transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
  } as Parameters<typeof target.render>[0]);
  renderTask = task;
  try {
    await task.promise;
  } catch {
    /* 取消渲染是正常流程 */
  }
}

async function render() {
  if (rendering) return;
  rendering = true;
  try {
    if (presenting.value) {
      await renderOne(presentCanvasRef.value, page.value);
    } else {
      await renderOne(canvasARef.value, page.value);
      if (showSecond.value) await renderOne(canvasBRef.value, secondPage.value);
    }
  } finally {
    rendering = false;
  }
}

function go(target: number) {
  const next = Math.min(Math.max(1, target), maxPage.value);
  if (props.continuous) {
    const el = flowRef.value?.querySelector(`[data-page="${next}"]`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    else pendingGo = next;
    page.value = next;
    emit('page-change', next);
    return;
  }
  if (next === page.value) return;
  page.value = next;
  renderTick.value += 1;
  void render();
  emit('page-change', next);
}
function prev() {
  go(page.value - 1);
}
function next() {
  go(page.value + 1);
}

/** 滚轮翻页：累积阈值 + 节流，兼容触控板惯性 */
let wheelAcc = 0;
let wheelLock = 0;
function onWheel(event: WheelEvent) {
  if (props.continuous) return;
  if (Math.abs(event.deltaY) < 1.5 && Math.abs(event.deltaX) < 1.5) return;
  event.preventDefault();
  event.stopPropagation();
  if (Date.now() < wheelLock) return;
  wheelAcc += event.deltaY !== 0 ? event.deltaY : event.deltaX;
  if (Math.abs(wheelAcc) < 30) return;
  wheelAcc = 0;
  wheelLock = Date.now() + 260;
  if (event.deltaY > 0 || event.deltaX > 0) next();
  else prev();
}

/* ---------- 放映：全屏逐页浏览 ---------- */
const presenting = ref(false);
/** 鼠标是否停在本 PDF 上：滚轮与键盘翻页都以此为前提 */
const hovering = ref(false);
const presentRootRef = ref<HTMLElement | null>(null);
async function present() {
  presenting.value = true;
  await nextTick();
  void render();
  try {
    await presentRootRef.value?.requestFullscreen?.();
  } catch {
    /* 全屏被拒时仍以覆盖层放映 */
  }
}
function exitPresent() {
  presenting.value = false;
  void nextTick(() => render());
}
function onPresentWheel(event: WheelEvent) {
  onWheel(event);
}
function onPresentKey(event: KeyboardEvent) {
  // 只在「放映中」或「鼠标停在本 PDF 上」时接管按键（与滚轮翻页一致）。
  // 否则会在正文编辑时抢走空格/方向键：空格打不进去、还翻页。
  if (!presenting.value && !hovering.value) return;
  if (event.key === 'Escape' || event.key === 'ArrowLeft' || event.key === 'PageUp') {
    if (event.key === 'Escape') exitPresent();
    else prev();
  } else if (event.key === 'ArrowRight' || event.key === 'PageDown' || event.key === ' ') {
    event.preventDefault();
    next();
  }
}
function onFullscreenChange() {
  if (!document.fullscreenElement) {
    exitPresent();
    return;
  }
  // 进入全屏后按新的屏幕尺寸重渲染一次，保证铺满且清晰
  if (presenting.value) void renderOne(presentCanvasRef.value, page.value);
}

function measureWide() {
  const host = wrapRef.value;
  if (!host) return;
  const width = host.clientWidth;
  // 关键：只有「容器宽度」变化才重新判定并渲染。
  // 早期版本对每次 ResizeObserver 回调都重渲染，而双页渲染会让容器出现横向滚动条、
  // clientWidth 随之变小 → 判回单页 → 滚动条消失 → 又变双页……宽度抖动造成无限重渲染，
  // 表现为「文档里一有 PDF 块页面就卡死」。
  if (width === lastWidth) return;
  lastWidth = width;
  if (props.continuous) {
    if (width === flowWidth || !doc.value) return;
    setupFlowPages();
    return;
  }
  const next = width >= 900;
  if (next === wide.value) return;
  wide.value = next;
  void render();
}

/** 加载失败后的手动重试入口（错误行内的「重试」按钮） */
function retryLoad() { started = true; void load(); }
/** 视口懒加载的兜底：预览区在折叠/被裁剪的容器里时 IntersectionObserver 可能永不触发（表现为一片空白），
 *  点击或悬停即开始加载，保证用户永远有办法把 PDF 拉起来。 */
function startNow() { if (started) return; started = true; void load(); }
function onEnter() { hovering.value = true; startNow(); }

onMounted(() => {
  window.addEventListener('scroll', onFlowScroll, { passive: true });
  observer = new ResizeObserver(measureWide);
  if (wrapRef.value) observer.observe(wrapRef.value);
  window.addEventListener('keydown', onPresentKey);
  document.addEventListener('fullscreenchange', onFullscreenChange);
  measureWide();

  // 懒渲染：进入视口附近才真正加载 PDF —— 一篇文档里可能有几十个嵌入块，
  // 全部同时 getDocument + render 会直接把页面拖死。
  const host = wrapRef.value;
  if (host && typeof IntersectionObserver !== 'undefined') {
    viewObserver = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        if (!started) {
          started = true;
          void load();
        }
        viewObserver?.disconnect();
        viewObserver = null;
      },
      { rootMargin: '400px 0px' },
    );
    viewObserver.observe(host);
  } else {
    started = true;
    void load();
  }
});
onBeforeUnmount(() => {
  observer?.disconnect();
  observer = null;
  viewObserver?.disconnect();
  viewObserver = null;
  window.removeEventListener('scroll', onFlowScroll);
  window.removeEventListener('keydown', onPresentKey);
  document.removeEventListener('fullscreenchange', onFullscreenChange);
  renderTask?.cancel();
  flowObserver?.disconnect(); flowObserver = null;
  flowPageObserver?.disconnect(); flowPageObserver = null;
  for (const task of flowTasks.values()) task.cancel();
  flowTasks = new Map();
  void loadingTask.value?.destroy();
  stopPrivateWorker();
});
watch(() => props.url, load);
</script>

<template>
  <div
    ref="wrapRef"
    class="sl-pdf"
    :class="{ 'sl-pdf--wide': wide, 'sl-pdf--flow': continuous }"
    @wheel="onWheel"
    @mouseenter="onEnter"
    @click="startNow"
    @mouseleave="hovering = false"
  >
    <p v-if="failed" class="sl-pdf__error" role="alert">{{ failed }} <button type="button" class="sl-pdf__btn" @click.stop="retryLoad">重试</button></p>
    <p v-else-if="loading || !started" class="sl-pdf__loading">
      {{ started ? 'PDF 加载中…' : '滚动到这里即加载 PDF' }}
    </p>

    <div v-if="continuous" ref="flowRef" class="sl-pdf__flow" @scroll="onFlowScroll">
      <div
        v-for="p in flowPages"
        :key="p.no"
        class="sl-pdf__flow-page"
        :data-page="p.no"
        :style="{ height: p.height + 'px' }"
      >
        <canvas :ref="el => { if (el) flowCanvases.set(p.no, el as HTMLCanvasElement); }" class="sl-pdf__canvas" v-show="p.rendered" />
        <span v-if="p.failed && !p.rendered" class="sl-pdf__flow-failed">第 {{ p.no }} 页渲染失败<button type="button" class="sl-pdf__btn" @click.stop="retryFlowPage(p.no)">重试</button></span>
        <span v-else-if="!p.rendered" class="sl-pdf__flow-loading">第 {{ p.no }} 页</span>
        <button
          v-if="props.onCommentPage"
          type="button"
          class="sl-pdf__flow-comment"
          :title="`评论第 ${p.no} 页`"
          @click.stop="props.onCommentPage(p.no)"
        >💬 评论本页</button>
        <span class="sl-pdf__flow-no">{{ p.no }} / {{ maxPage }}</span>
      </div>
    </div>

    <template v-else>
    <div class="sl-pdf__pages">
      <canvas ref="canvasARef" class="sl-pdf__canvas" />
      <canvas v-if="showSecond" ref="canvasBRef" class="sl-pdf__canvas" />
    </div>

    <div class="sl-pdf__bar" @wheel.stop>
      <button type="button" class="sl-pdf__btn" :disabled="page <= 1" title="上一页" @click="prev">‹</button>
      <span class="sl-pdf__count">{{ page }} / {{ maxPage }}</span>
      <button type="button" class="sl-pdf__btn" :disabled="page >= maxPage" title="下一页" @click="next">›</button>
      <span class="sl-pdf__hint">悬停滚轮翻页</span>
      <button v-if="props.onCommentPage" type="button" class="sl-pdf__btn" title="评论当前显示的这一页" @click="props.onCommentPage()">
        💬 评论当页
      </button>
      <button type="button" class="sl-pdf__btn" title="全屏放映" @click="present">▶ 放映</button>
      <a class="sl-pdf__btn sl-pdf__btn--link" :href="url" :download="name || ''" title="下载源文件">下载</a>
    </div>
    </template>

    <div v-if="continuous && started && !failed" class="sl-pdf__bar" @wheel.stop>
      <span class="sl-pdf__count">当前第 {{ flowCurrent }} / {{ maxPage }} 页</span>
      <button v-if="props.onCommentPage" type="button" class="sl-pdf__btn" :title="`评论第 ${flowCurrent} 页`" @click="props.onCommentPage(flowCurrent)">
        💬 评论本页
      </button>
      <button type="button" class="sl-pdf__btn" title="全屏放映" @click="present">▶ 放映</button>
      <a class="sl-pdf__btn sl-pdf__btn--link" :href="url" :download="name || ''" title="下载源文件">下载</a>
    </div>

    <Teleport to="body">
      <div
        v-if="presenting"
        ref="presentRootRef"
        class="sl-pdf-present"
        @wheel="onPresentWheel"
        @click="exitPresent"
      >
        <div class="sl-pdf-present__stage" @click.stop>
          <canvas ref="presentCanvasRef" class="sl-pdf-present__canvas" />
        </div>
        <div class="sl-pdf-present__bar" @click.stop>
          <button type="button" @click="prev" :disabled="page <= 1">上一页</button>
          <span>{{ page }} / {{ maxPage }}</span>
          <button type="button" @click="next" :disabled="page >= maxPage">下一页</button>
          <button type="button" @click="exitPresent">退出</button>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.sl-pdf {
  position: relative;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 10px;
  background: #f3f5f9;
  padding: 0.5rem 0.5rem 2.2rem;
  overflow: hidden;
}
/* 连续平铺模式：全页瀑布自然滚动，工具栏吸附在视口底部 */
.sl-pdf--flow {
  overflow: visible;
  padding: 0.5rem 0.5rem 0.75rem;
}
.sl-pdf--flow .sl-pdf__bar {
  position: sticky;
  bottom: 0.5rem;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 999px;
  box-shadow: 0 4px 14px rgb(15 23 42 / 12%);
}
.sl-pdf__pages { display: flex; justify-content: center; gap: 0.5rem; }
.sl-pdf__canvas { display: block; box-shadow: 0 2px 12px rgb(15 23 42 / 14%); background: #fff; }
.sl-pdf__loading, .sl-pdf__error { margin: 1.4rem 0; text-align: center; font-size: 0.78rem; color: var(--iwiki-muted-fg, #6b7280); }
.sl-pdf__error { color: var(--iwiki-danger, #dc2626); }
.sl-pdf__bar {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.3rem 0.6rem;
  border-top: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  background: var(--iwiki-card, #fff);
  font-size: 0.72rem;
  color: var(--iwiki-fg-secondary, #475569);
}
.sl-pdf__btn {
  display: inline-flex;
  align-items: center;
  padding: 0.15rem 0.5rem;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 6px;
  background: var(--iwiki-card, #fff);
  color: inherit;
  font: inherit;
  font-size: 0.72rem;
  text-decoration: none;
  cursor: pointer;
}
.sl-pdf__btn:hover:not(:disabled) { border-color: var(--iwiki-primary-border, #c7d9ff); color: var(--iwiki-primary, #2563eb); }
.sl-pdf__btn:disabled { opacity: 0.45; cursor: not-allowed; }
.sl-pdf__count { font-variant-numeric: tabular-nums; }
.sl-pdf__hint { margin-left: auto; color: var(--iwiki-muted-fg, #6b7280); }
/* 放映层 */
.sl-pdf-present {
  position: fixed;
  inset: 0;
  z-index: 2000;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #111318;
}
.sl-pdf-present__stage { display: flex; align-items: center; justify-content: center; }
.sl-pdf-present__canvas {
  max-width: 96vw;
  max-height: 90vh;
  width: auto;
  height: auto;
  background: #fff;
  box-shadow: 0 18px 48px rgb(0 0 0 / 45%);
}
.sl-pdf-present__bar {
  position: absolute;
  left: 50%;
  bottom: 1.1rem;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.3rem 0.5rem;
  border-radius: 999px;
  background: rgb(255 255 255 / 14%);
  color: #fff;
  font-size: 0.76rem;
}
.sl-pdf-present__bar button {
  padding: 0.2rem 0.65rem;
  border: 0;
  border-radius: 999px;
  background: rgb(255 255 255 / 16%);
  color: #fff;
  font: inherit;
  font-size: 0.76rem;
  cursor: pointer;
}
.sl-pdf-present__bar button:disabled { opacity: 0.4; cursor: not-allowed; }

/* 连续平铺模式 */
.sl-pdf__flow { display: flex; flex-direction: column; gap: 0.75rem; }
.sl-pdf__flow-page {
  position: relative;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  background: #fff;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 6px;
  box-shadow: 0 2px 10px rgb(15 23 42 / 8%);
}
.sl-pdf__flow-page canvas { display: block; }
.sl-pdf__flow-loading {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  color: var(--iwiki-muted-fg, #6b7280);
  font-size: 0.78rem;
}
.sl-pdf__flow-failed {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  color: var(--iwiki-danger, #dc2626);
  font-size: 0.78rem;
}
.sl-pdf__flow-no {
  position: absolute;
  left: 0.6rem;
  bottom: 0.6rem;
  padding: 0.1rem 0.5rem;
  border-radius: 999px;
  background: rgb(15 23 42 / 55%);
  color: #fff;
  font-size: 0.68rem;
  font-variant-numeric: tabular-nums;
}
.sl-pdf__flow-comment {
  position: absolute;
  right: 0.6rem;
  top: 0.6rem;
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.25rem 0.6rem;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 999px;
  background: var(--iwiki-card, #fff);
  color: var(--iwiki-primary, #2563eb);
  font: inherit;
  font-size: 0.72rem;
  cursor: pointer;
  opacity: 0;
  transition: opacity var(--iwiki-duration, 0.16s) ease;
}
.sl-pdf__flow-page:hover .sl-pdf__flow-comment { opacity: 1; }
@media (hover: none) {
  .sl-pdf__flow-comment { opacity: 1; }
}
</style>
