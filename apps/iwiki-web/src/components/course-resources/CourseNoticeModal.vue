<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ 'update:open': [value: boolean] }>();
const dialog = ref<HTMLDialogElement>();

watch(() => props.open, async (open) => {
  if (open) {
    await nextTick();
    if (!dialog.value?.open) dialog.value?.showModal();
    return;
  }
  if (dialog.value?.open) dialog.value?.close();
}, { immediate: true });

function dismiss() { emit('update:open', false); }
/** Esc 会触发原生 cancel——拦截后走与「知道了」相同的关闭路径，避免 open 状态与弹窗脱节 */
function onCancel(event: Event) { event.preventDefault(); dismiss(); }
</script>

<template>
  <dialog ref="dialog" class="course-notice" aria-labelledby="course-notice-title" @cancel="onCancel" @close="dismiss">
    <p id="course-notice-title" class="course-notice__eyebrow">课程教学资源库</p>
    <p class="course-notice__body">本模块目前只用于军理资料的呈现，其他资料会在后续版本上线，敬请期待。</p>
    <p class="course-notice__body course-notice__body--thanks">特别感谢学生会学职部门对资料收集的贡献。</p>
    <div class="course-notice__actions">
      <button type="button" class="course-notice__confirm" @click="dismiss">知道了</button>
    </div>
  </dialog>
</template>

<style scoped>
/* 与课程模块同一套视觉语言（见 styles/course-topic.css），公告弹窗不打断浏览 */
.course-notice { box-sizing: border-box; width: min(430px, calc(100% - 40px)); padding: 26px 28px 22px; border: 1px solid #e2e9f2; border-radius: 12px; background: #fff; color: var(--course-topic-ink); font-family: var(--course-topic-font); box-shadow: 0 20px 60px rgb(31 35 41 / 18%); }
.course-notice::backdrop { background: rgb(31 35 41 / 30%); }
.course-notice__eyebrow { margin: 0 0 14px; color: #8399ba; font-size: 10px; font-weight: 600; letter-spacing: .15em; }
.course-notice__body { margin: 0; font-size: 13px; line-height: 1.9; color: #314563; }
.course-notice__body + .course-notice__body { margin-top: 8px; }
.course-notice__body--thanks { color: #73839a; }
.course-notice__actions { display: flex; justify-content: flex-end; margin-top: 22px; }
.course-notice__confirm { padding: 9px 18px; border: 0; border-radius: 8px; background: var(--course-topic-blue); color: #fff; font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
.course-notice__confirm:hover { background: color-mix(in srgb, var(--course-topic-blue) 88%, #000); }
.course-notice__confirm:focus-visible { outline: 2px solid #789de9; outline-offset: 3px; }
@media(max-width:680px) { .course-notice { padding: 22px 18px 18px; } .course-notice__body { font-size: 12px; } }
</style>
