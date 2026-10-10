/**
 * PPT 文档状态层：把幻灯片数据挂在 Yjs 文档上。
 *
 * 关键取舍：**普通文档与协同文档用同一套代码**——普通模式用一份本地 Y.Doc
 * （不连网），协同模式换成协同房间那份 Y.Doc，所有编辑动作都通过 Y API 写入，
 * observeDeep 重建渲染快照。于是「多人在线协作」不需要在编辑器里写第二套逻辑，
 * 与协同富文档「CRDT 权威 + 快照投影」的思路一致。
 *
 * Y 结构：
 *   doc.getMap('slidesMeta')             → { size: '16_9' | '4_3' }
 *   doc.getArray('slides')               → 每页一个 Y.Map { id, layout, bgColor, elements }
 *      └ slide.get('elements')           → Y.Array<Y.Map>（元素级 CRDT）
 */
import { onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import * as Y from 'yjs';
import type { Slide, SlideElement, SlidesConfig, SlideSize, SlideTransition } from '@/types/slides';
import { SLIDE_BASE_SIZE } from '@/types/slides';
import { applyLayout, createSlideWithLayout } from './layouts';
import type { SlideTemplate } from './templates';

type YSlide = Y.Map<unknown>;
type YElements = Y.Array<Y.Map<unknown>>;

/** 本地事务标记：撤销栈只跟踪自己的改动，不把远端协作者的编辑撤掉 */
const LOCAL_ORIGIN = { source: 'iwiki-slides-local' };

export function useSlidesDoc(opts: {
  /** 协同模式：返回共享 Y.Doc（未同步完成时返回 null）；普通模式恒返回 null */
  getSharedDoc: () => Y.Doc | null;
  /** 空房间是否由本端播种（复用协同的选举结果） */
  canSeed: () => boolean;
  /** 初始内容（本地播种 / 协同空房间播种共用） */
  initial: () => SlidesConfig;
  /** 快照变化回调（用于对外 emit 保存） */
  onChange?: (config: SlidesConfig) => void;
}) {
  const doc = shallowRef<Y.Doc>(new Y.Doc());
  const config = ref<SlidesConfig>(opts.initial());
  /** 是否已接入协同文档 */
  const shared = ref(false);

  const slidesArray = () => doc.value.getArray<YSlide>('slides');
  const metaMap = () => doc.value.getMap<unknown>('slidesMeta');

  let boundDoc: Y.Doc | null = null;
  let undoManager: Y.UndoManager | null = null;

  /* ---------------- Y → JS 快照 ---------------- */
  function elementToJs(map: Y.Map<unknown>): SlideElement {
    const raw: Record<string, unknown> = {};
    map.forEach((value, key) => {
      raw[key] = value;
    });
    return raw as unknown as SlideElement;
  }

  function snapshot(): SlidesConfig {
    const size = (metaMap().get('size') as SlideSize) === '4_3' ? '4_3' : '16_9';
    const slides: Slide[] = slidesArray().map((smap) => {
      const els = smap.get('elements') as YElements | undefined;
      const slide: Slide = {
        id: String(smap.get('id') ?? ''),
        layout: String(smap.get('layout') ?? 'blank'),
        elements: els ? els.map(elementToJs) : [],
      };
      const bg = smap.get('bgColor');
      if (typeof bg === 'string' && bg) slide.background = { color: bg };
      const type = smap.get('transitionType');
      if (typeof type === 'string' && type !== 'none') {
        slide.transition = {
          type: type as SlideTransition['type'],
          duration: Number(smap.get('transitionDuration') ?? 500) || 500,
        };
      }
      return slide;
    });
    return { version: 2, size, slides };
  }

  function publish() {
    config.value = snapshot();
    opts.onChange?.(config.value);
  }

  /* ---------------- JS → Y ---------------- */
  function elementToY(el: SlideElement): Y.Map<unknown> {
    const map = new Y.Map<unknown>();
    for (const [key, value] of Object.entries(el)) {
      if (value !== undefined && value !== null) map.set(key, value);
    }
    return map;
  }

  function slideToY(slide: Slide): YSlide {
    const map = new Y.Map<unknown>();
    map.set('id', slide.id);
    map.set('layout', slide.layout);
    if (slide.background?.color) map.set('bgColor', slide.background.color);
    if (slide.transition) {
      map.set('transitionType', slide.transition.type);
      map.set('transitionDuration', slide.transition.duration ?? 500);
    }
    const els = new Y.Array<Y.Map<unknown>>();
    els.push(slide.elements.map(elementToY));
    map.set('elements', els);
    return map;
  }

  function writeConfig(target: Y.Doc, cfg: SlidesConfig) {
    target.transact(() => {
      target.getMap<unknown>('slidesMeta').set('size', cfg.size);
      target.getArray<YSlide>('slides').push(cfg.slides.map(slideToY));
    });
  }

  function findSlide(slideId: string): YSlide | undefined {
    return slidesArray().toArray().find((smap) => smap.get('id') === slideId);
  }
  function findElement(slideId: string, elementId: string): Y.Map<unknown> | undefined {
    const els = findSlide(slideId)?.get('elements') as YElements | undefined;
    return els?.toArray().find((m) => m.get('id') === elementId);
  }

  /* ---------------- 观察者：任何来源的变更都重建快照 ---------------- */
  function bind(target: Y.Doc) {
    if (boundDoc === target) return;
    unbind();
    boundDoc = target;
    target.on('afterTransaction', publish);
    // 撤销栈：只跟踪本端事务（LOCAL_ORIGIN），协同下不会撤掉别人的编辑
    undoManager = new Y.UndoManager([target.getArray('slides'), target.getMap('slidesMeta')], {
      trackedOrigins: new Set([LOCAL_ORIGIN]),
    });
  }
  function unbind() {
    undoManager?.destroy();
    undoManager = null;
    if (!boundDoc) return;
    boundDoc.off('afterTransaction', publish);
    boundDoc = null;
  }

  // 本地文档：写入初始内容后绑定
  writeConfig(doc.value, opts.initial());
  bind(doc.value);
  publish();

  // 协同文档就绪（首次 sync 完成）后切过去；空房间由播种端写入初始 deck
  watch(
    () => opts.getSharedDoc(),
    (sharedDoc) => {
      if (!sharedDoc || sharedDoc === doc.value) return;
      unbind();
      doc.value = sharedDoc;
      shared.value = true;
      if (slidesArray().length === 0 && opts.canSeed()) {
        writeConfig(sharedDoc, opts.initial());
      }
      bind(sharedDoc);
      publish();
    },
    { immediate: true, flush: 'post' }
  );

  // 播种选举可能晚于协同文档就绪：选举结果一到就补播种，避免房间一直空着
  watch(
    () => opts.canSeed(),
    (canSeed) => {
      if (!canSeed || !shared.value) return;
      if (slidesArray().length === 0) writeConfig(doc.value, opts.initial());
    }
  );

  onBeforeUnmount(unbind);

  /* ---------------- 编辑动作（全部写 Y，由观察者统一重建快照） ---------------- */
  const baseSize = () => SLIDE_BASE_SIZE[config.value.size];

  function addSlide(layoutKey = 'titleContent', index?: number) {
    const slide = createSlideWithLayout(layoutKey, baseSize());
    const at = index ?? slidesArray().length;
    doc.value.transact(() => slidesArray().insert(at, [slideToY(slide)]), LOCAL_ORIGIN);
    return slide.id;
  }

  function deleteSlide(slideId: string) {
    const arr = slidesArray();
    const sv = arr.toArray().find((smap) => smap.get('id') === slideId);
    if (!sv || arr.length <= 1) return;
    doc.value.transact(() => {
      arr.delete(arr.toArray().indexOf(sv), 1);
    }, LOCAL_ORIGIN);
  }

  /** 调整页序：Y.Array 没有 move，在同一事务里「先删后插」保证两端看到一致结果 */
  function moveSlide(from: number, to: number) {
    const arr = slidesArray();
    if (from === to || from < 0 || to < 0 || from >= arr.length || to > arr.length) return;
    const list = arr.toArray();
    const target = list[from];
    if (!target) return;
    // 已挂接的 Y.Map 不能删除后再次插入；先克隆，保留全部嵌套元素数据。
    const moved = target.clone();
    doc.value.transact(() => {
      arr.delete(from, 1);
      arr.insert(from < to ? to - 1 : to, [moved]);
    }, LOCAL_ORIGIN);
  }

  function duplicateSlide(slideId: string) {
    const src = config.value.slides.find((s) => s.id === slideId);
    if (!src) return;
    const clone: Slide = {
      ...src,
      id: createSlideWithLayout('blank', baseSize()).id,
      elements: src.elements.map((el) => ({ ...el })),
    };
    const at = config.value.slides.findIndex((s) => s.id === slideId) + 1;
    doc.value.transact(() => slidesArray().insert(at, [slideToY(clone)]), LOCAL_ORIGIN);
  }

  function applyLayoutToSlide(slideId: string, layoutKey: string) {
    const smap = findSlide(slideId);
    if (!smap) return;
    const next = applyLayout({ id: slideId, layout: layoutKey, elements: [] }, layoutKey, baseSize());
    doc.value.transact(() => {
      smap.set('layout', next.layout);
      const els = new Y.Array<Y.Map<unknown>>();
      els.push(next.elements.map(elementToY));
      smap.set('elements', els);
    }, LOCAL_ORIGIN);
  }

  function addElement(slideId: string, element: SlideElement) {
    const els = findSlide(slideId)?.get('elements') as YElements | undefined;
    if (!els) return;
    doc.value.transact(() => els.push([elementToY(element)]), LOCAL_ORIGIN);
  }

  function updateElement(slideId: string, elementId: string, patch: Partial<SlideElement>) {
    const target = findElement(slideId, elementId);
    if (!target) return;
    doc.value.transact(() => {
      for (const [key, value] of Object.entries(patch)) {
        if (value === undefined || value === null) target.delete(key);
        else target.set(key, value);
      }
    }, LOCAL_ORIGIN);
  }

  function removeElement(slideId: string, elementId: string) {
    const els = findSlide(slideId)?.get('elements') as YElements | undefined;
    const target = els?.toArray().find((m) => m.get('id') === elementId);
    if (!els || !target) return;
    doc.value.transact(() => els.delete(els.toArray().indexOf(target), 1), LOCAL_ORIGIN);
  }

  function setTransition(slideId: string, transition: SlideTransition) {
    const smap = findSlide(slideId);
    if (!smap) return;
    doc.value.transact(() => {
      smap.set('transitionType', transition.type);
      smap.set('transitionDuration', transition.duration ?? 500);
    }, LOCAL_ORIGIN);
  }

  function setBackground(slideId: string, color: string) {
    const smap = findSlide(slideId);
    if (!smap) return;
    doc.value.transact(() => {
      if (color) smap.set('bgColor', color);
      else smap.delete('bgColor');
    }, LOCAL_ORIGIN);
  }

  function setSize(size: SlideSize) {
    doc.value.transact(() => metaMap().set('size', size), LOCAL_ORIGIN);
  }

  /**
   * 应用设计模板：换背景与文字配色。
   * 传 slideId 只改那一页（默认行为，避免误改整篇）；不传则整篇应用。
   */
  function applyTemplate(tpl: SlideTemplate, slideId?: string) {
    const targets = slideId
      ? slidesArray().toArray().filter((smap) => smap.get('id') === slideId)
      : slidesArray().toArray();
    doc.value.transact(() => {
      for (const smap of targets) {
        smap.set('bgColor', tpl.background);
        const els = smap.get('elements') as YElements | undefined;
        els?.toArray().forEach((el, index) => {
          if (el.get('type') !== 'text') return;
          el.set('color', index === 0 ? tpl.titleColor : tpl.bodyColor);
        });
      }
    }, LOCAL_ORIGIN);
  }

  return {
    config,
    shared,
    undo: () => undoManager?.undo(),
    redo: () => undoManager?.redo(),
    canUndo: () => Boolean(undoManager?.canUndo()),
    canRedo: () => Boolean(undoManager?.canRedo()),
    addSlide,
    deleteSlide,
    duplicateSlide,
    moveSlide,
    applyLayoutToSlide,
    addElement,
    updateElement,
    removeElement,
    setTransition,
    setBackground,
    setSize,
    applyTemplate,
  };
}

export type SlidesDocApi = ReturnType<typeof useSlidesDoc>;
