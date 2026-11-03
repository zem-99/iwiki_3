<script setup lang="ts">
import { computed } from 'vue';
import type { ActivitySeries } from '@/types/activity';

const props = defineProps<{ series: ActivitySeries }>();
const emit = defineEmits<{ favorite: [series: ActivitySeries] }>();
const awardSource = computed(() => props.series.editions.find((item) => item.awards.national || item.awards.provincial || item.awards.school || item.awards.summary));
const years = computed(() => props.series.editions.map((item) => item.editionYear).filter((year): year is number => Boolean(year)));
</script>

<template>
  <article class="series-card">
    <RouterLink :to="`/flows/series/${series.id}`" class="series-card__main">
      <div class="series-card__heat" :class="`heat-${series.heat}`">{{ series.heat ? '🔥' : '' }}</div>
      <div class="series-card__body">
        <div class="series-card__header">
          <div><h3>{{ series.name }}</h3><p>{{ series.typicalMonth ? `每年 ${series.typicalMonth} 月开启` : '举办月份待定' }}</p></div>
          <span>已收录 {{ series.editions.length }} 届</span>
        </div>
        <div v-if="years.length" class="series-card__timeline">
          <RouterLink v-for="(edition, index) in series.editions" :key="edition.id" :to="`/flows/activities/${edition.id}`" :class="{ latest: index === 0 }" @click.stop>{{ edition.editionYear ?? '未知年份' }}</RouterLink>
        </div>
        <div class="series-card__awards">
          <template v-if="awardSource?.awards.national || awardSource?.awards.provincial || awardSource?.awards.school">
            <span v-if="awardSource.awards.national" class="national">国家级 {{ awardSource.awards.national }}</span>
            <span v-if="awardSource.awards.provincial" class="provincial">省级 {{ awardSource.awards.provincial }}</span>
            <span v-if="awardSource.awards.school" class="school">校级 {{ awardSource.awards.school }}</span>
          </template>
          <span v-else-if="awardSource?.awards.summary">{{ awardSource.awards.summary }}</span>
          <span v-else>暂无获奖概要</span>
        </div>
      </div>
    </RouterLink>
    <button type="button" class="series-card__favorite" :class="{ active: series.favorited }" :aria-label="series.favorited ? '取消收藏' : '收藏'" @click.prevent.stop="emit('favorite', series)">★</button>
  </article>
</template>

<style scoped>
.series-card { position: relative; border: 1px solid #e5e7eb; border-radius: 12px; background: #fff; }
.series-card:hover { box-shadow: 0 8px 24px rgb(15 23 42 / 7%); }
.series-card__main { display: flex; gap: 12px; padding: 22px; color: inherit; text-decoration: none; }
.series-card__heat { width: 28px; flex: 0 0 28px; font-size: 17px; }
.series-card__heat.heat-2 { font-size: 23px; }
.series-card__body { flex: 1; min-width: 0; }
.series-card__header { display: flex; justify-content: space-between; gap: 12px; }
h3 { margin: 0; font-size: 16px; color: #1f2937; }
p { margin: 5px 0 0; color: #6b7280; font-size: 12px; }
.series-card__header > span { flex: 0 0 auto; color: #2563eb; font-size: 12px; }
.series-card__timeline { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 18px; }
.series-card__timeline a { padding: 4px 10px; border-radius: 999px; background: #f3f4f6; color: #6b7280; font-size: 12px; text-decoration: none; }
.series-card__timeline a.latest { background: #dbeafe; color: #2563eb; font-weight: 600; }
.series-card__awards { display: flex; flex-wrap: wrap; gap: 7px; margin-top: 14px; color: #6b7280; font-size: 12px; }
.series-card__awards span { padding: 3px 8px; border-radius: 999px; }
.series-card__awards .national { color: #92400e; background: #fef3c7; }
.series-card__awards .provincial { color: #1e40af; background: #dbeafe; }
.series-card__awards .school { color: #065f46; background: #d1fae5; }
.series-card__favorite { position: absolute; right: 18px; bottom: 12px; border: 0; background: transparent; color: #d1d5db; font-size: 22px; cursor: pointer; }
.series-card__favorite.active { color: #f59e0b; }
</style>
