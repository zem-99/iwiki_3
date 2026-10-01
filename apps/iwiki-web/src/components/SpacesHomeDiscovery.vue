<script setup lang="ts">
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { useWikiStore } from '@/stores/wiki';

const wiki = useWikiStore();
const router = useRouter();

const hotPages = computed(() => wiki.hotPages.slice(0, 5));

const quickLinks = computed(() => {
  const ids = ['quick-start', 'md-showcase', 'oauth-permissions', 'deploy-guide'];
  return ids
    .map((id) => wiki.getPage(id))
    .filter((p): p is NonNullable<typeof p> => Boolean(p && wiki.canViewPage(p)))
    .slice(0, 5);
});

const hasContent = computed(() => hotPages.value.length > 0 || quickLinks.value.length > 0);

function openPage(spaceId: string, pageId: string) {
  router.push({ name: 'page', params: { spaceId, pageId } });
}
</script>

<template>
  <footer v-if="hasContent" class="spaces-footer">
    <div v-if="hotPages.length" class="spaces-footer__row">
      <span class="spaces-footer__label">热门文档</span>
      <nav class="spaces-footer__links">
        <button
          v-for="p in hotPages"
          :key="p.id"
          type="button"
          class="spaces-footer__link"
          @click="openPage(p.spaceId, p.id)"
        >
          {{ p.title }}
          <span class="spaces-footer__meta">{{ p.viewCount }} 次</span>
        </button>
      </nav>
    </div>
    <div v-if="quickLinks.length" class="spaces-footer__row">
      <span class="spaces-footer__label">推荐入口</span>
      <nav class="spaces-footer__links">
        <button
          v-for="link in quickLinks"
          :key="link.id"
          type="button"
          class="spaces-footer__link"
          @click="openPage(link.spaceId, link.id)"
        >
          {{ link.title }}
          <span class="spaces-footer__meta">{{ wiki.getSpace(link.spaceId)?.name }}</span>
        </button>
      </nav>
    </div>
  </footer>
</template>

<style scoped>
.spaces-footer {
  margin-top: 0.5rem;
  padding-top: 1rem;
  border-top: 1px solid var(--iwiki-border-subtle);
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
}
.spaces-footer__row {
  display: flex;
  align-items: flex-start;
  gap: 0.75rem;
  min-width: 0;
}
.spaces-footer__label {
  flex-shrink: 0;
  width: 4.5rem;
  padding-top: 0.3125rem;
  font-size: 0.6875rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--iwiki-muted-fg);
}
.spaces-footer__links {
  display: flex;
  flex-wrap: wrap;
  gap: 0.375rem 0.5rem;
  min-width: 0;
}
.spaces-footer__link {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  padding: 0.3125rem 0.625rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius);
  background: transparent;
  font-family: inherit;
  font-size: 0.75rem;
  color: var(--iwiki-fg-secondary);
  cursor: pointer;
  transition: background var(--iwiki-duration) var(--iwiki-ease),
              border-color var(--iwiki-duration) var(--iwiki-ease),
              color var(--iwiki-duration) var(--iwiki-ease);
}
.spaces-footer__link:hover {
  background: var(--iwiki-muted);
  border-color: var(--iwiki-primary-border);
  color: var(--iwiki-fg);
}
.spaces-footer__meta {
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg);
}

@media (max-width: 560px) {
  .spaces-footer__row {
    flex-direction: column;
    gap: 0.375rem;
  }
  .spaces-footer__label {
    width: auto;
    padding-top: 0;
  }
}
</style>
