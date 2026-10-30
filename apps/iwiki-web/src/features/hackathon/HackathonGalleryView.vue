<script setup lang="ts">
import { computed } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";
import { filterProjects, type HackathonProject } from "./catalog";
import { api } from "@/services/api";
import { useHackathonResource } from "./useHackathonResource";
import HackathonArchive from "./HackathonArchive.vue";
import HackathonCover from "./HackathonCover.vue";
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
function updateFilter(key: string, value: string) {
  void router.replace({ query: { ...route.query, [key]: value || undefined } });
}
function resetFilters() {
  void router.replace({ query: {} });
}
</script>

<template>
  <HackathonArchive
    :editions="editions"
    :edition="edition"
    :chapters="[
      { id: 'gallery-intro', title: '展厅简介' },
      { id: 'gallery-works', title: '收录作品' },
    ]"
    @select-edition="updateFilter('edition', $event)"
  >
    <div class="hackathon-page hackathon-gallery">
      <header id="gallery-intro" class="hackathon-heading">
        <p class="hackathon-eyebrow">优秀作品 / 作品档案</p>
        <div class="hackathon-heading__line">
          <h1>
            优秀作品展<span class="archive-title-sub"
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
          <form class="hackathon-filters" role="search" @submit.prevent>
            <div class="hackathon-filter-group">
              <label v-if="editions.length > 1" class="hackathon-edition"
                ><span class="hackathon-sr-only">筛选届次</span
                ><select
                  :value="edition"
                  @change="
                    updateFilter(
                      'edition',
                      ($event.target as HTMLSelectElement).value,
                    )
                  "
                >
                  <option value="">全部届次</option>
                  <option v-for="item in editions" :key="item" :value="item">
                    {{ item }}
                  </option>
                </select></label
              >
              <div
                v-if="categories.length > 1"
                class="hackathon-categories"
                aria-label="作品分类"
              >
                <button
                  type="button"
                  :aria-pressed="!category"
                  @click="updateFilter('category', '')"
                >
                  全部</button
                ><button
                  v-for="item in categories"
                  :key="item"
                  type="button"
                  :aria-pressed="category === item"
                  @click="updateFilter('category', item)"
                >
                  {{ item }}
                </button>
              </div>
            </div>
            <label class="hackathon-search"
              ><span aria-hidden="true">⌕</span
              ><span class="hackathon-sr-only">搜索作品、团队或技术</span
              ><input
                type="search"
                :value="q"
                placeholder="搜索作品、团队或技术"
                @input="
                  updateFilter('q', ($event.target as HTMLInputElement).value)
                "
            /></label>
          </form>
          <p class="hackathon-results" aria-live="polite">
            {{ filtered.length }} 件作品<span v-if="q"> · 搜索“{{ q }}”</span>
          </p>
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
