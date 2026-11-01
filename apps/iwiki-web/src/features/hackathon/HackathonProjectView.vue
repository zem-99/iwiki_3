<script setup lang="ts">
import { computed } from "vue";
import { RouterLink, useRoute } from "vue-router";
import { safeLink, type HackathonProject } from "./catalog";
import { api } from "@/services/api";
import { useHackathonResource } from "./useHackathonResource";
import HackathonCover from "./HackathonCover.vue";
import HackathonArchive from "./HackathonArchive.vue";
import HackathonVideo from "./HackathonVideo.vue";
const props = defineProps<{ projects?: readonly HackathonProject[] }>();
const route = useRoute();
const returnQuery = computed(() =>
  Object.fromEntries(
    ["q", "edition", "category", "view"].flatMap((key) =>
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
/** 赛事列表与展厅同源：详情页侧边栏需要全部届次，而不是当前作品的一个。 */
const catalog = useHackathonResource(
  () =>
    props.projects !== undefined
      ? Promise.resolve(undefined)
      : api.listHackathonProjects(),
  () => props.projects,
);
const editions = computed(() => [
  ...new Set(
    (props.projects ?? catalog.data.value?.projects ?? []).map(
      (project) => project.edition,
    ),
  ),
]);
const project = computed(() =>
  props.projects !== undefined
    ? props.projects.find((item) => item.slug === route.params.slug)
    : data.value,
);
const documentUrl = computed(() => safeLink(project.value?.documentUrl));
const cover = computed(() => safeLink(project.value?.cover));
const actions = computed(() =>
  project.value
    ? [
        {
          label: "在线体验",
          kicker: "LIVE EXPERIENCE",
          description: "打开作品，体验团队的创意与成果。",
          url: safeLink(project.value.demoUrl),
          kind: "demo",
        },
        {
          label: "查看源码",
          kicker: "OPEN SOURCE",
          description: "了解项目结构与实现，继续探索作品。",
          url: safeLink(project.value.sourceUrl),
          kind: "source",
        },
      ].filter((action) => action.url)
    : [],
);
const chapters = computed(() =>
  !project.value
    ? []
    : [
        ...(cover.value ? [{ id: "project-visual", title: "作品展示" }] : []),
        { id: "project-intro", title: "作品简介" },
        ...(project.value.videos?.length ? [{ id: "project-videos", title: "演示视频" }] : []),
        ...project.value.sections.map((section, index) => ({
          id: `project-section-${index}`,
          title: section.title,
        })),
        ...(project.value.screenshots?.length
          ? [{ id: "project-gallery", title: "作品图集" }]
          : []),
        ...(documentUrl.value
          ? [{ id: "project-document", title: "项目说明书" }]
          : []),
        ...(actions.value.length
          ? [{ id: "project-resources", title: "体验与源码" }]
          : []),
      ],
);
function number(id: string) {
  return String(
    chapters.value.findIndex((chapter) => chapter.id === id) + 1,
  ).padStart(2, "0");
}
</script>

<template>
  <HackathonArchive
    :editions="editions"
    :edition="project?.edition"
    :selected-name="project?.name || '作品档案'"
    :chapters="chapters"
    :gallery-query="returnQuery"
  >
    <div class="hackathon-page hackathon-project">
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
        <button class="hackathon-button" data-retry @click="reload">
          重试
        </button>
      </div>
      <template v-else-if="project">
        <header class="hackathon-project__heading">
          <div class="archive-document-meta">
            <span>优秀作品 / 作品档案</span
            ><span v-if="project.award" class="archive-award"
              >✦ {{ project.award }}</span
            >
          </div>
          <h1>{{ project.name }}</h1>
          <p class="archive-team">{{ project.team }} <span>团队</span></p>
          <div class="hackathon-tags">
            <span class="hackathon-tag">{{ project.category }}</span>
          </div>
          <div class="archive-authors">
            <span
              >创作团队 <strong>{{ project.team }}</strong></span
            ><span>{{ project.edition }}</span>
          </div>
        </header>
        <section v-if="cover" id="project-visual" class="archive-section">
          <div class="archive-section-heading">
            <span>{{ number("project-visual") }}</span>
            <h2>作品展示</h2>
          </div>
          <div class="archive-project-visual">
            <HackathonCover
              :key="project.slug"
              :src="cover"
              :name="project.name"
              eager
            />
          </div>
        </section>
        <section id="project-intro" class="archive-section">
          <div class="archive-section-heading">
            <span>{{ number("project-intro") }}</span>
            <h2>作品简介</h2>
          </div>
          <p class="archive-intro">{{ project.summary }}</p>
          <div v-if="project.technologies.length" class="archive-technologies">
            <span>使用的技术</span>
            <div class="hackathon-tags">
              <span
                v-for="technology in project.technologies"
                :key="technology"
                class="hackathon-tag"
                >{{ technology }}</span
              >
            </div>
          </div>
        </section>
        <section v-if="project.videos?.length" id="project-videos" class="archive-section">
          <div class="archive-section-heading">
            <span>{{ number("project-videos") }}</span><h2>演示视频</h2>
          </div>
          <HackathonVideo
            v-for="(video, index) in project.videos"
            :key="`${project.slug}-${index}-${video.url}`"
            :title="video.title"
            :url="video.url"
          />
        </section>
        <section
          v-for="(section, index) in project.sections"
          :id="`project-section-${index}`"
          :key="`${project.slug}-${index}`"
          class="archive-section"
        >
          <div class="archive-section-heading">
            <span>{{ number(`project-section-${index}`) }}</span>
            <h2>{{ section.title }}</h2>
          </div>
          <p
            v-for="(paragraph, paragraphIndex) in section.paragraphs"
            :key="paragraphIndex"
          >
            {{ paragraph }}
          </p>
        </section>
        <section
          v-if="project.screenshots?.length"
          id="project-gallery"
          class="archive-section"
        >
          <div class="archive-section-heading">
            <span>{{ number("project-gallery") }}</span>
            <h2>作品图集</h2>
          </div>
          <figure
            v-for="screenshot in project.screenshots"
            :key="screenshot.src"
            class="archive-figure"
          >
            <HackathonCover :src="screenshot.src" :name="screenshot.caption" />
            <figcaption>{{ screenshot.caption }}</figcaption>
          </figure>
        </section>
        <section
          v-if="documentUrl"
          id="project-document"
          class="archive-section"
        >
          <div class="archive-section-heading">
            <span>{{ number("project-document") }}</span>
            <h2>项目说明书</h2>
          </div>
          <div class="archive-document-card">
            <span class="archive-file-icon" aria-hidden="true">DOC</span>
            <div>
              <h3>{{ project.name }} · 项目文档</h3>
              <p>阅读团队提供的作品资料与项目说明。</p>
              <RouterLink
                v-if="documentUrl.startsWith('/')"
                :to="documentUrl"
                class="archive-text-link"
                data-document-link
                >阅读项目文档 →</RouterLink
              >
              <a
                v-else
                :href="documentUrl"
                class="archive-text-link"
                target="_blank"
                rel="noopener noreferrer"
                data-document-link
                >阅读项目文档 ↗<span class="hackathon-sr-only"
                  >（新窗口打开）</span
                ></a
              >
            </div>
          </div>
        </section>
        <section
          v-if="actions.length"
          id="project-resources"
          class="archive-section"
        >
          <div class="archive-section-heading">
            <span>{{ number("project-resources") }}</span>
            <h2>体验与源码</h2>
          </div>
          <div class="archive-resources">
            <component
              :is="action.url!.startsWith('/') ? RouterLink : 'a'"
              v-for="action in actions"
              :key="action.kind"
              :to="action.url!.startsWith('/') ? action.url : undefined"
              :href="action.url!.startsWith('/') ? undefined : action.url"
              :target="action.url!.startsWith('/') ? undefined : '_blank'"
              :rel="
                action.url!.startsWith('/') ? undefined : 'noopener noreferrer'
              "
              :data-demo-link="action.kind === 'demo' ? '' : undefined"
              :data-source-link="action.kind === 'source' ? '' : undefined"
              class="archive-resource"
              ><span class="archive-resource__kicker"
                >{{ action.kicker }}<b aria-hidden="true">↗</b></span
              >
              <h3>{{ action.label }}</h3>
              <p>{{ action.description }}</p>
              <span class="archive-resource__destination"
                >{{ action.url
                }}<span
                  v-if="!action.url!.startsWith('/')"
                  class="hackathon-sr-only"
                  >（新窗口打开）</span
                ></span
              ></component
            >
          </div>
        </section>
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
  </HackathonArchive>
</template>
