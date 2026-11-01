<script setup lang="ts">
import { nextTick, onScopeDispose, ref, watch } from "vue";
import { RouterLink, useRoute, type LocationQueryRaw } from "vue-router";
import "./hackathon.css";
import "./archive.css";
import { competitionTitle } from "./competitions";
const props = withDefaults(
  defineProps<{
    honorMode?: boolean;
    edition?: string;
    editions: readonly string[];
    selectedName?: string;
    chapters?: { id: string; title: string }[];
    galleryQuery?: LocationQueryRaw;
  }>(),
  { chapters: () => [] },
);
const emit = defineEmits<{ "select-edition": [value: string] }>();
const route = useRoute();
const archive = ref<HTMLElement>();
const notice = ref("");
let timer: ReturnType<typeof setTimeout> | undefined;
onScopeDispose(() => clearTimeout(timer));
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
  <div ref="archive" class="hackathon-archive" :class="{ 'hackathon-archive--honor': honorMode }">
    <div class="archive-canvas">
      <aside class="archive-sidebar" aria-label="作品展导航">
        <nav class="archive-competitions" aria-label="赛事">
          <span class="archive-nav-label">赛事</span>
          <RouterLink
            v-if="selectedName"
            :to="{ name: 'hackathon' }"
            class="archive-competition"
            >全部赛事</RouterLink
          >
          <button
            v-else
            type="button"
            class="archive-competition"
            :class="{ active: !edition }"
            :aria-pressed="!edition"
            @click="emit('select-edition', '')"
          >
            全部赛事
          </button>
          <template v-for="item in editions" :key="item">
            <RouterLink
              v-if="selectedName"
              :to="{ name: 'hackathon', query: { edition: item } }"
              class="archive-competition"
              :class="{ active: item === edition }"
              >{{ competitionTitle(item) }}</RouterLink
            >
            <button
              v-else
              type="button"
              class="archive-competition"
              :class="{ active: item === edition }"
              :aria-pressed="item === edition"
              @click="emit('select-edition', item)"
            >
              {{ competitionTitle(item) }}
            </button>
          </template>
        </nav>
      </aside>
      <div class="archive-content">
        <div class="archive-tools">
          <button
            class="hackathon-button archive-share"
            type="button"
            @click="share"
          >
            复制分享链接 ↗
          </button>
        </div>
        <slot />
      </div>
    </div>
    <p v-if="notice" class="archive-toast" role="status">{{ notice }}</p>
  </div>
</template>
