<script setup lang="ts">
import type { Activity } from '@/types/activity';

const props = defineProps<{ activity: Activity }>();
const emit = defineEmits<{ favorite: [activity: Activity] }>();
const formatDate = (value: string | null) => value ? new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value)) : '时间待定';
</script>

<template>
  <article class="activity-card" :class="`activity-card--${activity.state}`">
    <RouterLink :to="`/flows/activities/${activity.id}`" class="activity-card__main">
      <div class="activity-card__heat" :class="`heat-${activity.heat}`" :title="activity.comments ? `${activity.comments} 条讨论` : undefined">{{ activity.heat ? '🔥' : '' }}</div>
      <div class="activity-card__body">
        <div class="activity-card__top">
          <div>
            <h3>{{ activity.title }}</h3>
            <p v-if="activity.editionYear" class="activity-card__series">{{ activity.seriesName }} · {{ activity.editionYear }} 届</p>
          </div>
          <div class="activity-card__status">
            <strong>{{ activity.timeLabel }}</strong>
            <span>{{ activity.state === 'upcoming' ? formatDate(activity.startsAt) : formatDate(activity.endsAt) }}</span>
          </div>
        </div>
        <div class="activity-card__bottom">
          <span v-if="activity.editionCount" class="activity-card__history" @click.prevent.stop="$router.push(`/flows/series/${activity.seriesId}?from=activities`)">往届 · {{ activity.editionCount }} 届 →</span>
          <span v-else class="activity-card__history disabled">暂无往届记录</span>
          <span class="activity-card__arrow">›</span>
        </div>
      </div>
    </RouterLink>
    <button type="button" class="activity-card__favorite" :class="{ active: activity.favorited }" :aria-label="activity.favorited ? '取消收藏' : '收藏'" @click.prevent.stop="emit('favorite', activity)">★</button>
  </article>
</template>

<style scoped>
.activity-card { position: relative; border: 1px solid #e5e7eb; border-radius: 12px; background: #fff; transition: box-shadow .18s, border-color .18s; }
.activity-card:hover { box-shadow: 0 8px 24px rgb(15 23 42 / 7%); border-color: #bfdbfe; }
.activity-card--deadline { border: 2px solid #fca5a5; box-shadow: inset 4px 0 #dc2626; }
.activity-card--ended, .activity-card--archived { opacity: .58; background: #f9fafb; }
.activity-card__main { display: flex; gap: 12px; padding: 22px 22px 16px 16px; color: inherit; text-decoration: none; }
.activity-card__heat { width: 28px; flex: 0 0 28px; padding-top: 2px; text-align: center; font-size: 17px; }
.activity-card__heat.heat-2 { font-size: 23px; line-height: 1; }
.activity-card__body { flex: 1; min-width: 0; }
.activity-card__top { display: flex; justify-content: space-between; gap: 18px; }
h3 { margin: 0; padding-right: 30px; font-size: 16px; line-height: 1.5; color: #1f2937; }
.activity-card__series { margin: 5px 0 0; color: #6b7280; font-size: 12px; }
.activity-card__status { flex: 0 0 auto; display: flex; flex-direction: column; align-items: flex-end; gap: 5px; }
.activity-card__status strong { color: #2563eb; font-size: 14px; }
.activity-card--deadline .activity-card__status strong { color: #dc2626; }
.activity-card--ongoing .activity-card__status strong { color: #059669; }
.activity-card__status span { color: #9ca3af; font-size: 11px; }
.activity-card__bottom { display: flex; align-items: center; justify-content: space-between; margin-top: 18px; }
.activity-card__history { color: #2563eb; font-size: 12px; cursor: pointer; }
.activity-card__history.disabled { color: #9ca3af; cursor: default; }
.activity-card__arrow { color: #9ca3af; font-size: 22px; }
.activity-card__favorite { position: absolute; right: 18px; bottom: 38px; border: 0; background: transparent; color: #d1d5db; font-size: 23px; cursor: pointer; }
.activity-card__favorite.active { color: #f59e0b; }
@media (max-width: 640px) { .activity-card__main { padding: 16px 14px; gap: 4px; } .activity-card__top { gap: 8px; } h3 { font-size: 14px; } .activity-card__favorite { right: 10px; bottom: 34px; } }
</style>
