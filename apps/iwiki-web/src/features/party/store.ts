/** 党务板块会话状态：全部来自 /api/party/session，浏览器只保存服务器发的角色。 */
import { computed, reactive } from 'vue';
import { partyApi } from './api';
import type { PartyRole, PartySession } from './types';

interface PartyStoreState extends PartySession {
  loaded: boolean;
  loading: boolean;
  error: string;
}

const state = reactive<PartyStoreState>({
  loaded: false,
  loading: false,
  error: '',
  requiresRealName: false,
  user: { id: '', name: '' },
  role: 'guest',
  isTeacher: false,
  isPlatformAdmin: false,
  testAccount: false,
  membership: null,
  pendingApplication: null,
  unreadMessages: 0,
});

function applySession(payload: PartySession) {
  state.user = payload.user;
  state.requiresRealName = payload.requiresRealName === true;
  state.localMeetingPhotos = payload.localMeetingPhotos === true;
  state.role = payload.role;
  state.isTeacher = payload.isTeacher;
  state.isPlatformAdmin = payload.isPlatformAdmin;
  state.testAccount = payload.testAccount === true;
  state.membership = payload.membership;
  state.pendingApplication = payload.pendingApplication;
  state.unreadMessages = payload.unreadMessages;
  state.loaded = true;
  state.error = '';
}

async function loadSession(): Promise<void> {
  if (state.loading) return;
  state.loading = true;
  state.error = '';
  try {
    applySession(await partyApi.session());
  } catch (cause) {
    state.error = cause instanceof Error ? cause.message : '党务板块载入失败，请稍后重试。';
  } finally {
    state.loading = false;
  }
}

/** 只刷新未读数与申请状态，不打断正在编辑的页面。 */
async function refreshCounters(): Promise<void> {
  try {
    const payload = await partyApi.session();
    state.user = payload.user;
    state.requiresRealName = payload.requiresRealName === true;
    state.localMeetingPhotos = payload.localMeetingPhotos === true;
    state.isTeacher = payload.isTeacher;
    state.isPlatformAdmin = payload.isPlatformAdmin;
    state.unreadMessages = payload.unreadMessages;
    state.pendingApplication = payload.pendingApplication;
    state.membership = payload.membership;
    state.role = payload.role;
  } catch { /* 角标刷新失败不打扰用户 */ }
}

const isReviewer = computed(() => state.role === 'teacher' || state.role === 'secretary');
const isActiveMember = computed(() => state.role === 'teacher' || state.role === 'secretary' || state.role === 'member');
const roleLabel = computed(() => {
  if (state.role === 'teacher') return state.isPlatformAdmin ? '指导老师 · 平台管理员' : '指导老师';
  if (state.role === 'secretary') return '团支书';
  if (state.role === 'member') return '成员';
  return '未加入班级';
});

/** 我的成员身份所属班级（老师无班级返回 null）。 */
const myClassId = computed(() => state.membership?.classId ?? '');

export function usePartySession() {
  return { state, loadSession, refreshCounters, isReviewer, isActiveMember, roleLabel, myClassId };
}
