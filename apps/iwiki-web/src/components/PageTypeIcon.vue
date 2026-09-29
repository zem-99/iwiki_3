<script setup lang="ts">
/**
 * 文档类型的线性图标。
 * 以前菜单里用的是 ▤ #_ ◇ 这类字符图标，显示效果随字体变化、看起来很不正式，
 * 统一换成同一套 24 栅格的描边图标，粗细与圆角一致。
 */
import type { PageType } from '@/stores/wiki';

withDefaults(defineProps<{ type: PageType; size?: number }>(), { size: 18 });

const PATHS: Record<PageType, string[]> = {
  // 文档：带折角的纸 + 文本行
  doc: ['M7 3.5h6.5L18 8v12.5H7z', 'M13.5 3.5V8H18', 'M9.5 12h6M9.5 15.5h6'],
  // Markdown：源码框 + M 与下箭头
  md: ['M3.5 6.5h17v11h-17z', 'M6.5 14.5V10l2.2 2.6L10.9 10v4.5', 'M15 10v4M13.2 12.4 15 14.4l1.8-2'],
  // 流程图：两个框 + 连线
  diagram: ['M3.5 4.5h6v4h-6z', 'M14.5 15.5h6v4h-6z', 'M9.5 6.5h3.5v11h1.5', 'M14.5 12.5h-4'],
  // 表格：网格
  table: ['M3.5 5.5h17v13h-17z', 'M3.5 10h17M9.5 10v8.5M15 10v8.5M3.5 14.2h17'],
  // PPT：投影幕布
  slides: ['M3.5 4.5h17v11h-17z', 'M12 15.5v3M8.5 20.5h7', 'M7 12l3-3 2 2 3.5-3.5'],
  // 简历：人像 + 条目
  resume: ['M9 4.5a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6', 'M4 19.5c0-2.9 2.2-5.2 5-5.2s5 2.3 5 5.2', 'M15.5 7.5h4.5M15.5 11h4.5M15.5 14.5h3'],
  // 万能文档：文档 + 嵌入卡片混排
  universal: ['M3.5 4.5h11v4.5h-11z', 'M3.5 11.5h17v8.5h-17z', 'M6 15h8M6 17.5h5'],
  // 画布：画框 + 形状
  canvas: ['M3.5 4.5h17v15h-17z', 'M8 9.5l2.5 2.5L8 14.5M13.5 15h4'],
};
</script>

<template>
  <svg
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.6"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path v-for="(d, index) in PATHS[type] ?? []" :key="index" :d="d" />
  </svg>
</template>
