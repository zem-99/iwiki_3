<script setup lang="ts">
import type { PageAnnotation } from '@/types/comment';

defineProps<{
  annotations: PageAnnotation[];
  /** 内容改动后无法定位的批注 id（仍列出，便于手动处理） */
  orphanIds?: string[];
  /** 平台管理员：可删除他人批注（编辑仍限本人） */
  canModerate?: boolean;
}>();
const emit = defineEmits<{ edit: [PageAnnotation]; remove: [PageAnnotation] }>();

function formatTime(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}`;
}
</script>

<template>
  <ul v-if="annotations.length" class="anno-notes">
    <li v-for="anno in annotations" :key="anno.id" class="anno-notes__item">
      <div class="anno-notes__head">
        <span class="anno-notes__who">
          {{ anno.userName || '匿名' }}
          <span v-if="anno.scope === 'author'" class="anno-notes__tag">发布者</span>
        </span>
        <span class="anno-notes__time">{{ formatTime(anno.createdAt) }}</span>
      </div>
      <blockquote class="anno-notes__quote">{{ anno.quote }}</blockquote>
      <div class="anno-notes__body">
        <SlMarkdownView :content="anno.body" />
      </div>
      <p v-if="orphanIds?.includes(anno.id)" class="anno-notes__orphan">
        原文已改动，未能在正文中定位到高亮（批注内容仍保留）
      </p>
      <div v-if="anno.own || canModerate" class="anno-notes__actions">
        <button v-if="anno.own" type="button" class="anno-notes__btn" @click="emit('edit', anno)">
          编辑
        </button>
        <button type="button" class="anno-notes__btn" @click="emit('remove', anno)">
          {{ anno.own ? '删除' : '删除（管理员）' }}
        </button>
      </div>
    </li>
  </ul>
</template>

<style scoped>
.anno-notes {
  list-style: none;
  margin: 0.5rem 0 0;
  padding: 0;
  display: grid;
  gap: 0.5rem;
}
.anno-notes__item {
  padding: 0.6rem 0.75rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-left: 3px solid var(--iwiki-primary-border);
  border-radius: 6px;
  background: var(--iwiki-card);
}
.anno-notes__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
}
.anno-notes__who { color: var(--iwiki-fg); font-weight: 600; }
.anno-notes__tag {
  margin-left: 0.3rem;
  padding: 0.02rem 0.35rem;
  border: 1px solid var(--iwiki-primary-border);
  border-radius: 999px;
  font-size: 0.66rem;
  font-weight: 500;
  color: var(--iwiki-primary);
}
.anno-notes__quote {
  margin: 0.4rem 0;
  padding: 0.25rem 0.5rem;
  border-left: 2px solid var(--iwiki-border-subtle);
  font-size: 0.78rem;
  color: var(--iwiki-muted-fg);
  overflow-wrap: anywhere;
}
.anno-notes__body { font-size: 0.82rem; }
.anno-notes__orphan {
  margin: 0.3rem 0 0;
  font-size: 0.72rem;
  color: var(--iwiki-warning, #b45309);
}
.anno-notes__actions {
  display: flex;
  gap: 0.4rem;
  margin-top: 0.35rem;
}
.anno-notes__btn {
  padding: 0.15rem 0.5rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 999px;
  background: transparent;
  color: var(--iwiki-muted-fg);
  font: inherit;
  font-size: 0.72rem;
  cursor: pointer;
}
.anno-notes__btn:hover { border-color: var(--iwiki-primary-border); color: var(--iwiki-primary); }
</style>
