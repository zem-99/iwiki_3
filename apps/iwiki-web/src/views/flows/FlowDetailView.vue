<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import FlowNavigation from '@/components/flows/FlowNavigation.vue';
import ActivityCard from '@/components/flows/ActivityCard.vue';
import CommentPanel from '@/components/flows/CommentPanel.vue';
import ActivityEditForm from '@/components/flows/ActivityEditForm.vue';
import { activityApi } from '@/services/activity-api';
import { useWikiStore } from '@/stores/wiki';
import type { Activity, ActivitySeries } from '@/types/activity';

const route = useRoute();
const wiki = useWikiStore();
const editing = ref(false);
const type = computed(() => route.path.includes('/series/') ? 'series' as const : 'activity' as const);
const id = computed(() => String(route.params.id));
const activity = ref<Activity>();
const series = ref<ActivitySeries>();
const loading = ref(true);
const error = ref('');
const formatDate = (value: string | null) => value ? new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(value)) : '时间待定';

async function load() {
  loading.value = true; error.value = ''; activity.value = undefined; series.value = undefined;
  try {
    if (type.value === 'activity') activity.value = await activityApi.activity(id.value);
    else series.value = await activityApi.seriesDetail(id.value);
  } catch (cause) { error.value = cause instanceof Error ? cause.message : '加载失败'; }
  finally { loading.value = false; }
}
async function favorite() {
  const target = type.value === 'activity' ? activity.value : series.value;
  if (!target) return;
  try {
    await activityApi.favorite(type.value, target.id, !target.favorited);
    target.favorited = !target.favorited;
  } catch (cause) { error.value = cause instanceof Error ? cause.message : '收藏失败'; }
}
async function favoriteEdition(edition: Activity) {
  try {
    await activityApi.favorite('activity', edition.id, !edition.favorited);
    edition.favorited = !edition.favorited;
  } catch (cause) { error.value = cause instanceof Error ? cause.message : '收藏失败'; }
}
async function reminder() {
  if (!activity.value) return;
  try {
    const result = await activityApi.reminder(activity.value.id, !activity.value.reminderSubscribed);
    activity.value.reminderSubscribed = result.subscribed;
  } catch (cause) { error.value = cause instanceof Error ? cause.message : '提醒设置失败'; }
}
watch([id, type], load, { immediate: true });
</script>

<template>
  <div class="flow-detail">
    <FlowNavigation />
    <main class="flow-detail__content">
      <RouterLink :to="type === 'activity' ? '/flows/activities' : '/flows/history'" class="flow-detail__back">← 返回{{ type === 'activity' ? '活动通知' : '往年今时' }}</RouterLink>
      <div v-if="loading" class="flow-detail__loading">加载中…</div>
      <p v-else-if="error" class="flow-detail__error">{{ error }}</p>
      <template v-else-if="activity">
        <header class="detail-header">
          <div><div class="detail-header__eyebrow">{{ activity.seriesName }}<span v-if="activity.editionYear"> · {{ activity.editionYear }} 届</span></div><h1>{{ activity.title }}</h1><span v-if="activity.editedAt" class="detail-header__edited">已由管理员修正</span></div>
          <div class="detail-header__actions"><button v-if="wiki.isPlatformAdmin" type="button" @click="editing = true">编辑信息</button><button type="button" :class="{ active: activity.favorited }" @click="favorite">★ {{ activity.favorited ? '已收藏' : '收藏' }}</button></div>
        </header>
        <section class="detail-time" :class="`detail-time--${activity.state}`">
          <strong>{{ activity.timeLabel }}</strong>
          <div><span>开始时间</span>{{ formatDate(activity.startsAt) }}</div>
          <div v-if="activity.endsAt"><span>截止时间</span>{{ formatDate(activity.endsAt) }}</div>
          <button v-if="activity.state === 'upcoming'" type="button" @click="reminder">{{ activity.reminderSubscribed ? '取消开始提醒' : '订阅开始提醒' }}</button>
        </section>
        <section class="detail-section"><h2>通知内容</h2><p class="detail-summary">{{ activity.summary || '暂无详细内容' }}</p></section>
        <section v-if="activity.links.length" class="detail-section"><h2>相关链接</h2><a v-for="link in activity.links" :key="link.url" :href="link.url" target="_blank" rel="noopener noreferrer">{{ link.label }} ↗</a></section>
        <RouterLink :to="`/flows/series/${activity.seriesId}?from=activities`" class="detail-series-link">查看 {{ activity.seriesName }} 的往届合集 →</RouterLink>
        <CommentPanel target-type="activity" :target-id="activity.id" @changed="activity.comments += 1" />
      </template>
      <template v-else-if="series">
        <header class="detail-header">
          <div><div class="detail-header__eyebrow">往年今时 · {{ series.editions.length }} 届</div><h1>{{ series.name }}</h1><p>{{ series.typicalMonth ? `每年 ${series.typicalMonth} 月开启` : '举办月份待定' }}</p></div>
          <button type="button" :class="{ active: series.favorited }" @click="favorite">★ {{ series.favorited ? '已收藏' : '收藏' }}</button>
        </header>
        <section class="detail-section"><h2>历届通知</h2><div class="detail-editions"><ActivityCard v-for="edition in series.editions" :key="edition.id" :activity="edition" @favorite="favoriteEdition" /></div></section>
        <CommentPanel target-type="series" :target-id="series.id" @changed="series.comments += 1" />
      </template>
      <ActivityEditForm v-if="editing && activity" :activity="activity" @saved="activity = $event; editing = false" @cancel="editing = false" />
    </main>
  </div>
</template>

<style scoped>
.flow-detail { display: flex; flex: 1; min-width: 0; background: #f8fafc; }
.flow-detail__content { width: 100%; max-width: 940px; box-sizing: border-box; margin: 0 auto; padding: 30px 32px 60px; }
.flow-detail__back { display: inline-block; margin-bottom: 24px; color: #2563eb; text-decoration: none; font-size: 13px; }
.flow-detail__loading { padding: 70px; color: #9ca3af; text-align: center; }
.flow-detail__error { padding: 14px; border-radius: 8px; background: #fef2f2; color: #dc2626; }
.detail-header { display: flex; justify-content: space-between; gap: 20px; align-items: flex-start; }
.detail-header__eyebrow { margin-bottom: 8px; color: #6b7280; font-size: 13px; }
h1 { margin: 0; color: #111827; font-size: 25px; line-height: 1.4; }
.detail-header p { color: #6b7280; font-size: 13px; }
.detail-header > button { flex: 0 0 auto; padding: 8px 12px; border: 1px solid #e5e7eb; border-radius: 8px; background: #fff; color: #9ca3af; cursor: pointer; }
.detail-header > button.active { border-color: #fde68a; color: #d97706; background: #fffbeb; }
.detail-header__actions { display: flex; flex: 0 0 auto; gap: 8px; }
.detail-header__actions button { padding: 8px 12px; border: 1px solid #e5e7eb; border-radius: 8px; background: #fff; color: #4b5563; cursor: pointer; }
.detail-header__actions button.active { border-color: #fde68a; color: #d97706; background: #fffbeb; }
.detail-header__edited { display: inline-block; margin-top: 8px; color: #2563eb; font-size: 12px; }
.detail-time { display: flex; align-items: center; gap: 24px; margin-top: 24px; padding: 18px 20px; border: 1px solid #e5e7eb; border-radius: 12px; background: #fff; color: #4b5563; font-size: 13px; }
.detail-time > strong { color: #2563eb; font-size: 17px; }
.detail-time--deadline { border-color: #fca5a5; }.detail-time--deadline > strong { color: #dc2626; }
.detail-time > div { display: flex; flex-direction: column; gap: 4px; }.detail-time > div span { color: #9ca3af; font-size: 11px; }
.detail-time > button { margin-left: auto; padding: 7px 11px; border: 1px solid #bfdbfe; border-radius: 7px; background: #eff6ff; color: #2563eb; cursor: pointer; }
.detail-section { margin-top: 26px; padding: 22px; border: 1px solid #e5e7eb; border-radius: 12px; background: #fff; }
.detail-section h2 { margin: 0 0 14px; color: #1f2937; font-size: 16px; }
.detail-summary { margin: 0; white-space: pre-wrap; color: #374151; font-size: 16px; line-height: 2; }
.detail-section a { display: block; margin-top: 8px; color: #2563eb; text-decoration: none; font-size: 13px; }
.detail-series-link { display: inline-block; margin-top: 20px; color: #2563eb; text-decoration: none; font-size: 13px; }
.detail-editions { display: flex; flex-direction: column; gap: 12px; }
@media (max-width: 640px) { .flow-detail { flex-direction: column; } .flow-detail__content { padding: 20px 14px 45px; } .detail-header { flex-direction: column; } h1 { font-size: 21px; } .detail-time { align-items: flex-start; flex-direction: column; gap: 12px; }.detail-time > button { margin-left: 0; } }
</style>
