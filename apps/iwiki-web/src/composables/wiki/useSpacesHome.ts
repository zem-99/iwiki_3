import { computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useWikiStore } from '@/stores/wiki';
import { formatReadTime, excerptContent } from '@/utils/format';

export function useSpacesHome() {
  const router = useRouter();
  const wiki = useWikiStore();

  const recentRead = computed(() =>
    wiki.getRecentRead(12).map(({ page, space, record }) => ({
      page,
      space,
      record,
      excerpt: page ? excerptContent(page.content, 96) : '',
    }))
  );

  function openPage(spaceId: string, pageId: string) {
    router.push({ name: 'page', params: { spaceId, pageId } });
  }

  onMounted(async () => {
    await Promise.allSettled([wiki.loadMyDocuments(), wiki.loadMyAccessRequests()]);
  });

  return {
    wiki,
    recentRead,
    formatReadTime,
    openPage,
  };
}
