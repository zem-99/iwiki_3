<script setup lang="ts">
/**
 * 收集卡片：收集列表（「我的收集」与空间收集页）共用。
 * 一张卡说清四件事——状态、截止、进度、文档落在哪个空间。
 */
import { computed } from 'vue';
import type { AssignmentCollection } from '@/services/api';

const props = defineProps<{
  item: AssignmentCollection & {
    spaceName?: string;
    myPageId?: string | null;
    myRole?: 'teacher' | 'reviewer';
    canManage?: boolean;
  };
}>();

defineEmits<{ open: []; openSpace: [id: string] }>();

type Status = { label: string; tone: 'todo' | 'ok' | 'past' | 'owner' };

const status = computed<Status>(() => {
  const item = props.item;
  if (item.myRole === 'teacher') return { label: '我发起的', tone: 'owner' };
  if (item.myRole === 'reviewer') return { label: '我批改的', tone: 'owner' };
  if (item.canManage) return { label: '我管理的', tone: 'owner' };
  if (item.myPageId) return { label: '已提交', tone: 'ok' };
  if (item.pastDue) return { label: '已截止', tone: 'past' };
  return { label: '待提交', tone: 'todo' };
});

/** 截止倒计时：只给到「天 / 小时」，过期显示已截止 */
const countdown = computed(() => {
  const { dueAt, pastDue } = props.item;
  if (!dueAt) return { text: '不限时', past: false };
  if (pastDue) return { text: '已过截止', past: true };
  const ms = new Date(dueAt).getTime() - Date.now();
  if (!Number.isFinite(ms)) return { text: '不限时', past: false };
  const days = Math.floor(ms / 86400000);
  if (days >= 1) return { text: `剩 ${days} 天`, past: false, urgent: days <= 2 };
  const hours = Math.max(1, Math.floor(ms / 3600000));
  return { text: `剩 ${hours} 小时`, past: false, urgent: true };
});

const progress = computed(() => {
  const done = props.item.submissionCount ?? 0;
  const total = props.item.audience ?? 0;
  const percent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  return { done, total, percent };
});

const createdText = computed(() => {
  const raw = props.item.createdAt;
  if (!raw) return '';
  const d = new Date(raw);
  if (!Number.isFinite(d.getTime())) return '';
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
});
</script>

<template>
  <article class="acard" :class="[`acard--${status.tone}`]" @click="$emit('open')">
    <header class="acard__top">
      <span class="acard__status">{{ status.label }}</span>
      <span class="acard__due" :class="{ 'acard__due--past': countdown.past, 'acard__due--urgent': countdown.urgent }">
        {{ countdown.text }}
      </span>
    </header>

    <h3 class="acard__title">{{ item.title }}</h3>
    <p v-if="item.description" class="acard__desc">{{ item.description }}</p>
    <p v-else class="acard__desc acard__desc--empty">未填写要求说明</p>

    <!-- 老师/管理视角：提交进度；学生视角：我的提交状态 -->
    <div v-if="item.myRole || item.canManage" class="acard__progress">
      <div class="acard__bar"><span class="acard__bar-fill" :style="{ width: `${progress.percent}%` }" /></div>
      <span class="acard__progress-text">已交 {{ progress.done }} / {{ progress.total }}</span>
    </div>
    <p v-else-if="item.myPageId" class="acard__mine acard__mine--ok">我已提交，可继续修改</p>
    <p v-else-if="item.pastDue" class="acard__mine acard__mine--past">我没有提交，已过截止</p>
    <p v-else class="acard__mine">我还没有提交</p>

    <footer class="acard__foot">
      <span class="acard__meta">
        <span v-if="item.spaceName" class="acard__space-name">{{ item.spaceName }}</span>
        <span>{{ item.creatorName }} · {{ createdText }}</span>
      </span>
      <button
        v-if="item.collectionSpaceId"
        type="button"
        class="acard__space"
        :title="`打开收集空间：${item.collectionSpaceName}`"
        @click.stop="$emit('openSpace', item.collectionSpaceId)"
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
          <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l1.6 2H19a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
        </svg>
        收集空间
      </button>
    </footer>
  </article>
</template>

<style scoped>
.acard {
  display: flex;
  flex-direction: column;
  /* 卡片是网格项：min-width 归零，长标题才不会把列撑宽（列数才由 minmax 说了算） */
  min-width: 0;
  gap: 0.4rem;
  padding: 0.9rem 1rem 0.75rem;
  border: 1px solid var(--iwiki-border-subtle, #e6e8ee);
  border-radius: 14px;
  background: var(--iwiki-card, #fff);
  cursor: pointer;
  transition: border-color 0.15s ease, box-shadow 0.15s ease, transform 0.15s ease;
}
.acard:hover {
  border-color: color-mix(in srgb, var(--iwiki-primary, #3370ff) 45%, transparent);
  box-shadow: 0 10px 24px -16px rgb(15 23 42 / 45%);
  transform: translateY(-1px);
}
.acard__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}
.acard__status {
  padding: 0.1rem 0.45rem;
  border-radius: 999px;
  font-size: 0.6875rem;
  font-weight: 600;
  background: var(--iwiki-muted, #eef0f3);
  color: var(--iwiki-fg-secondary, #52627a);
}
.acard--todo .acard__status { background: #fdf3d8; color: #8a6116; }
.acard--ok .acard__status { background: #e1f5ee; color: #085041; }
.acard--past .acard__status { background: #f1f2f4; color: #6b7280; }
.acard--owner .acard__status { background: #e6f1fb; color: #185fa5; }
.acard__due {
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg, #94a3b8);
  white-space: nowrap;
}
.acard__due--urgent { color: #b45309; font-weight: 600; }
.acard__due--past { color: #b42318; }
.acard__title {
  margin: 0;
  font-size: 0.9375rem;
  font-weight: 600;
  line-height: 1.4;
  color: var(--iwiki-fg);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.acard__desc {
  margin: 0;
  font-size: 0.8125rem;
  line-height: 1.5;
  color: var(--iwiki-fg-secondary, #52627a);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  min-height: 2.4em;
}
.acard__desc--empty { color: var(--iwiki-muted-fg, #94a3b8); }
.acard__progress {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-top: 0.1rem;
}
.acard__bar {
  flex: 1 1 auto;
  height: 5px;
  border-radius: 999px;
  background: var(--iwiki-muted, #eef0f3);
  overflow: hidden;
}
.acard__bar-fill {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #5b8cff, var(--iwiki-primary, #3370ff));
  transition: width 0.3s ease;
}
.acard__progress-text {
  flex: none;
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg, #94a3b8);
  font-variant-numeric: tabular-nums;
}
.acard__mine {
  margin: 0.1rem 0 0;
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg, #94a3b8);
}
.acard__mine--ok { color: #0f6b4f; }
.acard__mine--past { color: #b42318; }
.acard__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin-top: 0.35rem;
  padding-top: 0.55rem;
  border-top: 1px solid var(--iwiki-border-subtle, #f0f2f6);
}
.acard__meta {
  display: flex;
  flex-direction: column;
  gap: 0.05rem;
  min-width: 0;
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg, #94a3b8);
}
.acard__meta span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.acard__space-name { color: var(--iwiki-fg-secondary, #52627a); font-weight: 500; }
.acard__space {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.25rem 0.5rem;
  border: 1px solid var(--iwiki-border-subtle, #e6e8ee);
  border-radius: 999px;
  background: var(--iwiki-card, #fff);
  color: var(--iwiki-fg-secondary, #52627a);
  font: inherit;
  font-size: 0.6875rem;
  cursor: pointer;
}
.acard__space:hover {
  border-color: color-mix(in srgb, var(--iwiki-primary, #3370ff) 40%, transparent);
  color: var(--iwiki-primary, #3370ff);
}
</style>
