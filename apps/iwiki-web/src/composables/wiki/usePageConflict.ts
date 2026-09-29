import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useWikiStore } from '@/stores/wiki';
import {
  applyConflictChoice,
  countRemainingConflicts,
  hasConflictMarkers,
  parseConflictBlocks,
  type ConflictChoice,
} from '@/utils/conflict-markers';
import {
  clearConflictSession,
  loadConflictSession,
  saveConflictSession,
  type ConflictSession,
} from '@/utils/conflict-session';

export function usePageConflict() {
  const route = useRoute();
  const router = useRouter();
  const wiki = useWikiStore();

  const pageId = computed(() => route.params.pageId as string);
  const spaceId = computed(() => route.params.spaceId as string);
  const page = computed(() => wiki.getPage(pageId.value));

  const session = ref<ConflictSession | null>(null);
  const content = ref('');
  const submitting = ref(false);
  const loadError = ref('');

  const blocks = computed(() => parseConflictBlocks(content.value));
  const remaining = computed(() => countRemainingConflicts(content.value));

  async function load() {
    loadError.value = '';
    let s = loadConflictSession(pageId.value);
    if (!s) {
      const remote = await wiki.getWikiConflictDraft(pageId.value);
      if (remote) {
        s = {
          pageId: pageId.value,
          spaceId: spaceId.value,
          baseRevNo: remote.baseRevNo,
          mergedDraft: remote.mergedDraft,
          title: page.value?.title ?? '',
          visibility: page.value?.visibility ?? 'public',
          allowedUserIds: page.value?.allowedUserIds ?? [],
        };
        saveConflictSession(s);
      }
    }
    if (!s) {
      loadError.value = '没有待处理的冲突，或冲突草稿已过期';
      return;
    }
    session.value = s;
    content.value = s.mergedDraft;
  }

  function pick(blockIndex: number, choice: ConflictChoice) {
    content.value = applyConflictChoice(content.value, blockIndex, choice);
    if (session.value) {
      saveConflictSession({ ...session.value, mergedDraft: content.value });
    }
  }

  async function submitResolved() {
    if (hasConflictMarkers(content.value)) {
      window.alert('仍存在未解决的冲突，请为每个冲突块选择保留方案');
      return;
    }
    if (!session.value) return;

    submitting.value = true;
    try {
      await wiki.resolveWikiConflict(pageId.value, content.value, {
        title: session.value.title,
        visibility: session.value.visibility as import('@/stores/wiki').PageVisibility,
        allowedUserIds: session.value.allowedUserIds,
        allowedTeams: session.value.allowedTeams,
      });
      clearConflictSession(pageId.value);
      await router.replace({
        name: 'page',
        params: { spaceId: spaceId.value, pageId: pageId.value },
      });
    } catch (e) {
      window.alert(e instanceof Error ? e.message : '提交失败');
    } finally {
      submitting.value = false;
    }
  }

  function goBackEdit() {
    router.push({
      name: 'page',
      params: { spaceId: spaceId.value, pageId: pageId.value },
    });
  }

  onMounted(load);

  return {
    page,
    session,
    content,
    blocks,
    remaining,
    submitting,
    loadError,
    pick,
    submitResolved,
    goBackEdit,
  };
}
