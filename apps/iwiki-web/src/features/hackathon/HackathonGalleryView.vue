<script setup lang="ts">
import { computed } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";
import { filterProjects, type HackathonProject } from "./catalog";
import { api } from "@/services/api";
import { useHackathonResource } from "./useHackathonResource";
import HackathonArchive from "./HackathonArchive.vue";
import HackathonCover from "./HackathonCover.vue";
import CompetitionHall from "./CompetitionHall.vue";
import { competitionTitle } from "./competitions";
import "./hackathon.css";
const props = defineProps<{ projects?: readonly HackathonProject[] }>();
const { data, loading, error, reload } = useHackathonResource(
  () =>
    props.projects !== undefined
      ? Promise.resolve(undefined)
      : api.listHackathonProjects(),
  () => props.projects,
);
const projects = computed(() => props.projects ?? data.value?.projects ?? []);
const route = useRoute();
const router = useRouter();
const editions = computed(() => [
  ...new Set(projects.value.map((project) => project.edition)),
]);
const categories = computed(() => [
  ...new Set(projects.value.map((project) => project.category)),
]);
const q = computed(() =>
  typeof route.query.q === "string" ? route.query.q : "",
);
const edition = computed(() =>
  typeof route.query.edition === "string" &&
  editions.value.includes(route.query.edition)
    ? route.query.edition
    : "",
);
const category = computed(() =>
  typeof route.query.category === "string" &&
  categories.value.includes(route.query.category)
    ? route.query.category
    : "",
);
const filtered = computed(() =>
  filterProjects(projects.value, {
    q: q.value,
    edition: edition.value,
    category: category.value,
  }),
);
const showHall = computed(() => !edition.value && !q.value && !category.value && route.query.view !== "works");
function selectEdition(value: string) {
  void router.replace({ query: value ? { edition: value } : {} });
}
function updateFilter(key: string, value: string) {
  void router.replace({ query: { ...route.query, ...(!edition.value ? { view: "works" } : {}), [key]: value || undefined } });
}
function resetFilters() {
  void router.replace({ query: { view: "works" } });
}
</script>

<template>
  <HackathonArchive
    :honor-mode="showHall && projects.length > 0"
    :editions="editions"
    :edition="edition"
    :chapters="[
      { id: 'gallery-intro', title: '展厅简介' },
      { id: 'gallery-works', title: '收录作品' },
    ]"
    @select-edition="selectEdition"
  >
    <div class="hackathon-page hackathon-gallery" :class="{ 'hackathon-gallery--hall': showHall && projects.length > 0 }">
      <header v-if="!showHall" id="gallery-intro" class="hackathon-heading">
        <p class="hackathon-eyebrow">{{ edition ? competitionTitle(edition) : "全部优秀作品" }}</p>
        <div class="hackathon-heading__line">
          <h1>
            软件工程学院赛事优秀作品展<span class="archive-title-sub"
              >从灵感，到可以体验的作品</span
            >
          </h1>
          <span v-if="projects.length" class="hackathon-count"
            >{{ projects.length }} 件收录作品</span
          >
        </div>
        <p class="hackathon-lead">
          探索优秀作品，体验同学们的创意，留下从想法到实现的经验。
        </p>
        <div class="hackathon-heading__rule" aria-hidden="true">
          <span></span>
        </div>
      </header>
      <RouterLink
        v-if="data?.canManage"
        class="hackathon-button"
        data-manage-link
        :to="{ name: 'hackathon-manage' }"
        >管理作品</RouterLink
      >
      <div id="gallery-works" class="archive-works">
        <div
          v-if="loading && props.projects === undefined"
          class="hackathon-empty"
          role="status"
        >
          正在加载作品…
        </div>
        <div v-else-if="error" class="hackathon-empty" role="alert">
          <h2>作品暂时无法加载</h2>
          <p>{{ error }}</p>
          <button class="hackathon-button" data-retry @click="reload">
            重试
          </button>
        </div>
        <template v-else-if="projects.length">
          <CompetitionHall v-if="showHall" :projects="projects" />
          <div v-else class="gallery-collection">
            <form class="hackathon-filters" role="search" @submit.prevent>
              <div class="gallery-filter-toolbar">
                <div class="gallery-filter-heading">
                  <span class="gallery-filter-mark" aria-hidden="true"></span>
                  <span>探索作品</span>
                  <span class="gallery-filter-total">{{ projects.length }} 件创意，等你发现</span>
                </div>
                <label class="hackathon-search">
                  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4.5 4.5" /></svg>
                  <span class="hackathon-sr-only">搜索作品、团队或技术</span>
                  <input
                    type="search"
                    :value="q"
                    placeholder="搜索作品、团队或技术"
                    @input="updateFilter('q', ($event.target as HTMLInputElement).value)"
                  />
                </label>
              </div>
              <div v-if="categories.length > 1" class="hackathon-filter-group">
                <span class="gallery-filter-label" id="gallery-category-label">作品分类</span>
                <div class="hackathon-categories" role="group" aria-labelledby="gallery-category-label">
                  <button type="button" :aria-pressed="!category" @click="updateFilter('category', '')">
                    全部作品<span class="gallery-category-count">{{ projects.length }}</span>
                  </button>
                  <button
                    v-for="item in categories"
                    :key="item"
                    type="button"
                    :aria-pressed="category === item"
                    @click="updateFilter('category', item)"
                  >
                    {{ item.replace(/[-－]/g, ' / ') }}<span class="gallery-category-count">{{ projects.filter(project => project.category === item).length }}</span>
                  </button>
                </div>
              </div>
            </form>
            <div class="gallery-results-row">
              <p class="hackathon-results" aria-live="polite" aria-atomic="true">
                <template v-if="q || category || edition">找到 <strong>{{ filtered.length }}</strong> 件作品</template>
                <template v-else>全部作品 <strong>{{ filtered.length }}</strong></template>
                <span v-if="q"> · “{{ q }}”</span>
              </p>
              <button v-if="q || category || edition" class="gallery-clear-filters" type="button" @click="resetFilters">
                <svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8" /></svg>清除筛选
              </button>
            </div>
            <div v-if="filtered.length" class="hackathon-grid">
              <article
                v-for="project in filtered"
                :key="project.slug"
                class="hackathon-card"
                data-project-card
              >
                <RouterLink
                  :to="{
                    name: 'hackathon-project',
                    params: { slug: project.slug },
                    query: {
                      view: !edition ? 'works' : undefined,
                      q: q || undefined,
                      edition: edition || undefined,
                      category: category || undefined,
                    },
                  }"
                  :aria-label="`查看作品：${project.name}`"
                >
                  <div class="hackathon-card__cover">
                    <HackathonCover
                      :src="project.cover"
                      :name="project.name"
                    /><span v-if="project.award" class="hackathon-award">{{
                      project.award
                    }}</span>
                  </div>
                  <div class="hackathon-card__body">
                    <span class="hackathon-card__category">{{
                      project.category
                    }}</span>
                    <h2>{{ project.name }}</h2>
                    <p>{{ project.summary }}</p>
                    <div class="hackathon-card__footer">
                      <span
                        >{{ project.team }}<br /><small>{{
                          project.edition
                        }}</small></span
                      ><span class="hackathon-card__arrow" aria-hidden="true"
                        >↗</span
                      >
                    </div>
                  </div>
                </RouterLink>
              </article>
            </div>
            <div v-else class="hackathon-empty">
              <span class="hackathon-empty__symbol" aria-hidden="true">⌕</span>
              <h2>没有找到匹配的作品</h2>
              <p>试试其他关键词，或清除筛选查看全部作品。</p>
              <button
                class="hackathon-button hackathon-button--primary"
                type="button"
                data-reset-filters
                @click="resetFilters"
              >
                清除筛选
              </button>
            </div>
          </div>
        </template>
        <div v-else class="hackathon-empty hackathon-empty--collection">
          <span class="hackathon-empty__symbol" aria-hidden="true">✦</span>
          <p class="hackathon-eyebrow">优秀作品 · 即将见面</p>
          <h2>作品正在整理中</h2>
          <p>项目介绍、演示与团队的创作经验，将在这里陆续收录。</p>
          <RouterLink class="hackathon-button" :to="{ name: 'home' }"
            >返回首页 <span aria-hidden="true">→</span></RouterLink
          >
        </div>
      </div>
    </div>
  </HackathonArchive>
</template>
