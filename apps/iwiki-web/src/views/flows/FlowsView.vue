<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import FlowNavigation from '@/components/flows/FlowNavigation.vue';
import ActivityCard from '@/components/flows/ActivityCard.vue';
import SeriesCard from '@/components/flows/SeriesCard.vue';
import { activityApi } from '@/services/activity-api';
import type { Activity, ActivitySeries, FavoriteItem } from '@/types/activity';

const route = useRoute();
const section = computed(() => String(route.params.section ?? 'activities'));
const search = ref('');
const state = ref('all');
const loading = ref(false);
const error = ref('');
const activities = ref<Activity[]>([]);
const series = ref<ActivitySeries[]>([]);
const favorites = ref<FavoriteItem[]>([]);
const total = ref(0);
const counts = ref({ total: 0, deadline: 0, ongoing: 0, upcoming: 0, ended: 0 });
const endedOpen = ref(false);
const sentinel = ref<HTMLElement>();
let requestId = 0;
let searchTimer: ReturnType<typeof setTimeout> | undefined;
let observer: IntersectionObserver | undefined;
const titles: Record<string, { title: string; subtitle: string }> = {
  fixed: { title: '固定流程', subtitle: '' },
  activities: { title: '活动通知', subtitle: '' },
  history: { title: '往年今时', subtitle: '' },
  favorites: { title: '我的收藏', subtitle: '' },
};
const page = computed(() => titles[section.value] ?? titles.activities);
const groups = computed(() => (['deadline', 'ongoing', 'upcoming', 'ended'] as const).map((key) => ({
  key,
  label: { deadline: '即将截止', ongoing: '进行中', upcoming: '即将开始', ended: '已结束' }[key],
  items: activities.value.filter((item) => item.state === key),
})).filter((group) => group.items.length));
const months = computed(() => {
  const current = new Date().getMonth();
  return Array.from({ length: 12 }, (_, index) => (current + index) % 12 + 1);
});
const itemCount = computed(() => section.value === 'activities' ? activities.value.length : series.value.length);

async function load(reset = true) {
  if (section.value === 'fixed') return;
  const id = ++requestId;
  loading.value = true;
  error.value = '';
  const offset = reset ? 0 : itemCount.value;
  try {
    if (section.value === 'activities') {
      const result = await activityApi.list({ q: search.value, state: state.value, offset, limit: 20 });
      if (id !== requestId) return;
      activities.value = reset ? result.items : [...activities.value, ...result.items];
      total.value = result.total;
      counts.value = result.counts;
    } else if (section.value === 'history') {
      const result = await activityApi.series({ q: search.value, offset, limit: 20 });
      if (id !== requestId) return;
      series.value = reset ? result.items : [...series.value, ...result.items];
      total.value = result.total;
    } else if (section.value === 'favorites') {
      const result = await activityApi.favorites(search.value);
      if (id !== requestId) return;
      favorites.value = result.items;
      total.value = result.total;
    }
  } catch (cause) {
    if (id === requestId) error.value = cause instanceof Error ? cause.message : '加载失败';
  } finally {
    if (id === requestId) loading.value = false;
  }
}
async function toggleActivity(activity: Activity) {
  try {
    await activityApi.favorite('activity', activity.id, !activity.favorited);
    activity.favorited = !activity.favorited;
    if (section.value === 'favorites' && !activity.favorited) favorites.value = favorites.value.filter((item) => item.targetType !== 'activity' || item.activity.id !== activity.id);
  } catch (cause) { error.value = cause instanceof Error ? cause.message : '收藏失败'; }
}
async function toggleSeries(item: ActivitySeries) {
  try {
    await activityApi.favorite('series', item.id, !item.favorited);
    item.favorited = !item.favorited;
    if (section.value === 'favorites' && !item.favorited) favorites.value = favorites.value.filter((favorite) => favorite.targetType !== 'series' || favorite.series.id !== item.id);
  } catch (cause) { error.value = cause instanceof Error ? cause.message : '收藏失败'; }
}
watch(() => route.params.section, () => { state.value = 'all'; endedOpen.value = false; activities.value = []; series.value = []; favorites.value = []; void load(); });
watch(state, () => void load());
watch(search, () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => void load(), 300); });
onMounted(async () => {
  await load();
  observer = new IntersectionObserver((entries) => {
    if (entries[0]?.isIntersecting && !loading.value && itemCount.value < total.value && section.value !== 'favorites') void load(false);
  }, { rootMargin: '300px' });
  await nextTick();
  if (sentinel.value) observer.observe(sentinel.value);
});
onBeforeUnmount(() => { clearTimeout(searchTimer); observer?.disconnect(); });
</script>

<template>
  <div class="flows-page">
    <FlowNavigation />
    <main v-if="section !== 'fixed'" class="flows-content">
      <header class="flows-header">
        <div><h1>{{ page.title }}</h1><p v-if="page.subtitle">{{ page.subtitle }}</p></div>
        <div v-if="section === 'activities'" class="flows-stats"><strong>{{ counts.deadline }}</strong><span>项即将截止</span></div>
        <div v-else class="flows-stats"><strong>{{ total }}</strong><span>条内容</span></div>
      </header>
      <label class="flows-search"><span>⌕</span><input v-model="search" type="search" placeholder="搜索活动、别名或往届关键词" /></label>
      <div v-if="section === 'activities'" class="flows-filters">
        <button v-for="filter in [{ key: 'all', label: '全部' }, { key: 'deadline', label: '即将截止' }, { key: 'ongoing', label: '进行中' }, { key: 'upcoming', label: '即将开始' }, { key: 'ended', label: '已结束' }]" :key="filter.key" type="button" :class="{ active: state === filter.key }" @click="state = filter.key">{{ filter.label }}</button>
      </div>
      <div v-if="section === 'history'" class="flows-months"><span v-for="(month, index) in months" :key="month" :class="{ current: index === 0 }">{{ month }}月</span></div>
      <p v-if="error" class="flows-error">{{ error }}</p>
      <div v-if="loading && itemCount === 0 && favorites.length === 0" class="flows-list"><div v-for="index in 3" :key="index" class="flows-skeleton" /></div>
      <template v-else-if="section === 'activities'">
        <section v-for="group in groups" :key="group.key" class="flows-group">
          <button v-if="group.key === 'ended'" type="button" class="flows-group__toggle" @click="endedOpen = !endedOpen">{{ group.label }}（{{ group.items.length }}）{{ endedOpen ? '收起' : '展开' }}</button>
          <h2 v-else>{{ group.label }}</h2>
          <div v-if="group.key !== 'ended' || endedOpen || state === 'ended'" class="flows-list"><ActivityCard v-for="activity in group.items" :key="activity.id" :activity="activity" @favorite="toggleActivity" /></div>
        </section>
      </template>
      <div v-else-if="section === 'history'" class="flows-list"><SeriesCard v-for="item in series" :key="item.id" :series="item" @favorite="toggleSeries" /></div>
      <div v-else class="flows-list">
        <template v-for="item in favorites" :key="`${item.targetType}-${item.targetType === 'activity' ? item.activity.id : item.series.id}`">
          <ActivityCard v-if="item.targetType === 'activity'" :activity="item.activity" @favorite="toggleActivity" />
          <SeriesCard v-else :series="item.series" @favorite="toggleSeries" />
        </template>
      </div>
      <div v-if="!loading && !error && total === 0" class="flows-empty"><h2>暂无匹配内容</h2><p>{{ search ? '换个关键词试试。' : section === 'favorites' ? '收藏活动或合集后会显示在这里。' : '可稍后再来看看新的通知。' }}</p></div>
      <div ref="sentinel" class="flows-sentinel">{{ loading && itemCount > 0 ? '加载中…' : itemCount < total ? '继续向下滚动加载' : '' }}</div>
    </main>
    <main v-else class="flows-content flows-content--blank" />
  </div>
</template>

<style scoped>
.flows-page { display: flex; flex: 1; min-width: 0; background: #f8fafc; }
.flows-content { width: 100%; max-width: 940px; box-sizing: border-box; margin: 0 auto; padding: 34px 32px 60px; }
.flows-content--blank { background: #fff; }
.flows-header { display: flex; align-items: flex-end; justify-content: space-between; gap: 20px; }
h1 { margin: 0; color: #111827; font-size: 25px; letter-spacing: -.02em; }
.flows-header p { margin: 7px 0 0; color: #6b7280; font-size: 13px; }
.flows-stats { display: flex; align-items: baseline; gap: 6px; color: #6b7280; }
.flows-stats strong { color: #1f2937; font-size: 25px; }
.flows-stats span { font-size: 12px; }
.flows-search { display: flex; align-items: center; gap: 10px; height: 46px; margin-top: 25px; padding: 0 15px; border: 1px solid #dbe2ea; border-radius: 10px; background: #fff; color: #6b7280; }
.flows-search:focus-within { border-color: #2563eb; box-shadow: 0 0 0 3px rgb(37 99 235 / 8%); }
.flows-search span { font-size: 23px; }
.flows-search input { flex: 1; border: 0; outline: 0; font: inherit; font-size: 14px; }
.flows-filters { display: flex; flex-wrap: wrap; gap: 7px; margin: 17px 0 24px; }
.flows-filters button { padding: 7px 13px; border: 1px solid transparent; border-radius: 999px; background: transparent; color: #6b7280; cursor: pointer; font-size: 13px; }
.flows-filters button.active { border-color: #bfdbfe; background: #eff6ff; color: #2563eb; }
.flows-months { display: flex; justify-content: space-between; gap: 4px; margin: 22px 0 26px; overflow-x: auto; color: #9ca3af; font-size: 12px; }
.flows-months span { flex: 1 0 36px; text-align: center; }
.flows-months .current { color: #2563eb; font-weight: 700; }
.flows-group + .flows-group { margin-top: 24px; }
.flows-group h2, .flows-group__toggle { margin: 0 0 12px; color: #4b5563; font-size: 13px; font-weight: 600; }
.flows-group__toggle { padding: 0; border: 0; background: transparent; cursor: pointer; }
.flows-list { display: flex; flex-direction: column; gap: 12px; }
.flows-skeleton { height: 135px; border-radius: 12px; background: linear-gradient(100deg, #eef2f7 30%, #f8fafc 50%, #eef2f7 70%); background-size: 300% 100%; animation: shimmer 1.4s infinite; }
.flows-empty { padding: 70px 20px; text-align: center; }
.flows-empty h2 { color: #374151; font-size: 16px; }
.flows-empty p { color: #9ca3af; font-size: 13px; }
.flows-error { padding: 12px; border-radius: 8px; background: #fef2f2; color: #dc2626; font-size: 13px; }
.flows-sentinel { min-height: 36px; padding-top: 16px; color: #9ca3af; text-align: center; font-size: 12px; }
@keyframes shimmer { to { background-position: -150% 0; } }
@media (max-width: 640px) { .flows-page { flex-direction: column; } .flows-content { padding: 22px 14px 45px; } h1 { font-size: 21px; } .flows-header { align-items: center; } }
</style>
