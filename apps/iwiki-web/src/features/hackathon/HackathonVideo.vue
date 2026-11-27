<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { parseVideoReference, videoEmbedIframeHtml } from "@sse/ui";
import { getApiBase, getAppBasePath } from "@/config/app-base";
import { safeLink } from "./catalog";

const props = defineProps<{ title: string; url: string }>();
const failed = ref(false);
watch(() => props.url, () => { failed.value = false; });
const url = computed(() => {
  const value = safeLink(props.url);
  if (value?.startsWith("/api/uploads/files/"))
    return `${getApiBase()}${value.slice(4)}`;
  return value?.startsWith("/hackathon-assets/")
    ? `${getAppBasePath()}${value.slice(1)}` : value;
});
const embed = computed(() => {
  const id = url.value ? parseVideoReference(url.value) : null;
  return id ? videoEmbedIframeHtml(id) : "";
});
const playable = computed(() => url.value && /\.(mp4|webm|mov|m4v)(?:[?#]|$)/i.test(url.value));
</script>

<template>
  <figure v-if="url" class="archive-video">
    <!-- Only the shared renderer's validated numeric ID can generate iframe HTML. -->
    <div v-if="embed" class="archive-video__embed" v-html="embed" />
    <video
      v-else-if="playable && !failed"
      :key="url"
      :src="url"
      :aria-label="title"
      controls
      playsinline
      preload="none"
      @error="failed = true"
    />
    <p v-else class="archive-video__error" role="status">
      视频暂时无法播放，可打开原视频查看。
    </p>
    <figcaption>
      <span>{{ title }}</span>
      <a :href="url" target="_blank" rel="noopener noreferrer">打开原视频 ↗</a>
    </figcaption>
  </figure>
</template>

<style scoped>
.archive-video { margin: 0 0 24px; }
.archive-video video, .archive-video__embed :deep(iframe) {
  display: block;
  width: 100%;
  aspect-ratio: 16 / 9;
  max-height: 70vh;
  border: 0;
  border-radius: 10px;
  background: #101827;
}
.archive-video figcaption {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 8px;
  padding-top: 10px;
  font-size: 13px;
  color: var(--iwiki-text-secondary);
}
.archive-video a { color: var(--iwiki-primary); }
.archive-video__error { padding: 24px; background: var(--iwiki-primary-soft); border-radius: 10px; }
</style>
