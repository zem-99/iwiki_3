<script setup lang="ts">
import { computed, ref } from "vue";
import { RouterLink } from "vue-router";
import { competitionExhibits, competitionFor } from "./competitions";
import { safeLink, type HackathonProject } from "./catalog";
import "./competition-hall.css";
import ExhibitionHeader from "./ExhibitionHeader.vue";
import { appPath } from "@/utils/app-path";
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
  <section class="honor-hall" aria-labelledby="exhibition-title" data-competition-hall>
    <ExhibitionHeader />
    <div class="honor-shelves">
      <article v-for="event in exhibits" :key="event.edition" class="honor-exhibit" :class="`honor-exhibit--${event.theme}`" data-competition-exhibit>
        <div class="honor-frame">
          <img v-if="event.cover && !brokenCovers.has(event.edition)" class="honor-card-image" :src="event.cover.startsWith('/') ? appPath(event.cover) : event.cover" :alt="`${event.title}推文封面`" loading="lazy" referrerpolicy="no-referrer" @error="hideCover(event.edition)" />
          <RouterLink class="honor-card-visual" :to="{ name: 'hackathon', query: { edition: event.edition } }" :aria-label="`查看${event.title}的优秀作品`" data-competition-cover>
            <div class="honor-event-art" aria-hidden="true">
              <div class="honor-event-art__symbol"><span></span><span></span><span></span></div>
              <span v-if="!event.cover || brokenCovers.has(event.edition)" class="honor-event-art__topic">{{ event.theme === 'business' ? 'AI + 商业' : event.theme === 'agent' ? 'AGENT' : event.title }}</span>
            </div>
            <span class="honor-card-arrow" aria-hidden="true">↗</span>
          </RouterLink>
          <div class="honor-card-information">
            <h2><RouterLink :to="{ name: 'hackathon', query: { edition: event.edition } }">{{ event.title }}</RouterLink></h2>
            <div class="honor-card-meta">
              <time :datetime="event.dateTime">{{ event.dateLabel }}</time>
              <span aria-hidden="true">·</span>
              <span>{{ event.count }} 件优秀作品</span>
            </div>
            <div class="honor-card-actions">
              <RouterLink class="honor-visit" :to="{ name: 'hackathon', query: { edition: event.edition } }">查看作品 <span aria-hidden="true">→</span></RouterLink>
              <a v-if="safeLink(event.articleUrl)" class="honor-article" :href="safeLink(event.articleUrl)" target="_blank" rel="noopener noreferrer">赛事推文 <span aria-hidden="true">↗</span></a>
            </div>
          </div>
        </div>
      </article>
    </div>
  </section>
</template>
