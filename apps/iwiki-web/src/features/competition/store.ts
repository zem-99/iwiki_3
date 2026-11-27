/** 竞赛组队板块状态：未读消息角标与“我的发布”计数，来自 /api/competition 轻量接口。 */
import { computed, reactive } from 'vue';
import { competitionApi } from './api';

interface CompetitionStoreState {
  loaded: boolean;
  loading: boolean;
  error: string;
  unreadMessages: number;
  openPostCount: number;
  applicationCount: number;
}

const state = reactive<CompetitionStoreState>({
  loaded: false,
  loading: false,
  error: '',
  unreadMessages: 0,
  openPostCount: 0,
  applicationCount: 0,
});

async function loadOverview(): Promise<void> {
  if (state.loading) return;
  state.loading = true;
  state.error = '';
  try {
    const [messages, mine, applications] = await Promise.all([
      competitionApi.messages(),
      competitionApi.myPosts(),
      competitionApi.myApplications(),
    ]);
    state.unreadMessages = messages.unread;
    state.openPostCount = mine.items.filter((item) => item.status === 'open').length;
    state.applicationCount = applications.items.length;
    state.loaded = true;
  } catch (cause) {
    state.error = cause instanceof Error ? cause.message : '竞赛组队板块载入失败，请稍后重试。';
  } finally {
    state.loading = false;
  }
}

/** 只刷新未读角标（路由切换后调用），失败不打扰用户。 */
async function refreshCounters(): Promise<void> {
  try {
    const messages = await competitionApi.messages();
    state.unreadMessages = messages.unread;
  } catch { /* 角标刷新失败保持旧值 */ }
}

const hasUnread = computed(() => state.unreadMessages > 0);

export function useCompetitionStore() {
  return { state, loadOverview, refreshCounters, hasUnread };
}
