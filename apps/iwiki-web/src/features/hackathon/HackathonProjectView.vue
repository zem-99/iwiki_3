<script setup lang="ts">
import { computed } from "vue";
import { RouterLink, useRoute } from "vue-router";
import { safeLink, type HackathonProject } from "./catalog";
import { api } from "@/services/api";
import { useHackathonResource } from "./useHackathonResource";
import HackathonCover from "./HackathonCover.vue";
import "./hackathon.css";
const props = defineProps<{ projects?: readonly HackathonProject[] }>();
const route = useRoute();
const returnQuery = computed(() =>
  Object.fromEntries(
    ["q", "edition", "category"].flatMap((key) =>
      typeof route.query[key] === "string" ? [[key, route.query[key]]] : [],
    ),
  ),
);
const { data, loading, error, status, reload } = useHackathonResource(
  () =>
    props.projects !== undefined
      ? Promise.resolve(undefined)
      : api.getHackathonProject(String(route.params.slug)),
  () => [route.params.slug, props.projects],
);
const project = computed(() =>
  props.projects !== undefined
    ? props.projects.find((item) => item.slug === route.params.slug)
    : data.value,
);
const actions = computed(() =>
  project.value
    ? [
        {
          label: "在线体验",
          url: safeLink(project.value.demoUrl),
          kind: "demo",
        },
        {
          label: "查看源码",
          url: safeLink(project.value.sourceUrl),
          kind: "source",
        },
        {
          label: "阅读项目文档",
          url: safeLink(project.value.documentUrl),
          kind: "document",
        },
      ].filter((action) => action.url)
    : [],
);
</script>

<template>
  <div class="hackathon-page hackathon-project">
    <RouterLink
      :to="{ name: 'hackathon', query: returnQuery }"
      class="hackathon-back"
      data-gallery-back
      >← 全部作品</RouterLink
    >
    <div
      v-if="loading && projects === undefined"
      class="hackathon-empty"
      role="status"
    >
      正在加载作品…
    </div>
    <div
      v-else-if="error && status !== 404"
      class="hackathon-empty"
      role="alert"
    >
      <h1>作品暂时无法加载</h1>
      <p>{{ error }}</p>
      <button class="hackathon-button" data-retry @click="reload">重试</button>
    </div>
    <template v-else-if="project">
      <header class="hackathon-project__heading">
        <p class="hackathon-eyebrow">
          {{ project.edition }} / {{ project.category }}
        </p>
        <h1>{{ project.name }}</h1>
        <p class="hackathon-lead">{{ project.summary }}</p>
        <div class="hackathon-project__meta">
          <span>{{ project.team }}</span
          ><span v-if="project.award" class="hackathon-tag">{{
            project.award
          }}</span>
        </div>
        <div v-if="actions.length" class="hackathon-actions">
          <template v-for="action in actions" :key="action.kind"
            ><RouterLink
              v-if="action.url!.startsWith('/')"
              :to="action.url!"
              :class="[
                'hackathon-button',
                { 'hackathon-button--primary': action.kind === 'demo' },
              ]"
              :data-demo-link="action.kind === 'demo' ? '' : undefined"
              :data-source-link="action.kind === 'source' ? '' : undefined"
              :data-document-link="action.kind === 'document' ? '' : undefined"
              >{{ action.label }} <span aria-hidden="true">→</span></RouterLink
            ><a
              v-else
              :href="action.url"
              target="_blank"
              rel="noopener noreferrer"
              :class="[
                'hackathon-button',
                { 'hackathon-button--primary': action.kind === 'demo' },
              ]"
              :data-demo-link="action.kind === 'demo' ? '' : undefined"
              :data-source-link="action.kind === 'source' ? '' : undefined"
              :data-document-link="action.kind === 'document' ? '' : undefined"
              >{{ action.label }} <span aria-hidden="true">↗</span
              ><span class="hackathon-sr-only">（新窗口打开）</span></a
            ></template
          >
        </div>
      </header>
      <div class="hackathon-project__layout">
        <div class="hackathon-project__main">
          <div class="hackathon-project__hero">
            <HackathonCover
              :key="project.slug"
              :src="project.cover"
              :name="project.name"
              eager
            />
          </div>
          <section
            v-for="section in project.sections"
            :key="section.title"
            class="hackathon-project__section"
          >
            <h2>{{ section.title }}</h2>
            <p v-for="(paragraph, index) in section.paragraphs" :key="index">
              {{ paragraph }}
            </p>
          </section>
          <section
            v-if="project.screenshots?.length"
            class="hackathon-project__section"
          >
            <h2>作品图集</h2>
            <figure
              v-for="screenshot in project.screenshots"
              :key="screenshot.src"
            >
              <HackathonCover
                :src="screenshot.src"
                :name="screenshot.caption"
              />
              <figcaption>{{ screenshot.caption }}</figcaption>
            </figure>
          </section>
        </div>
        <aside class="hackathon-project__aside" aria-label="作品信息">
          <h2>关于作品</h2>
          <dl>
            <dt>创作团队</dt>
            <dd>{{ project.team }}</dd>
            <dt>所属届次</dt>
            <dd>{{ project.edition }}</dd>
            <dt>作品分类</dt>
            <dd>{{ project.category }}</dd>
          </dl>
          <template v-if="project.technologies.length"
            ><h2>使用的技术</h2>
            <div class="hackathon-tags">
              <span
                v-for="technology in project.technologies"
                :key="technology"
                class="hackathon-tag"
                >{{ technology }}</span
              >
            </div></template
          >
        </aside>
      </div>
    </template>
    <div v-else class="hackathon-empty">
      <span class="hackathon-empty__symbol" aria-hidden="true">◇</span>
      <h1>未找到这件作品</h1>
      <p>链接可能已变更，返回展厅看看其他作品。</p>
      <RouterLink
        class="hackathon-button hackathon-button--primary"
        :to="{ name: 'hackathon', query: returnQuery }"
        >浏览全部作品 →</RouterLink
      >
    </div>
  </div>
</template>
