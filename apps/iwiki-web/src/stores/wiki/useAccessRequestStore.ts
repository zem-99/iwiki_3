import { defineStore } from 'pinia';
import { ref } from 'vue';
import { api } from '@/services/api';
import type { AccessRequest, AccessRequestType } from '../wiki';

/** 访问申请 / 审批（独立 store，不依赖其他 wiki 状态） */
export const useAccessRequestStore = defineStore('accessRequest', () => {
  const myAccessRequests = ref<AccessRequest[]>([]);
  const pendingApprovals = ref<AccessRequest[]>([]);
  const pendingRequestPageIds = ref<Set<string>>(new Set());

  function upsertAccessRequest(request: AccessRequest) {
    const idx = myAccessRequests.value.findIndex((r) => r.id === request.id);
    if (idx >= 0) myAccessRequests.value[idx] = request;
    else myAccessRequests.value.unshift(request);
  }

  async function loadMyAccessRequests() {
    try {
      const { requests } = await api.getMyAccessRequests();
      myAccessRequests.value = requests;
      pendingRequestPageIds.value = new Set(
        requests
          .filter((r) => r.status === 'pending' && r.type !== 'edit')
          .map((r) => r.pageId)
      );
    } catch {
      myAccessRequests.value = [];
    }
  }

  async function loadPendingApprovals() {
    try {
      const { requests } = await api.getPendingApprovals();
      pendingApprovals.value = requests;
    } catch {
      pendingApprovals.value = [];
    }
  }

  async function requestAccess(
    pageId: string,
    options: { type?: AccessRequestType; message?: string; approverIds?: string[] } = {}
  ) {
    const { request } = await api.requestAccess(pageId, options);
    upsertAccessRequest(request);
    if (request.type !== 'edit') pendingRequestPageIds.value.add(pageId);
    return request;
  }

  async function remindAccessRequest(requestId: string, approverIds?: string[]) {
    const { sentTo, request } = await api.remindAccessRequest(requestId, approverIds);
    upsertAccessRequest(request);
    return sentTo;
  }

  async function loadPageApprovers(pageId: string) {
    const { approvers } = await api.getPageApprovers(pageId);
    return approvers;
  }

  async function approveAccessRequest(requestId: string) {
    const { request } = await api.approveAccessRequest(requestId);
    upsertAccessRequest(request);
    pendingApprovals.value = pendingApprovals.value.filter((r) => r.id !== requestId);
    return request;
  }

  async function rejectAccessRequest(requestId: string) {
    const { request } = await api.rejectAccessRequest(requestId);
    upsertAccessRequest(request);
    pendingApprovals.value = pendingApprovals.value.filter((r) => r.id !== requestId);
    return request;
  }

  function getAccessRequestForPage(pageId: string) {
    return myAccessRequests.value.find(
      (r) => r.pageId === pageId && r.status === 'pending' && r.type !== 'edit'
    );
  }

  function getEditRequestForPage(pageId: string) {
    return myAccessRequests.value.find(
      (r) => r.pageId === pageId && r.type === 'edit' && r.status === 'pending'
    );
  }

  function hasPendingRequest(pageId: string) {
    return pendingRequestPageIds.value.has(pageId);
  }

  function setPendingRequestPageIds(ids: string[]) {
    pendingRequestPageIds.value = new Set(ids);
  }

  function reset() {
    myAccessRequests.value = [];
    pendingApprovals.value = [];
    pendingRequestPageIds.value = new Set();
  }

  return {
    myAccessRequests,
    pendingApprovals,
    pendingRequestPageIds,
    upsertAccessRequest,
    loadMyAccessRequests,
    loadPendingApprovals,
    requestAccess,
    remindAccessRequest,
    loadPageApprovers,
    approveAccessRequest,
    rejectAccessRequest,
    getAccessRequestForPage,
    getEditRequestForPage,
    hasPendingRequest,
    setPendingRequestPageIds,
    reset,
  };
});
