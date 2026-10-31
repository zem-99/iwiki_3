<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { getAppBasePath } from "@/config/app-base";
import { safeLink } from "./catalog";
const props = defineProps<{ src?: string; name: string; eager?: boolean }>();
const failed = ref(false);
watch(
  () => props.src,
  () => {
    failed.value = false;
  },
);
const imageSrc = computed(() => {
  const src = safeLink(props.src);
  return src?.startsWith("/") ? `${getAppBasePath()}${src.slice(1)}` : src;
});
</script>

<template>
  <div class="hackathon-cover">
    <img
      v-if="imageSrc && !failed"
      :src="imageSrc"
      :alt="`${name}界面截图`"
      :loading="eager ? 'eager' : 'lazy'"
      decoding="async"
      @error="failed = true"
    />
    <div v-else class="hackathon-cover__fallback" data-cover-fallback>
      <svg viewBox="0 0 120 90" fill="none" aria-hidden="true">
        <rect
          x="12"
          y="12"
          width="96"
          height="66"
          rx="6"
          stroke="currentColor"
          stroke-width="2"
        />
        <path
          d="M12 28h96M22 21h3m5 0h3m5 0h3M43 43l-12 10 12 10m34-20 12 10-12 10M65 39 55 67"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
      <span>{{ name }}</span>
    </div>
  </div>
</template>

<style scoped>
.hackathon-cover {
  aspect-ratio: 16 / 10;
  width: 100%;
  overflow: hidden;
  background: var(--iwiki-primary-soft);
}
.hackathon-cover img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.hackathon-cover__fallback {
  display: flex;
  height: 100%;
  min-height: 100px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  background:
    radial-gradient(circle at 75% 15%, #d7edf8, transparent 65%),
    var(--iwiki-primary-soft);
  color: #4975ac;
}
.hackathon-cover__fallback svg {
  width: 100px;
  max-height: 50%;
}
.hackathon-cover__fallback span {
  max-width: 85%;
  text-align: center;
  font-size: 13px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
</style>
