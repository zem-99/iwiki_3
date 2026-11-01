<script setup lang="ts">
import { nextTick, ref, watch } from "vue";
import { useRoute } from "vue-router";
import "./hackathon.css";
import "./archive.css";
import "./competition-hall.css";
const props = withDefaults(defineProps<{ chapters?: { id: string; title: string }[] }>(), { chapters: () => [] });
const route = useRoute();
const archive = ref<HTMLElement>();
function restoreChapter() {
  const chapter = props.chapters.find(item => `#${item.id}` === route.hash);
  const target = chapter ? document.getElementById(chapter.id) : null;
  if (target && archive.value?.contains(target)) target.scrollIntoView({ block: "start" });
}
watch(() => [route.path, route.hash, props.chapters], () => { void nextTick(restoreChapter); }, { immediate: true, flush: "post" });
</script>

<template>
  <div ref="archive" class="hackathon-archive">
    <div class="archive-canvas"><div class="archive-content"><slot /></div></div>
  </div>
</template>
