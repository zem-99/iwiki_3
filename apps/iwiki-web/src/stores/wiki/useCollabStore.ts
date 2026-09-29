import { defineStore } from 'pinia';
import { api } from '@/services/api';
import type { EditorMode, PageVisibility } from '../wiki';

/**
 * 协同编辑 / 草稿（独立 store，只做 API 调用）。
 * save 类方法返回 page，由门面（wiki.ts）负责 upsertPage，避免反向依赖。
 */
export const useCollabStore = defineStore('collab', () => {
  async function loadWikiEditInfo(pageId: string) {
    const { data } = await api.getWikiPageEditInfo(pageId);
    return data;
  }

  async function getWikiConflictDraft(pageId: string) {
    const { data } = await api.getWikiConflictDraft(pageId);
    return data;
  }

  async function saveDraft(
    pageId: string,
    title: string,
    content: string,
    visibility: PageVisibility,
    allowedUserIds: string[],
    allowedTeams?: { teamId: string; role: 'viewer' | 'editor' }[],
    structured?: { pageType?: import('@/stores/wiki').PageType; pageConfig?: Record<string, unknown>; baseRevNo?: number }
  ) {
    return api.saveDraft(pageId, { title, content, visibility, allowedUserIds, allowedTeams, ...structured });
  }

  async function loadDraft(pageId: string) {
    const { draft } = await api.getDraft(pageId);
    return draft;
  }

  async function deleteDraft(pageId: string) {
    return api.deleteDraft(pageId);
  }

  async function publishPage(
    pageId: string,
    title: string,
    content: string,
    visibility: PageVisibility,
    allowedUserIds: string[],
    baseRevNo: number
  ) {
    const result = await api.saveWikiPage(pageId, {
      baseRevNo,
      draftContent: content,
      title,
      visibility,
      allowedUserIds,
    });
    if (result.conflict) {
      return {
        conflict: true as const,
        mergedDraft: result.data!.mergedDraft,
        conflictList: result.data!.conflictList,
      };
    }
    return { conflict: false as const, newRevNo: result.newRevNo!, page: result.page };
  }

  async function saveWikiPageCollab(
    pageId: string,
    baseRevNo: number,
    draftContent: string,
    meta?: {
      title?: string;
      visibility?: PageVisibility;
      allowAllEdit?: boolean;
      allowedUserIds?: string[];
      allowedTeams?: { teamId: string; role: 'viewer' | 'editor' }[];
      editorUserIds?: string[];
      editorMode?: EditorMode;
      pageType?: import('@/stores/wiki').PageType;
      pageConfig?: Record<string, unknown>;
    }
  ) {
    const result = await api.saveWikiPage(pageId, {
      baseRevNo,
      draftContent,
      title: meta?.title,
      visibility: meta?.visibility,
      allowAllEdit: meta?.allowAllEdit,
      allowedUserIds: meta?.allowedUserIds,
      allowedTeams: meta?.allowedTeams,
      editorUserIds: meta?.editorUserIds,
      editorMode: meta?.editorMode,
      pageType: meta?.pageType,
      pageConfig: meta?.pageConfig,
    });
    if (result.conflict) {
      return {
        conflict: true as const,
        mergedDraft: result.data!.mergedDraft,
        conflictList: result.data!.conflictList,
      };
    }
    return { conflict: false as const, newRevNo: result.newRevNo!, page: result.page };
  }

  async function resolveWikiConflict(
    pageId: string,
    finalContent: string,
    meta?: {
      title?: string;
      visibility?: PageVisibility;
      allowedUserIds?: string[];
      allowedTeams?: { teamId: string; role: 'viewer' | 'editor' }[];
    }
  ) {
    const { page, newRevNo } = await api.resolveWikiConflict(pageId, {
      finalContent,
      title: meta?.title,
      visibility: meta?.visibility,
      allowedUserIds: meta?.allowedUserIds,
      allowedTeams: meta?.allowedTeams,
    });
    return { page, newRevNo };
  }

  return {
    loadWikiEditInfo,
    getWikiConflictDraft,
    saveDraft,
    loadDraft,
    deleteDraft,
    publishPage,
    saveWikiPageCollab,
    resolveWikiConflict,
  };
});
