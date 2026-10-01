import { computed } from 'vue';
import { useWikiStore } from '@/stores/wiki';
import { useAuthStore } from '@/stores/auth';
import { normalizeAvatarUrl } from '@/utils/avatar';

export function useUserAvatar() {
  const wiki = useWikiStore();
  const auth = useAuthStore();

  return computed(() =>
    normalizeAvatarUrl(wiki.currentUser.avatarUrl ?? auth.user?.avatarUrl)
  );
}
