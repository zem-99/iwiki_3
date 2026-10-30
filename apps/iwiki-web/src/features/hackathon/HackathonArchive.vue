<script setup lang="ts">
import { computed, nextTick, onScopeDispose, ref, watch } from "vue";
import { RouterLink, useRoute, type LocationQueryRaw } from "vue-router";
import "./hackathon.css";
import "./archive.css";
const props = defineProps<{
  edition?: string;
  editions: readonly string[];
  selectedName?: string;
  selectedCategory?: string;
  chapters: { id: string; title: string }[];
  galleryQuery?: LocationQueryRaw;
}>();
const emit = defineEmits<{ "select-edition": [value: string] }>();
const route = useRoute();
const archive = ref<HTMLElement>();
const notice = ref("");
let timer: ReturnType<typeof setTimeout> | undefined;
onScopeDispose(() => clearTimeout(timer));
const activeChapter = computed(() =>
  props.chapters.some((chapter) => `#${chapter.id}` === route.hash)
    ? route.hash.slice(1)
    : props.chapters[0]?.id,
);
function chapterTarget(id: string) {
  return { path: route.path, query: route.query, hash: `#${id}` };
}
function restoreChapter() {
  const chapter = props.chapters.find((item) => `#${item.id}` === route.hash);
  const target = chapter ? document.getElementById(chapter.id) : null;
  if (target && archive.value?.contains(target))
    target.scrollIntoView({ block: "start" });
}
watch(
  () => [route.path, route.hash, props.chapters],
  () => {
    void nextTick(restoreChapter);
  },
  { immediate: true, flush: "post" },
);
function revisitChapter(id: string, event: MouseEvent) {
  if (
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    !event.altKey &&
    event.button === 0 &&
    route.hash === `#${id}`
  )
    restoreChapter();
}
async function share() {
  try {
    await navigator.clipboard.writeText(window.location.href.split("#")[0]);
    notice.value = "分享链接已复制";
  } catch {
    notice.value = "暂时无法复制，请从浏览器地址栏复制链接";
  }
  clearTimeout(timer);
  timer = setTimeout(() => {
    notice.value = "";
  }, 3000);
}
</script>

<template>
  <div ref="archive" class="hackathon-archive">
    <header class="archive-topbar">
      <RouterLink :to="{ name: 'hackathon' }" class="archive-brand">
        <span class="archive-brandmark" aria-hidden="true"
          >A<span>↗</span></span
        >
        优秀作品展 <span class="archive-brand__en">PROJECT GALLERY</span>
      </RouterLink>
      <div class="archive-breadcrumb">
        {{ edition || "全部赛事"
        }}<template v-if="selectedName"
          ><span>/</span>{{ selectedName }}</template
        >
      </div>
      <div class="archive-topbar__actions">
        <RouterLink :to="{ name: 'home' }" class="archive-home"
          >返回 iWiki</RouterLink
        >
        <button class="archive-share" type="button" @click="share">
          复制分享链接 ↗
        </button>
      </div>
    </header>
    <div class="archive-canvas">
      <aside class="archive-sidebar" aria-label="作品展导航">
        <nav class="archive-competitions" aria-label="赛事">
          <span class="archive-nav-label">赛事</span>
          <RouterLink
            v-if="selectedName"
            :to="{ name: 'hackathon', query: galleryQuery }"
            class="archive-competition"
            data-gallery-back
            >← 全部作品</RouterLink
          >
          <button
            v-else
            type="button"
            class="archive-competition"
            :class="{ active: !edition }"
            :aria-pressed="!edition"
            @click="emit('select-edition', '')"
          >
            全部作品
          </button>
          <template v-for="item in editions" :key="item">
            <RouterLink
              v-if="selectedName"
              :to="{ name: 'hackathon', query: { edition: item } }"
              class="archive-competition active"
              >{{ item }}</RouterLink
            >
            <button
              v-else
              type="button"
              class="archive-competition"
              :class="{ active: item === edition }"
              :aria-pressed="item === edition"
              @click="emit('select-edition', item)"
            >
              {{ item }}
            </button>
          </template>
        </nav>
        <div class="archive-document-nav">
          <div class="archive-selected-work">
            <span class="archive-tiny-icon" aria-hidden="true">{{
              selectedName?.slice(0, 1) || "A"
            }}</span>
            <div>
              <strong>{{ selectedName || "优秀作品展" }}</strong
              ><small>{{ selectedCategory || "从灵感到作品" }}</small>
            </div>
          </div>
          <span class="archive-nav-label">目录</span>
          <nav aria-label="章节目录">
            <RouterLink
              v-for="(chapter, index) in chapters"
              :key="chapter.id"
              :to="chapterTarget(chapter.id)"
              :class="{ active: activeChapter === chapter.id }"
              :aria-current="
                activeChapter === chapter.id ? 'location' : undefined
              "
              @click="revisitChapter(chapter.id, $event)"
              ><span>{{ String(index + 1).padStart(2, "0") }}</span
              >{{ chapter.title }}</RouterLink
            >
          </nav>
        </div>
      </aside>
      <div class="archive-content"><slot /></div>
    </div>
    <p v-if="notice" class="archive-toast" role="status">{{ notice }}</p>
  </div>
</template>
