<script setup lang="ts">
/**
 * 联系方式图标：阅读端与编辑端共用。
 *
 * 图标数据在 assets/resume-icons.ts，同一份 path 数据导出 PDF 时也用它（pdf-lib 的 drawSvgPath），
 * 保证屏幕上和 PDF 里长得一样。Font Awesome 那几枚是实心图标，需要 fill；自绘的「其他链接」是线稿，需要 stroke。
 */
import { computed } from 'vue';
import { RESUME_ICONS } from '@/assets/resume-icons';
import { CONTACT_ICON_KEY, type ResumeContactKind } from '@/types/resume';

const props = withDefaults(defineProps<{ kind: ResumeContactKind; size?: number }>(), { size: 11 });
const icon = computed(() => RESUME_ICONS[CONTACT_ICON_KEY[props.kind] ?? 'link']);
const viewBox = computed(() => `0 0 ${icon.value.viewBox[0]} ${icon.value.viewBox[1]}`);
</script>

<template>
  <svg
    class="resume-contact-icon"
    :width="size"
    :height="size"
    :viewBox="viewBox"
    :fill="icon.stroke ? 'none' : 'currentColor'"
    :stroke="icon.stroke ? 'currentColor' : 'none'"
    :stroke-width="icon.stroke ? icon.strokeWidth : undefined"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path :d="icon.d" />
  </svg>
</template>
