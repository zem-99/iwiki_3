<script setup lang="ts">
import { computed } from "vue";
import { RouterLink } from "vue-router";
import { type HackathonProject } from "./catalog";
import { api } from "@/services/api";
import { useHackathonResource } from "./useHackathonResource";
import HackathonCover from "./HackathonCover.vue";
const props = defineProps<{ projects?: readonly HackathonProject[] }>();
const { data, loading, error, reload } = useHackathonResource(
  () =>
    props.projects !== undefined
      ? Promise.resolve(undefined)
      : api.listHackathonProjects(),
  () => props.projects,
);
const projects = computed(() => props.projects ?? data.value?.projects ?? []);
const featured = computed(
  () => projects.value.find((project) => project.featured) ?? projects.value[0],
);
</script>

<template>
  <section class="hackathon-banner" aria-label="黑客松优秀作品">
    <RouterLink
      :to="{ name: 'hackathon' }"
      class="hackathon-banner__intro"
      data-hackathon-banner
    >
      <span class="hackathon-banner__eyebrow"
        ><span aria-hidden="true">✦</span> 黑客松 · 优秀作品</span
      >
      <strong>把灵感做成作品</strong>
      <span class="hackathon-banner__description"
        >看见同学们的创意，也试试他们的成果。</span
      >
      <span class="hackathon-banner__button"
        >探索优秀作品 <span aria-hidden="true">↗</span></span
      >
    </RouterLink>
    <RouterLink
      v-if="featured"
      :to="{ name: 'hackathon-project', params: { slug: featured.slug } }"
      class="hackathon-banner__featured"
      data-featured-project
    >
      <div class="hackathon-banner__window">
        <span class="hackathon-banner__window-top" aria-hidden="true"
          >● ● ● <span>作品预览</span></span
        ><HackathonCover :src="featured.cover" :name="featured.name" eager />
      </div>
      <span class="hackathon-banner__caption"
        >{{ featured.award || "精选作品" }} <b>{{ featured.name }}</b
        ><span aria-hidden="true">→</span></span
      >
    </RouterLink>
    <div
      v-else-if="loading && props.projects === undefined"
      class="hackathon-banner__placeholder hackathon-banner__state"
      role="status"
    >
      正在加载推荐作品…
    </div>
    <div
      v-else-if="error"
      class="hackathon-banner__placeholder hackathon-banner__state"
      role="alert"
    >
      <span>{{ error }}</span
      ><button class="hackathon-button" data-retry @click="reload">重试</button>
    </div>
    <div v-else class="hackathon-banner__placeholder" aria-hidden="true">
      <div class="hackathon-banner__spark">✦</div>
      <span>从一个想法<br /><b>到一个可以体验的作品。</b></span>
    </div>
  </section>
</template>

<style scoped>
.hackathon-banner {
  display: grid;
  grid-template-columns: 1fr 270px;
  align-items: center;
  min-height: 176px;
  margin-top: 18px;
  overflow: hidden;
  border-radius: var(--iwiki-radius);
  background:
    radial-gradient(ellipse at 100% 20%, #326fc6, transparent 60%), #2353a0;
  color: #fff;
}
.hackathon-banner__intro {
  display: flex;
  align-items: flex-start;
  flex-direction: column;
  padding: 22px 28px;
  color: inherit;
  text-decoration: none;
}
.hackathon-banner__eyebrow {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 11px;
  color: #dce9ff;
}
.hackathon-banner__eyebrow > span {
  color: #9ce5f3;
  font-size: 17px;
}
.hackathon-banner__intro strong {
  margin-top: 4px;
  font-family: var(--iwiki-font-display);
  font-size: 27px;
  line-height: 1.3;
  letter-spacing: -0.04em;
}
.hackathon-banner__description {
  margin-top: 6px;
  font-size: 12px;
  color: #dce9ff;
}
.hackathon-banner__button {
  display: inline-flex;
  gap: 22px;
  align-items: center;
  margin-top: 13px;
  border-radius: 4px;
  padding: 7px 12px;
  background: #fff;
  color: #2353a0;
  font-size: 12px;
  font-weight: 600;
}
.hackathon-banner__intro:hover .hackathon-banner__button {
  background: #e7f4ff;
}
.hackathon-banner__featured {
  display: block;
  min-width: 0;
  margin: 14px 24px 12px 0;
  color: inherit;
  text-decoration: none;
}
.hackathon-banner__window {
  border: 1px solid #ffffff40;
  border-radius: 5px;
  overflow: hidden;
  box-shadow: 0 10px 24px #102d6c30;
}
.hackathon-banner__window-top {
  display: flex;
  justify-content: space-between;
  padding: 3px 9px;
  background: #ffffff22;
  color: #cbe1ff;
  font-size: 9px;
}
.hackathon-banner__window :deep(.hackathon-cover) {
  aspect-ratio: 2.6;
}
.hackathon-banner__caption {
  display: flex;
  gap: 8px;
  margin-top: 7px;
  font-size: 10px;
  align-items: center;
  color: #dce9ff;
}
.hackathon-banner__caption b {
  font-weight: 500;
  color: #fff;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.hackathon-banner__caption > span {
  margin-left: auto;
}
.hackathon-banner__placeholder {
  display: flex;
  gap: 14px;
  align-items: center;
  align-self: stretch;
  background-image: radial-gradient(#ffffff25 1px, transparent 1px);
  background-size: 14px 14px;
  font-size: 12px;
  line-height: 1.9;
  color: #dce9ff;
}
.hackathon-banner__placeholder b {
  font-weight: 500;
  color: #fff;
}
.hackathon-banner__spark {
  font-size: 57px;
  color: #a9e3f3;
}
.hackathon-banner a:focus-visible {
  outline: 2px solid #a9e3f3;
  outline-offset: -4px;
}
@media (max-width: 900px) {
  .hackathon-banner {
    grid-template-columns: 1fr 220px;
  }
  .hackathon-banner__intro {
    padding: 20px;
  }
  .hackathon-banner__intro strong {
    font-size: 25px;
  }
}
@media (max-width: 640px) {
  .hackathon-banner {
    display: block;
    min-height: 0;
  }
  .hackathon-banner__intro {
    padding: 20px;
  }
  .hackathon-banner__featured,
  .hackathon-banner__placeholder {
    display: none;
  }
  .hackathon-banner__state {
    display: flex;
    padding: 12px 20px;
  }
}
</style>
