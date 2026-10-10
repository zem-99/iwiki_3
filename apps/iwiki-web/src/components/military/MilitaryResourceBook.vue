<script setup lang="ts">
import { computed } from 'vue';
import type { MilitaryResource } from '@/types/military';
const props = defineProps<{resource: MilitaryResource}>();
const emit = defineEmits<{open: [resource: MilitaryResource]; edit: [resource: MilitaryResource]; remove: [resource: MilitaryResource]}>();
const palette = computed(() => ({'课件':'indigo','真题':'clay','复习笔记':'sage','其他资料':'ochre'}[props.resource.kind] ?? 'indigo'));
const format = computed(() => {
  const extension = /\.([a-z0-9]{1,8})$/i.exec(props.resource.originalName)?.[1];
  return extension ? extension.toUpperCase() : '资料';
});
const size = computed(() => {
  const bytes = props.resource.sizeBytes;
  return bytes >= 1024*1024 ? `${(bytes/1024/1024).toFixed(1)} MiB` : bytes >= 1024 ? `${(bytes/1024).toFixed(1)} KiB` : `${bytes} B`;
});
const uploadedOn = computed(() => {
  const date = new Date(props.resource.createdAt);
  return Number.isNaN(date.getTime()) ? props.resource.createdAt : date.toLocaleDateString('zh-CN');
});
</script>

<template>
  <article class="military-resource military-book" :data-resource-id="resource.id" :data-cover="palette">
    <button class="military-book__cover" type="button" :aria-label="`${resource.previewable?'预览 / 下载':'下载原文件'}：${resource.title}`" :title="resource.title" @click="emit('open',resource)">
      <span class="military-book__binding" aria-hidden="true"></span>
      <span class="military-book__content">
        <span class="military-book__series">军理学习 <span aria-hidden="true">/</span> {{ resource.kind }}</span>
        <span class="military-book__rule" aria-hidden="true"></span>
        <span class="military-book__title">{{ resource.title }}</span>
        <span class="military-book__year">{{ resource.year ? `${resource.year} 年` : '学习资料' }}</span>
        <span class="military-book__ornament" aria-hidden="true"><svg viewBox="0 0 80 80" fill="none"><path d="M12 22h22c5 0 8 3 8 7v36c-2-4-6-6-11-6H12V22Zm56 0H50c-5 0-8 3-8 7m0 36c2-4 6-6 11-6h15V22Z" stroke="currentColor" stroke-width="1.3"/><path d="M21 33h12m-12 8h12m18-8h9m-9 8h9" stroke="currentColor" stroke-width="1.3"/></svg></span>
        <span class="military-book__footer"><span class="military-book__format">{{ format }}</span><span>资料广场</span></span>
      </span>
      <span class="military-book__pages" aria-hidden="true"></span>
    </button>
    <div class="military-book__info">
      <p class="military-book__filename" :title="resource.originalName">{{ resource.originalName }}</p>
      <p class="military-book__meta"><span>{{ size }}</span><span :title="`上传者：${resource.authorName}`">{{ resource.authorName }}</span></p>
      <p class="military-book__date">上传于 {{ uploadedOn }}</p>
      <p v-if="resource.note" class="military-book__note" :title="resource.note">{{ resource.note }}</p>
      <div class="military-actions military-book__actions">
        <button type="button" @click="emit('open',resource)">{{ resource.previewable?'预览 / 下载':'下载原文件' }}</button>
        <button v-if="resource.canManage" type="button" @click="emit('edit',resource)">编辑</button>
        <button v-if="resource.canManage" type="button" @click="emit('remove',resource)">移除</button>
      </div>
    </div>
  </article>
</template>

<style scoped>
.military-book{--book-ink:#f7f4ec;--book-light:#506886;--book-dark:#293f5a;--book-accent:#d4dfee;min-width:0;position:relative;padding:0 14px;box-sizing:border-box}
.military-book[data-cover=clay]{--book-light:#b66f59;--book-dark:#814c3c;--book-accent:#f5d1bc}.military-book[data-cover=sage]{--book-light:#66836f;--book-dark:#3d5a49;--book-accent:#d9e7d4}.military-book[data-cover=ochre]{--book-light:#a68b59;--book-dark:#796341;--book-accent:#f1e1bd}
.military-book .military-book__cover{display:block;position:relative;width:100%;height:250px;padding:0;border:0;border-radius:3px 7px 7px 3px;color:var(--book-ink);background:linear-gradient(90deg,var(--book-dark) 0%,var(--book-light) 15%,var(--book-dark) 100%);box-shadow:3px 5px 8px #3d2d2320,7px 0 0 -2px #e9e3d8,9px 0 0 -2px #b9ada0;text-align:left;cursor:pointer;isolation:isolate;transition:transform .18s,box-shadow .18s;overflow:visible}
.military-book .military-book__cover::before{content:'';position:absolute;inset:0;border-radius:inherit;background:repeating-linear-gradient(0deg,#ffffff06 0 1px,transparent 1px 3px);pointer-events:none;z-index:-1}
.military-book .military-book__cover:hover{background:linear-gradient(90deg,var(--book-dark) 0%,var(--book-light) 15%,var(--book-dark) 100%);transform:translateY(-5px) rotate(-1deg);box-shadow:5px 10px 13px #3d2d2330,7px 0 0 -2px #e9e3d8,9px 0 0 -2px #b9ada0}
.military-book .military-book__cover:focus-visible{outline:3px solid var(--course-topic-blue);outline-offset:6px;transform:translateY(-3px)}
.military-book__binding{position:absolute;inset:0 auto 0 0;width:14px;border-right:1px solid #ffffff19;background:linear-gradient(90deg,#00000029,#ffffff12 65%,#00000017);border-radius:3px 0 0 3px}
.military-book__content{display:flex;flex-direction:column;position:relative;box-sizing:border-box;height:100%;padding:22px 17px 16px 27px;overflow:hidden}
.military-book__series{font-size:9px;line-height:1.8;letter-spacing:1px;color:var(--book-accent);white-space:nowrap}.military-book__series>span{opacity:.5;margin:0 3px}.military-book__rule{display:block;width:24px;height:1px;background:var(--book-accent);opacity:.7;margin:15px 0 13px}
.military-book__title{display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden;font-family:"Noto Serif SC","Songti SC","SimSun",serif;font-size:17px;font-weight:600;line-height:1.65;letter-spacing:.6px;overflow-wrap:anywhere;position:relative;z-index:1}
.military-book__year{display:block;font-size:10px;letter-spacing:1px;color:var(--book-accent);margin-top:12px;position:relative;z-index:1}
.military-book__ornament{position:absolute;width:80px;height:80px;right:5px;bottom:35px;color:var(--book-accent);opacity:.13;pointer-events:none}.military-book__ornament svg{display:block;width:100%;height:100%}
.military-book__footer{display:flex;align-items:center;justify-content:space-between;gap:7px;margin-top:auto;padding-top:14px;border-top:1px solid #ffffff26;color:var(--book-accent);font-size:8px;line-height:1.5;letter-spacing:1px;position:relative;z-index:1}.military-book__format{border:1px solid #ffffff45;border-radius:2px;padding:2px 5px;font-size:9px;letter-spacing:.5px}
.military-book__pages{position:absolute;left:7px;right:0;bottom:-5px;height:5px;border-radius:0 0 4px 2px;background:repeating-linear-gradient(to bottom,#e4ddd1 0 1px,#f6f2e9 1px 2px);box-shadow:0 2px 3px #3d2d231a;z-index:-1}
.military-book__info{padding:30px 0 0;min-width:0}.military-book__filename{font-size:11px;color:var(--course-topic-ink);line-height:1.7;margin:0 0 5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.military-book__meta{display:flex;gap:10px;justify-content:space-between;font-size:10px;color:var(--course-topic-muted);line-height:1.7;margin:0}.military-book__meta>span:last-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}.military-book__date{font-size:9px;color:var(--course-topic-muted);line-height:1.7;margin:3px 0 0}.military-book__note{font-size:10px;line-height:1.7;color:var(--course-topic-muted);margin:4px 0 0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.military-book .military-book__actions{display:flex;gap:5px;flex-wrap:wrap;margin-top:10px}.military-book .military-book__actions button{padding:5px 6px;border:0;background:transparent;color:var(--course-topic-muted);font-size:10px;min-height:30px;border-radius:4px}.military-book .military-book__actions button:first-child{color:var(--course-topic-blue);background:var(--course-topic-soft)}.military-book .military-book__actions button:hover{color:var(--course-topic-blue);background:var(--course-topic-soft)}
@media(max-width:600px){.military-book{padding:0 7px}.military-book__content{padding:18px 12px 15px 23px}.military-book__title{font-size:15px}.military-book__series{font-size:8px;letter-spacing:.5px}.military-book .military-book__actions{gap:2px}.military-book .military-book__actions button{padding:5px;font-size:10px}}
@media(prefers-reduced-motion:reduce){.military-book .military-book__cover{transition:none}.military-book .military-book__cover:hover,.military-book .military-book__cover:focus-visible{transform:none}}
</style>
