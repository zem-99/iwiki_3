<script setup lang="ts">
import { computed, ref, watch } from 'vue';

const props = defineProps<{ name?: string; src?: string; size?: 'sm' | 'md' | 'lg' }>();

const imgFailed = ref(false);

watch(
  () => props.src,
  () => {
    imgFailed.value = false;
  }
);

const showImage = computed(() => Boolean(props.src?.trim()) && !imgFailed.value);
</script>

<template>
  <div
    class="sl-avatar"
    :class="[`sl-avatar--${size || 'md'}`, { 'sl-avatar--photo': showImage }]"
    :aria-label="name ? `${name} 的头像` : '用户头像'"
    role="img"
  >
    <img
      v-if="showImage"
      :src="src"
      :alt="name ? `${name} 的头像` : '用户头像'"
      class="sl-avatar__img"
      @error="imgFailed = true"
    />
    <svg
      v-else
      class="sl-avatar__icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.75"
      aria-hidden="true"
    >
      <circle cx="12" cy="8" r="4" />
      <path d="M5 20c0-3.314 3.134-6 7-6s7 2.686 7 6" />
    </svg>
  </div>
</template>

<style scoped>
.sl-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: var(--sl-bg-muted, #f4f4f5);
  color: var(--sl-text-secondary, #a1a1aa);
  flex-shrink: 0;
  overflow: hidden;
}
.sl-avatar--photo {
  background: var(--sl-bg-muted, #f4f4f5);
}
.sl-avatar__img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.sl-avatar__icon {
  width: 58%;
  height: 58%;
}
.sl-avatar--sm { width: 28px; height: 28px; }
.sl-avatar--md { width: 36px; height: 36px; }
.sl-avatar--lg { width: 44px; height: 44px; }
</style>
