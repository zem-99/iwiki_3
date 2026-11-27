import { appFullUrl } from '@/utils/app-path';
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useWikiStore, type AccessRequest } from '@/stores/wiki';
import { useAuthStore } from '@/stores/auth';
import { useStartNewDocument } from '@/composables/wiki/useStartNewDocument';
import { excerptContent } from '@/utils/format';
import { api, type CodeWikiQuotaRequest } from '@/services/api';

export type ProfileTab =
  | 'documents'
  | 'requests'
  | 'approvals'
  | 'codewiki'
  | 'tokens'
  | 'sessions'
  | 'security'
  | 'appearance'
  | 'trash';

const PROFILE_TABS: ProfileTab[] = [
  'documents',
  'requests',
  'approvals',
  'codewiki',
  'tokens',
  'sessions',
  'security',
  'appearance',
  'trash',
];

function isProfileTab(v: unknown): v is ProfileTab {
  return typeof v === 'string' && (PROFILE_TABS as string[]).includes(v);
}

export function useProfilePage() {
  const route = useRoute();
  const router = useRouter();
  const wiki = useWikiStore();
  const auth = useAuthStore();
  const { startNewDocument } = useStartNewDocument();
  const activeTab = ref<ProfileTab>(
    isProfileTab(route.query.tab) ? route.query.tab : 'documents'
  );
  const actionLoading = ref<string | null>(null);
  const remindLoading = ref<string | null>(null);
  const remindDone = ref<string | null>(null);
  const remindError = ref<{ id: string; message: string } | null>(null);

  const myQuotaRequests = ref<CodeWikiQuotaRequest[]>([]);
  const pendingQuotaApprovals = ref<CodeWikiQuotaRequest[]>([]);

  const myDocuments = computed(() => wiki.getMyDocuments());
  const myRequests = computed(() => wiki.myAccessRequests);
  const pendingApprovals = computed(() => wiki.pendingApprovals);

  const pendingRequestCount = computed(
    () =>
      myRequests.value.filter((r) => r.status === 'pending').length +
      myQuotaRequests.value.filter((r) => r.status === 'pending').length
  );
  const pendingApprovalCount = computed(
    () => pendingApprovals.value.length + pendingQuotaApprovals.value.length
  );

  watch(
    () => route.query.tab,
    (tab) => {
      if (isProfileTab(tab)) activeTab.value = tab;
    }
  );

  function openDoc(spaceId: string, pageId: string) {
    router.push({ name: 'page', params: { spaceId, pageId } });
  }

  function logout() {
    auth.logout();
    router.replace({ name: 'login' });
  }

  function statusLabel(status: AccessRequest['status'] | CodeWikiQuotaRequest['status']) {
    return { pending: '待审批', approved: '已通过', rejected: '已拒绝' }[status];
  }

  function statusClass(status: AccessRequest['status'] | CodeWikiQuotaRequest['status']) {
    return `profile-access__status--${status}`;
  }

  function approvalUrl(req: AccessRequest | CodeWikiQuotaRequest) {
    return appFullUrl(req.approvalPath);
  }

  async function copyText(text: string) {
    await navigator.clipboard.writeText(text);
  }

  async function loadQuotaRequests() {
    try {
      const mine = await api.listMyCodeWikiQuotaRequests();
      myQuotaRequests.value = mine.requests;
    } catch {
      myQuotaRequests.value = [];
    }
    if (wiki.isPlatformAdmin) {
      try {
        const pending = await api.listPendingCodeWikiQuotaRequests();
        pendingQuotaApprovals.value = pending.requests;
      } catch {
        pendingQuotaApprovals.value = [];
      }
    } else {
      pendingQuotaApprovals.value = [];
    }
  }

  async function handleApprove(requestId: string) {
    actionLoading.value = requestId;
    try {
      await wiki.approveAccessRequest(requestId);
    } finally {
      actionLoading.value = null;
    }
  }

  async function handleReject(requestId: string) {
    actionLoading.value = requestId;
    try {
      await wiki.rejectAccessRequest(requestId);
    } finally {
      actionLoading.value = null;
    }
  }

  async function handleApproveQuota(requestId: string) {
    actionLoading.value = requestId;
    try {
      await api.approveCodeWikiQuotaRequest(requestId);
      pendingQuotaApprovals.value = pendingQuotaApprovals.value.filter((r) => r.id !== requestId);
      await loadQuotaRequests();
    } finally {
      actionLoading.value = null;
    }
  }

  async function handleRejectQuota(requestId: string) {
    actionLoading.value = requestId;
    try {
      await api.rejectCodeWikiQuotaRequest(requestId);
      pendingQuotaApprovals.value = pendingQuotaApprovals.value.filter((r) => r.id !== requestId);
      await loadQuotaRequests();
    } finally {
      actionLoading.value = null;
    }
  }

  async function handleRemind(requestId: string) {
    if (remindLoading.value) return;
    remindLoading.value = requestId;
    remindError.value = null;
    try {
      await wiki.remindAccessRequest(requestId);
      remindDone.value = requestId;
      setTimeout(() => {
        if (remindDone.value === requestId) remindDone.value = null;
      }, 3000);
    } catch (e) {
      remindError.value = {
        id: requestId,
        message: e instanceof Error ? e.message : '发送失败',
      };
    } finally {
      remindLoading.value = null;
    }
  }

  async function handleRemindQuota(requestId: string) {
    if (remindLoading.value) return;
    remindLoading.value = requestId;
    remindError.value = null;
    try {
      await api.remindCodeWikiQuotaRequest(requestId);
      remindDone.value = requestId;
      setTimeout(() => {
        if (remindDone.value === requestId) remindDone.value = null;
      }, 3000);
      await loadQuotaRequests();
    } catch (e) {
      remindError.value = {
        id: requestId,
        message: e instanceof Error ? e.message : '发送失败',
      };
    } finally {
      remindLoading.value = null;
    }
  }

  function requestTypeLabel(type: string) {
    return type === 'edit' ? '编辑' : '查看';
  }

  function switchTab(tab: ProfileTab) {
    activeTab.value = tab;
    router.replace({ name: 'profile', query: { tab } });
  }

  onMounted(async () => {
    await Promise.allSettled([
      wiki.loadMyDocuments(),
      wiki.loadMyAccessRequests(),
      wiki.loadPendingApprovals(),
      loadQuotaRequests(),
    ]);
  });

  return {
    wiki,
    activeTab,
    actionLoading,
    remindLoading,
    remindDone,
    remindError,
    handleRemind,
    handleRemindQuota,
    requestTypeLabel,
    myDocuments,
    myRequests,
    myQuotaRequests,
    pendingApprovals,
    pendingQuotaApprovals,
    pendingRequestCount,
    pendingApprovalCount,
    loadQuotaRequests,
    excerpt: excerptContent,
    openDoc,
    logout,
    startNewDocument,
    statusLabel,
    statusClass,
    approvalUrl,
    copyText,
    handleApprove,
    handleReject,
    handleApproveQuota,
    handleRejectQuota,
    switchTab,
  };
}
