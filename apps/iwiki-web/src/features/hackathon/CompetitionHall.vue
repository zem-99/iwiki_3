<script setup lang="ts">
import { computed, ref } from "vue";
import { RouterLink } from "vue-router";
import { competitionExhibits, competitionFor } from "./competitions";
import { safeLink, type HackathonProject } from "./catalog";
import "./competition-hall.css";
const props = defineProps<{ projects: readonly HackathonProject[] }>();
const brokenCovers = ref(new Set<string>());
const exhibits = computed(() => {
  const editions = [...new Set(props.projects.map(project => project.edition))];
  const order = competitionExhibits.map(event => event.edition);
  return editions.sort((a, b) => {
    const ai = order.indexOf(a), bi = order.indexOf(b);
    return (ai < 0 ? order.length : ai) - (bi < 0 ? order.length : bi);
  }).map(edition => {
    const projects = props.projects.filter(project => project.edition === edition);
    return { ...competitionFor(edition), count: projects.length,
      cover: safeLink(competitionFor(edition).cover),
    };
  });
});
function hideCover(edition: string) {
  brokenCovers.value = new Set([...brokenCovers.value, edition]);
}
</script>

<template>
  <section class="honor-hall" aria-labelledby="honor-hall-title" data-competition-hall>
    <header class="honor-hero">
      <div class="honor-hero__ornament" aria-hidden="true">
        <span></span>
        <svg viewBox="0 0 48 48" fill="none"><path d="M15 9h18v10c0 7-4 12-9 12s-9-5-9-12V9Z"/><path d="M15 13H8v5c0 5 4 8 9 8m16-13h7v5c0 5-4 8-9 8M24 31v8m-8 1h16"/><path d="m24 13 1.8 3.6 4 .6-2.9 2.8.7 4-3.6-1.9-3.6 1.9.7-4-2.9-2.8 4-.6L24 13Z"/></svg>
        <span></span>
      </div>
      <p class="honor-hero__eyebrow">中山大学 · 软件工程学院</p>
      <h1 id="honor-hall-title">软件工程学院<span>赛事优秀作品展</span></h1>
      <p class="honor-hero__lead">让每一次探索留下印记，让每一份热爱被看见。</p>
      <div class="honor-hero__meta">
        <span><strong>{{ exhibits.length }}</strong> 场赛事</span>
        <i aria-hidden="true"></i>
        <span><strong>{{ projects.length }}</strong> 件优秀作品</span>
        <RouterLink :to="{ name: 'hackathon', query: { view: 'works' } }">浏览全部作品 <span aria-hidden="true">↗</span></RouterLink>
      </div>
    </header>

    <div class="honor-collection-heading">
      <div><span class="honor-section-number" aria-hidden="true">01 /</span><h2>赛事荣誉陈列</h2></div>
      <span class="honor-collection-heading__note">以创意为起点，以作品为荣光</span>
    </div>
    <div class="honor-shelves">
      <article v-for="(event, index) in exhibits" :key="event.edition" class="honor-exhibit" :class="`honor-exhibit--${event.theme}`" data-competition-exhibit>
        <div class="honor-exhibit__bay">
          <div class="honor-exhibit__spotlight" aria-hidden="true"></div>
          <span class="honor-exhibit__accession" aria-hidden="true">{{ String(index + 1).padStart(2, '0') }} / {{ event.year || 'EXHIBIT' }}</span>
          <RouterLink class="honor-frame" :to="{ name: 'hackathon', query: { edition: event.edition } }" :aria-label="`查看${event.title}的优秀作品`" data-competition-cover>
            <div class="honor-frame__inner">
              <img v-if="event.cover && !brokenCovers.has(event.edition)" :src="event.cover" :alt="`${event.title}推文封面`" loading="lazy" referrerpolicy="no-referrer" @error="hideCover(event.edition)" />
              <div v-else class="honor-event-art" aria-hidden="true">
                <span class="honor-event-art__school">中山大学 · 软件工程学院</span>
                <div class="honor-event-art__symbol"><span></span><span></span><span></span></div>
                <span class="honor-event-art__year">{{ event.year }}</span>
                <span class="honor-event-art__topic">{{ event.theme === 'business' ? 'AI + 商业' : event.theme === 'agent' ? 'AGENT' : '创新 · 实践' }}</span>
                <span class="honor-event-art__name">{{ event.theme === 'business' ? '创意，走向未来。' : event.theme === 'agent' ? '让想法，成为可能。' : event.title }}</span>
                <span class="honor-event-art__footer">{{ event.subtitle }}<span>优秀作品展</span></span>
              </div>
            </div>
            <span class="honor-frame__seal" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="m12 3 2.8 5.6L21 9.5l-4.5 4.4 1.1 6.2L12 17.2l-5.6 2.9 1.1-6.2L3 9.5l6.2-.9L12 3Z"/></svg></span>
          </RouterLink>
          <div class="honor-shelf" aria-hidden="true"></div>
        </div>
        <div class="honor-plaque">
          <p class="honor-plaque__kicker"><span>赛事典藏</span><span>{{ event.count }} 件优秀作品</span></p>
          <h3><RouterLink :to="{ name: 'hackathon', query: { edition: event.edition } }">{{ event.title }}</RouterLink></h3>
          <p class="honor-plaque__date"><svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><rect x="3.5" y="5" width="13" height="12" rx="2"/><path d="M6.5 3v4m7-4v4m-10 3h13"/></svg><span>比赛时间</span><time :datetime="event.dateTime">{{ event.dateLabel }}</time></p>
          <div class="honor-plaque__actions">
            <RouterLink class="honor-visit" :to="{ name: 'hackathon', query: { edition: event.edition } }">走进作品展 <span aria-hidden="true">→</span></RouterLink>
            <a v-if="safeLink(event.articleUrl)" class="honor-article" :href="safeLink(event.articleUrl)" target="_blank" rel="noopener noreferrer">赛事推文 <span aria-hidden="true">↗</span></a>
          </div>
        </div>
      </article>
    </div>
    <footer class="honor-hall__signature"><span></span><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m12 4 2.5 5 5.5.8-4 3.9.9 5.5-4.9-2.6-4.9 2.6.9-5.5-4-3.9 5.5-.8L12 4Z"/></svg><p>记录探索 · 珍藏荣誉 · 启发未来</p><span></span></footer>
  </section>
</template>
