import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useWikiStore, type PageVisibility, type EditorMode, type CollabMode } from '@/stores/wiki';
import { api } from '@/services/api';
import { MARKDOWN_TEMPLATES } from '@/constants/markdown-templates';
import { formatDraftTime } from '@/utils/format';
import { saveConflictSession } from '@/utils/conflict-session';
import {
  draftHasUserContent,
  loadLocalDraft,
  loadRecoverableNewDraft,
  saveLocalDraft,
  removeLocalDraft,
  formatLocalDraftTime,
} from '@/services/local-draft';
import { useYjsCollab } from './useYjsCollab';
import { onPageMetaChange } from '@/services/websocket-client';

const VISIBILITY_OPTIONS: PageVisibility[] = ['public', 'private', 'restricted'];

export function usePageEditor() {
  const route = useRoute();
  const router = useRouter();
  const wiki = useWikiStore();

  const pageId = computed(() => route.params.pageId as string);
  const spaceId = computed(() => route.params.spaceId as string);
  const page = computed(() => wiki.getPage(pageId.value));
  const space = computed(() => wiki.getSpace(spaceId.value));
  /** 新建未发布草稿（pageId='new'）：页面尚未入库，权限归当前用户 */
  const isDraftNew = computed(() => pageId.value === 'new');
  const parentId = computed(() => {
    const q = route.query.parent;
    return typeof q === 'string' && q ? q : null;
  });
  const canEdit = computed(() => {
    if (isDraftNew.value) return true;
    return page.value ? wiki.canEditPage(page.value) : false;
  });
  const isNew = computed(() => route.query.new === '1');

  const title = ref('');
  const content = ref('');
  const editorMode = ref<EditorMode>('rich');
  const collabMode = ref<CollabMode>('collab');
  const pageType = ref<'doc' | 'md' | 'diagram' | 'table' | 'slides' | 'canvas' | 'resume' | 'universal'>('doc');
  const pageConfig = ref<Record<string, unknown>>({});
  /**
   * 只影响呈现的配置键（文档字体等）不算「结构化内容」。
   * 与服务端的 VIEW_ONLY_CONFIG_KEYS 保持同一套判断：两边不一致的话，
   * 客户端会把选了字体的富文档当结构化文档，草稿基线跟着走结构化分支，发布必冲突。
   */
  const VIEW_ONLY_CONFIG_KEYS = new Set(['font']);
  const hasStructuredConfig = (config: Record<string, unknown> | undefined) =>
    Object.keys(config ?? {}).some((key) => !VIEW_ONLY_CONFIG_KEYS.has(key));
  const isStructured = computed(
    () => !['doc', 'md'].includes(pageType.value) || hasStructuredConfig(pageConfig.value)
  );
  function recoverableDraft(draft: { content?: string; pageType?: string; pageConfig?: Record<string, unknown> }) {
    return Boolean(draft.content?.trim()) || Boolean(draft.pageType && !['doc', 'md'].includes(draft.pageType))
      || hasStructuredConfig(draft.pageConfig);
  }
  /**
   * 文档字体实时同步：见下方 collab 声明之后的字体同步区块（awareness 即时 + meta 兜底）。
   * applyingRemoteFont 标记「由远端应用而来」：只改本地呈现，不回声 PATCH、不回声广播。
   */
  let applyingRemoteFont = false;
  /** 草稿合并：font 键以服务端 pageConfig 为准（草稿只保留内容键），服务端没字体则清掉 */
  function withServerFont(
    draftConfig: Record<string, unknown>,
    serverConfig: Record<string, unknown> | undefined
  ): Record<string, unknown> {
    const next = { ...draftConfig };
    const font = serverConfig?.font;
    if (typeof font === 'string' && font) next.font = font;
    else delete next.font;
    return next;
  }
  const visibility = ref<PageVisibility>('public');
  const allowAllEdit = ref(false);
  const editorMembers = ref<{ id: string; name: string }[]>([]);
  const viewerMembers = ref<{ id: string; name: string }[]>([]);
  /** 文档级用户组授权（组成员动态生效，不是成员快照） */
  const pageTeams = ref<{ teamId: string; name: string; role: 'viewer' | 'editor' }[]>([]);
  const creatorId = computed(() =>
    isDraftNew.value ? wiki.currentUser.id : page.value?.editorId ?? ''
  );
  const draftSavedAt = ref<string | null>(null);
  const published = ref(false);
  const hasDraft = ref(false);
  /** 本地草稿（localStorage 自动保存）：与云草稿分开计数/展示 */
  const hasLocalDraft = ref(false);
  const localDraftSavedAt = ref<string | null>(null);
  const activeTemplateId = ref<string | null>(null);
  const baseRevNo = ref(0);

  let draftTimer: ReturnType<typeof setTimeout> | null = null;
  let editorReady = false;
  /** 发布成功 / 主动丢弃草稿后置 true：阻止卸载前的兜底保存把草稿写回 */
  let suppressDraftSave = false;
  /**
   * 本次编辑会话的草稿 key 快照（loadEditor 开头赋值）。persistDraft 一律用它，
   * 不用实时的 route.params：卸载兜底 / 防抖回调触发时路由可能已经切走
   * （典型：从文档页切到 pageId='new' 的新建编辑页），用实时路由值会把
   * 上一篇文档的全文写进新目标的草稿槽位，「新建」从此被这份假草稿劫持。
   */
  let sessionPageId = '';
  let sessionSpaceId = '';
  let sessionParentId: string | null = null;
  /** 新建草稿会话的初始快照：persistDraft 以「是否偏离快照」判定用户是否真的写过内容 */
  let newDraftSnapshot = { title: '', content: '' };
  /** 正文/元数据加载完成后才为 true —— 编辑区据此延迟挂载，避免先以默认模式渲染再切换造成正文丢失 */
  const ready = ref(false);

  /**
   * 恢复出来的草稿基线可疑（没记基线=未知，或基线落后于服务端最新版本）。
   * 用于：① 编辑页提示用户「草稿基于旧版本，发布前请核对」；
   *      ② 阻断协同握手时把本地草稿自动推给服务端（那是纯客户端的静默覆盖通道）。
   */
  const draftBaseStale = ref(false);

  /** 实时协同编辑（Yjs）：正文与协作文档双向实时同步；不可编辑或普通文档（normal）时不启用 */
  const collab = useYjsCollab({
    pageId,
    content,
    enabled: computed(
      () =>
        canEdit.value &&
        Boolean(pageId.value) &&
        pageId.value !== 'new' &&
        page.value?.collabMode !== 'normal'
    ),
    user: () => ({
      id: wiki.currentUser.id,
      name: wiki.currentUser.name,
      avatarUrl: wiki.currentUser.avatarUrl,
    }),
    /*
     * 打开编辑页的顺序是「先恢复未发布草稿 → 再连 Yjs」。
     * 协同握手时若一律以服务端为准，草稿会在这一瞬间被冲掉，
     * 用户上次没发布就关页面的改动就彻底没了（本地草稿随后还会被自动保存覆盖）。
     */
    preferLocal: () => {
      if (!hasDraft.value && !hasLocalDraft.value) return false;
      /*
       * 草稿基线可疑时不推：让服务端正文为准，用户可在编辑页显式选择「以本地草稿为准」。
       * 自动推送 + 房间落盘 = 一条纯客户端的静默覆盖通道（和房间反向覆盖是同一类事故）。
       */
      if (draftBaseStale.value) return false;
      return true;
    },
  });

  /* ---- 文档字体实时同步：awareness 即时链路 + page_meta_change 兜底链路 ----
   * 谁先到谁生效，值相同自然收敛；applyingRemoteFont=true 期间只改本地呈现，
   * 不回声 PATCH（持久化由变更方负责）、不回声 awareness 广播（防回环）。 */
  /** 上一次广播出去的字体值：相同值不重复广播。
   * 同一页面会有两个 usePageEditor 实例（编辑视图 + 阅读视图各一），
   * 各自的 awareness 都能收到对方的 viewPrefs；若「应用远端 → 写本地 → 触发本地 watch
   * → 再广播」这条链在 applyingRemoteFont 标志的竞态下漏拦，两端就会以 Date.now()
   * 的 ts 无限乒乓（awareness 回声风暴，每秒数百条消息，光标渲染被饿死）。 */
  let lastBroadcastFont: string | null = null;
  /** 上一次从远端应用的字体值：值未变化的远端广播不再写本地（避免无谓触发本地链路） */
  let lastRemoteAppliedFont: string | null = null;
  /** store 里的字体更新（page_meta_change 兜底链路）→ 并进本地 pageConfig */
  watch(
    () => page.value?.pageConfig?.font,
    (font) => {
      if (isDraftNew.value) return;
      const next = typeof font === 'string' ? font : '';
      const local = pageConfig.value.font;
      if ((typeof local === 'string' ? local : '') === next) return;
      applyingRemoteFont = true;
      pageConfig.value = { ...pageConfig.value, font: next };
    }
  );
  /** 本地改字体 → awareness 即时广播对端（<100ms 到达）；与上次广播值相同则跳过 */
  watch(
    () => (typeof pageConfig.value.font === 'string' ? pageConfig.value.font : ''),
    (font) => {
      if (applyingRemoteFont || isDraftNew.value) return;
      if (font === lastBroadcastFont) return;
      lastBroadcastFont = font;
      collab.setViewPrefs({ font: font || '' });
    }
  );
  /** 对端 awareness 广播的字体 → 立即应用到本地编辑器；值未变化时不应用（防乒乓） */
  watch(
    () => collab.remoteViewPrefs.value,
    (prefs) => {
      if (isDraftNew.value || applyingRemoteFont) return;
      if (!prefs || typeof prefs.ts !== 'number') return;
      const next = typeof prefs.font === 'string' ? prefs.font : '';
      if (next === lastRemoteAppliedFont) return;
      const local = typeof pageConfig.value.font === 'string' ? pageConfig.value.font : '';
      if (local === next) {
        lastRemoteAppliedFont = next;
        return;
      }
      applyingRemoteFont = true;
      lastRemoteAppliedFont = next;
      pageConfig.value = { ...pageConfig.value, font: next };
    }
  );
  /** page_meta_change → 防抖拉 meta → 把字体/阅读数/编辑人并进 store（PageView 与 PageEditView 共用这条链路） */
  let pageMetaSyncTimer: ReturnType<typeof setTimeout> | null = null;
  const offPageMetaSync = onPageMetaChange((changedId) => {
    if (changedId !== pageId.value) return;
    if (pageMetaSyncTimer) clearTimeout(pageMetaSyncTimer);
    pageMetaSyncTimer = setTimeout(() => {
      pageMetaSyncTimer = null;
      void (async () => {
        try {
          const { page: meta } = await api.getPageMeta(changedId);
          const current = wiki.getPage(meta.id);
          if (!current) return;
          const nextConfig = { ...(current.pageConfig ?? {}) };
          const font = meta.pageConfig?.font;
          if (typeof font === 'string' && font) nextConfig.font = font;
          else delete nextConfig.font;
          // 只并入 meta 实际携带的字段：spread 会连 undefined 一起覆盖，缺字段直接带过去会抹掉本地值
          const patch: Partial<typeof current> = { pageConfig: nextConfig };
          if (typeof meta.viewCount === 'number') patch.viewCount = meta.viewCount;
          if (Array.isArray(meta.editors)) patch.editors = meta.editors;
          if (Array.isArray(meta.editorUserIds) && meta.editorUserIds.length > 0) {
            patch.editorUserIds = meta.editorUserIds;
          }
          if (meta.editor !== undefined) patch.editor = meta.editor;
          if (meta.editorId !== undefined) patch.editorId = meta.editorId;
          wiki.upsertPage({ ...current, ...patch });
        } catch {
          /* 元信息同步失败不打断编辑，等下一次推送重试 */
        }
      })();
    }, 200);
  });

  function nameForUser(id: string): string {
    if (id === wiki.currentUser.id) return wiki.currentUser.name || id;
    const fromEditors = page.value?.editors?.find((u) => u.id === id)?.name;
    return fromEditors ?? id;
  }

  function toMembers(ids: string[]): { id: string; name: string }[] {
    return [...new Set(ids.filter(Boolean))].map((id) => ({ id, name: nameForUser(id) }));
  }

  function parseAllowedIds() {
    return viewerMembers.value.map((u) => u.id);
  }

  /** 提交给后端的用户组授权（不含展示用的 name 字段） */
  function parseAllowedTeams() {
    return pageTeams.value.map((t) => ({ teamId: t.teamId, role: t.role }));
  }

  /** 用草稿里的组授权覆盖当前状态（草稿优先于服务端最新值） */
  function applyDraftTeams(teams: { teamId: string; role: 'viewer' | 'editor' }[]) {
    pageTeams.value = teams.map((t) => ({
      teamId: t.teamId,
      name: teamNameCache.value.get(t.teamId) ?? t.teamId,
      role: t.role,
    }));
    void refreshTeamNames();
  }

  /** 用户组 id → 名称。管理员能拿到全部；普通用户只能拿到自己所在的组，取不到时回退显示 id */
  const teamNameCache = ref(new Map<string, string>());
  async function refreshTeamNames() {
    const need = pageTeams.value.filter((t) => !teamNameCache.value.has(t.teamId));
    if (!need.length) return;
    try {
      const { teams } = await api.listTeams();
      const next = new Map(teamNameCache.value);
      for (const t of teams) next.set(t.id, t.name);
      teamNameCache.value = next;
      pageTeams.value = pageTeams.value.map((t) => ({
        ...t,
        name: t.name || next.get(t.teamId) || t.teamId,
      }));
    } catch {
      /* 名称拿不到不影响授权本身，保留 id 展示 */
    }
  }

  function editorMemberIds() {
    return editorMembers.value.map((u) => u.id).filter((id) => id !== creatorId.value);
  }

  const savingMembers = ref(false);

  /** 打开权限弹窗前刷新一次成员：避免本地快照过旧，保存时误删刚被加入的协同者 */
  async function refreshMembers() {
    // 新建草稿尚未入库：没有 pageId 可刷新，避免误请求 /pages/new
    if (!pageId.value || isDraftNew.value) return;
    try {
      const p = await wiki.loadPageContent(pageId.value, { force: true });
      if (p) editorMembers.value = toMembers([p.editorId, ...(p.editorUserIds ?? [])]);
    } catch {
      /* 刷新失败沿用当前列表 */
    }
  }

  /** 保存成员管理（覆盖式，允许移除）：创建者与操作者由后端始终保留 */
  async function saveMembers() {
    if (!pageId.value || isDraftNew.value) return;
    savingMembers.value = true;
    try {
      const updated = await wiki.setPageMembers(pageId.value, editorMemberIds());
      if (updated) {
        editorMembers.value = toMembers([updated.editorId, ...(updated.editorUserIds ?? [])]);
      }
    } catch (e) {
      window.alert(e instanceof Error ? e.message : '保存成员失败');
    } finally {
      savingMembers.value = false;
    }
  }

  /**
   * 权限弹窗「完成」：可见性 + 可查看成员 + 可编辑成员 + 用户组授权，一次落库。
   *
   * 原先只调 setPageMembers（后端只写 page_editors），另外三项要等到用户下一次
   * 「保存 / 发布」才生效——用户以为设好了，刷新一看全没了。
   * 走 PUT /pages/:id/permissions 之后，弹窗关掉即生效。
   */
  async function savePermissions() {
    if (!pageId.value) return;
    savingMembers.value = true;
    try {
      const { page: updated } = await api.updatePagePermissions(pageId.value, {
        // 弹窗只提供这三种可见性；PageVisibility 里多出来的取值不会从这里进来
        visibility: visibility.value as 'public' | 'private' | 'restricted',
        allowedUserIds: parseAllowedIds(),
        editorUserIds: editorMemberIds(),
        allowedTeams: parseAllowedTeams(),
        // 「所有人可编辑」随权限弹窗一起落库（仅 public 生效，后端不传即不动）
        allowAllEdit: visibility.value === 'public' ? allowAllEdit.value : undefined,
      });
      wiki.upsertPage(updated);
      visibility.value = updated.visibility;
      allowAllEdit.value = Boolean(updated.allowAllEdit);
      viewerMembers.value = toMembers(updated.allowedUserIds.filter((id) => id !== updated.editorId));
      editorMembers.value = toMembers([updated.editorId, ...(updated.editorUserIds ?? [])]);
      pageTeams.value = (updated.allowedTeams ?? []).map((t) => ({
        teamId: t.teamId,
        name: t.teamId,
        role: t.role,
      }));
    } catch (e) {
      window.alert(e instanceof Error ? e.message : '保存权限失败');
    } finally {
      savingMembers.value = false;
    }
  }

  /**
   * 编辑模式在创建时二选一，此后锁定不可再切换。
   * 富文本（doc）与 Markdown 的渲染并不兼容，二者不能混用；这里只认创建时写入的 editorMode。
   */
  function resolveEditorMode(p: { editorMode?: EditorMode }): EditorMode {
    if (p.editorMode === 'markdown' || p.editorMode === 'rich' || p.editorMode === 'block') return p.editorMode;
    return 'rich';
  }

  async function loadEditor() {
    editorReady = false;
    ready.value = false;
    suppressDraftSave = false;
    // 先停上一篇的协同句柄：watch(pageId) 期间旧 Y.Text 仍在监听 content，
    // 新正文会写进旧文档（跨文档污染）；stop 内部会把最后一拍改动 flush 进旧 Y.Text。
    collab.stop();
    // 会话 key 快照 + 清掉上一篇挂着的防抖保存：导航后这两个回调再触发时
    // 路由已经是新页面的了，用实时路由值会串 key（见 sessionPageId 注释）。
    if (draftTimer) {
      clearTimeout(draftTimer);
      draftTimer = null;
    }
    sessionPageId = pageId.value || '';
    sessionSpaceId = spaceId.value || '';
    sessionParentId = parentId.value;
    if (!pageId.value) return;

    // 新建未发布草稿：页面尚未入库，全部状态来自本地草稿 / 路由参数，不请求服务端
    if (isDraftNew.value) {
      const local = loadRecoverableNewDraft(wiki.currentUser.id);
      const queryMode: EditorMode =
        route.query.mode === 'markdown' ? 'markdown' : route.query.mode === 'block' ? 'block' : 'rich';
      const sp = wiki.getSpace(spaceId.value);
      const queryType = ['doc', 'md', 'diagram', 'table', 'slides', 'canvas', 'resume', 'universal'].includes(String(route.query.type))
        ? (String(route.query.type) as 'doc' | 'md' | 'diagram' | 'table' | 'slides' | 'canvas' | 'resume' | 'universal')
        : queryMode === 'markdown' ? 'md' : 'doc';
      const defaultVis: PageVisibility = sp?.isPersonal ? 'private' : 'public';
      // 创建菜单带过来的权限（?perm=&allowAllEdit=&editors=）
      const queryVis: PageVisibility | null =
        route.query.perm === 'private' || route.query.perm === 'restricted'
          ? route.query.perm
          : null;
      const queryAllowAllEdit = route.query.allowAllEdit === '1';
      const queryEditors = String(route.query.editors ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      // 只恢复「用户真的写过内容」的草稿（模板默认标题/正文不算，见 draftHasUserContent）；
      // 且草稿类型必须与菜单里明确选择的类型一致——类型冲突时用户的选择优先，
      // 否则选了富文档却被恢复逻辑拽进遗留的 PPT/表格模板（「新建」跳错页面的根源）。
      const restoreDraft =
        local &&
        draftHasUserContent(local) &&
        ((local.pageType as typeof pageType.value) || queryType) === queryType;
      if (restoreDraft && local) {
        title.value = local.title || '未命名文档';
        content.value = local.content;
        visibility.value = (local.visibility as PageVisibility) || defaultVis;
        editorMode.value = (local.editorMode as EditorMode) || queryMode;
        // page-edit 的 'new' 草稿永远是普通文档：协同需要真实页面 id，new 无法连接
        collabMode.value = 'normal';
        pageType.value = (local.pageType as typeof pageType.value) || queryType;
        pageConfig.value = local.pageConfig ?? {};
        viewerMembers.value = toMembers(local.allowedUserIds ?? []);
        pageTeams.value = (local.allowedTeams ?? []).map((t) => ({
          teamId: t.teamId,
          name: t.teamId,
          role: t.role,
        }));
        void refreshTeamNames();
        hasLocalDraft.value = true;
        localDraftSavedAt.value = local.savedAt;
      } else {
        title.value = '未命名文档';
        content.value = '';
        visibility.value = queryVis ?? defaultVis;
        allowAllEdit.value = !queryVis && queryAllowAllEdit;
        editorMode.value = queryMode;
        // 同上：'new' 草稿不连协同
        collabMode.value = 'normal';
        pageType.value = queryType;
        pageConfig.value = {};
        viewerMembers.value = [];
        pageTeams.value = [];
        hasLocalDraft.value = false;
        localDraftSavedAt.value = null;
      }
      // 记录本次新建会话的初始快照：persistDraft 以「是否偏离快照」判断 touched，
      // 模板默认内容（PPT 占位标题等）不再落库，避免「新建」入口被空模板草稿永久劫持
      newDraftSnapshot = { title: title.value, content: content.value };
      // 兜底：任何路径下新建草稿都不应出现空标题
      if (!title.value.trim()) title.value = '未命名文档';
      editorMembers.value = toMembers([wiki.currentUser.id, ...queryEditors]);
      baseRevNo.value = 0;
      published.value = false;
      hasDraft.value = false;
      activeTemplateId.value = null;
      editorReady = true;
      ready.value = true;
      return;
    }

    if (!wiki.getPage(pageId.value)) {
      await wiki.ensurePage(pageId.value);
    }
    const p = wiki.getPage(pageId.value);
    if (!p) return;

    // 只读访问（在阅读页内嵌编辑态时，非编辑者也会走到这里）：不请求编辑信息/不连协同，
    // 仅用页面快照填一遍状态，供「无权限时不挂载编辑器」的判断使用。
    if (!canEdit.value) {
      editorMode.value = resolveEditorMode({ editorMode: p.editorMode });
      pageType.value = p.pageType ?? (editorMode.value === 'markdown' ? 'md' : 'doc');
      pageConfig.value = JSON.parse(JSON.stringify(p.pageConfig ?? {}));
      title.value = p.title;
      content.value = p.content;
      visibility.value = p.visibility;
      allowAllEdit.value = Boolean(p.allowAllEdit);
      collabMode.value = p.collabMode ?? 'collab';
      baseRevNo.value = 0;
      viewerMembers.value = toMembers(p.allowedUserIds.filter((id) => id !== p.editorId));
      editorMembers.value = toMembers([p.editorId, ...(p.editorUserIds ?? [])]);
      pageTeams.value = (p.allowedTeams ?? []).map((t) => ({
        teamId: t.teamId,
        name: t.teamId,
        role: t.role,
      }));
      void refreshTeamNames();
      hasDraft.value = false;
      hasLocalDraft.value = false;
      editorReady = true;
      ready.value = true;
      return;
    }

    editorMode.value = resolveEditorMode({ editorMode: p.editorMode });
    pageType.value = p.pageType ?? (editorMode.value === 'markdown' ? 'md' : 'doc');
    pageConfig.value = JSON.parse(JSON.stringify(p.pageConfig ?? {}));
    try {
      const info = await wiki.loadWikiEditInfo(pageId.value);
      baseRevNo.value = info.baseRevNo;
      title.value = info.title || p.title;
      content.value = info.content;
      pageType.value = info.pageType;
      pageConfig.value = JSON.parse(JSON.stringify(info.pageConfig));
      visibility.value = p.visibility;
      allowAllEdit.value = Boolean(p.allowAllEdit);
    } catch {
      title.value = p.title;
      content.value = p.content;
      visibility.value = p.visibility;
      allowAllEdit.value = Boolean(p.allowAllEdit);
      baseRevNo.value = 0;
    }
    editorMode.value = resolveEditorMode({ editorMode: p.editorMode });
    collabMode.value = p.collabMode ?? 'collab';

    viewerMembers.value = toMembers(p.allowedUserIds.filter((id) => id !== p.editorId));
    editorMembers.value = toMembers([p.editorId, ...(p.editorUserIds ?? [])]);
    pageTeams.value = (p.allowedTeams ?? []).map((t) => ({
      teamId: t.teamId,
      name: t.teamId,
      role: t.role,
    }));
    void refreshTeamNames();

    // 1) 云草稿（服务端「暂存」）：显式暂存过才存在
    // 草稿接口失败（如 token 失效 / 权限不足）不能中断正文加载，否则编辑页会一直卡在「正在载入正文」
    let draft: Awaited<ReturnType<typeof wiki.loadDraft>> = null;
    try {
      draft = await wiki.loadDraft(pageId.value);
    } catch {
      draft = null;
    }
    // 结构化草稿允许空 Markdown；普通空白历史草稿仍忽略。
    if (draft && recoverableDraft(draft)) {
      title.value = draft.title;
      content.value = draft.content;
      // pageType / pageConfig.font 以服务端为准：字体走 meta 即时保存，草稿只是内容快照，
      // 不允许把旧字体/旧类型带回编辑器（否则阅读端字体被草稿悄悄覆盖）。
      pageType.value = p.pageType ?? draft.pageType ?? pageType.value;
      pageConfig.value = withServerFont(draft.pageConfig ?? pageConfig.value, p.pageConfig);
      /*
       * 草稿没记基线时**不要**回填成「服务端最新」：那样基线与草稿内容错配，
       * 服务端会以为无需合并，把旧草稿直接覆盖成最新版本（静默覆盖别人的改动）。
       * 置 0 = 「基线未知」哨兵，服务端会走「逐处确认」的冲突流程（不再 409 卡死）。
       */
      draftBaseStale.value = !draft.baseRevNo || draft.baseRevNo < baseRevNo.value;
      baseRevNo.value = draft.baseRevNo ?? 0;
      visibility.value = draft.visibility;
      viewerMembers.value = toMembers(draft.allowedUserIds.filter((id) => id !== p.editorId));
      if (draft.allowedTeams?.length) applyDraftTeams(draft.allowedTeams);
      hasDraft.value = true;
      draftSavedAt.value = draft.updatedAt;
    } else {
      hasDraft.value = false;
      draftSavedAt.value = null;
    }

    // 2) 本地草稿（浏览器自动保存）：比云草稿更新时才覆盖（它是最近一次的输入状态）
    const local = loadLocalDraft(pageId.value, wiki.currentUser.id);
    if (local && recoverableDraft(local)) {
      const localNewer = !hasDraft.value || (local.savedAt ?? '') > (draft?.updatedAt ?? '');
      if (localNewer) {
        title.value = local.title;
        content.value = local.content;
        pageType.value = p.pageType ?? (local.pageType as typeof pageType.value) ?? pageType.value;
        pageConfig.value = withServerFont(local.pageConfig ?? pageConfig.value, p.pageConfig);
        // 同上：本地草稿没记基线 → 哨兵 0（基线未知），并标记可疑
        draftBaseStale.value = !local.baseRevNo || local.baseRevNo < baseRevNo.value;
        baseRevNo.value = local.baseRevNo ?? 0;
        visibility.value = (local.visibility as PageVisibility) || visibility.value;
        viewerMembers.value = toMembers(local.allowedUserIds.filter((id) => id !== p.editorId));
        if (local.allowedTeams?.length) applyDraftTeams(local.allowedTeams);
        hasLocalDraft.value = true;
        localDraftSavedAt.value = local.savedAt;
      }
    } else {
      hasLocalDraft.value = false;
      localDraftSavedAt.value = null;
    }

    try {
      const pending = await wiki.getWikiConflictDraft(pageId.value);
      if (pending) {
        saveConflictSession({
          pageId: pageId.value,
          spaceId: spaceId.value,
          baseRevNo: pending.baseRevNo,
          mergedDraft: pending.mergedDraft,
          title: title.value,
          visibility: visibility.value,
          allowedUserIds: parseAllowedIds(),
          allowedTeams: parseAllowedTeams(),
        });
        await router.push({
          name: 'page-conflict',
          params: { spaceId: spaceId.value, pageId: pageId.value },
        });
        return;
      }
    } catch {
      // 冲突草稿加载失败不阻塞编辑器
    }

    published.value = false;
    activeTemplateId.value = null;
    editorReady = true;
    ready.value = true;
    // 正文就绪后启动实时协同（不可编辑或非编辑页会被 enabled 拦截）
    collab.start();
  }

  function applyTemplate(templateId: string) {
    const tpl = MARKDOWN_TEMPLATES.find((t) => t.id === templateId);
    if (!tpl) return;
    if (content.value.trim() && !window.confirm('将替换当前正文，是否继续？')) return;
    content.value = tpl.content;
    activeTemplateId.value = tpl.id;
  }

  async function collabSave(): Promise<'ok' | 'conflict'> {
    // 双重保险：正文为空且页面本来有正文时拒绝提交，避免误清空
    if (!isStructured.value && !content.value.trim() && (page.value?.content ?? '').trim()) return 'ok';
    const result = await wiki.saveWikiPageCollab(
      pageId.value,
      baseRevNo.value,
      content.value,
      {
        title: title.value,
        visibility: visibility.value,
        allowAllEdit: allowAllEdit.value,
        allowedUserIds: parseAllowedIds(),
        allowedTeams: parseAllowedTeams(),
        editorUserIds: editorMemberIds(),
        editorMode: editorMode.value,
        pageType: pageType.value,
        pageConfig: pageConfig.value,
      }
    );

    if (result.conflict) {
      saveConflictSession({
        pageId: pageId.value,
        spaceId: spaceId.value,
        baseRevNo: baseRevNo.value,
        mergedDraft: result.mergedDraft,
        title: title.value,
        visibility: visibility.value,
        allowedUserIds: parseAllowedIds(),
        allowedTeams: parseAllowedTeams(),
      });
      await router.push({
        name: 'page-conflict',
        params: { spaceId: spaceId.value, pageId: pageId.value },
      });
      return 'conflict';
    }

    baseRevNo.value = result.newRevNo;
    draftBaseStale.value = false;
    hasDraft.value = false;
    draftSavedAt.value = new Date().toISOString();
    // 正式保存成功：本地/云草稿使命完成，清掉避免下次打开误恢复旧内容
    suppressDraftSave = true;
    removeLocalDraft(pageId.value, wiki.currentUser.id);
    hasLocalDraft.value = false;
    localDraftSavedAt.value = null;
    // 清除待触发的自动暂存：防止发布后防抖仍在跳转前把本地草稿写回
    if (draftTimer) {
      clearTimeout(draftTimer);
      draftTimer = null;
    }
    // 云草稿清理兜底：后端发布时已 DELETE，此处覆盖「暂存 PUT 在途」与删除并发的窗口（幂等）
    void wiki.deleteDraft(pageId.value).catch(() => {});
    return 'ok';
  }

  /** 自动保存：只写本地（localStorage），零请求。点「暂存」才进服务端云草稿 */
  async function persistDraft(opts?: { force?: boolean }) {
    if (suppressDraftSave || !sessionPageId) {
      return { updatedAt: localDraftSavedAt.value ?? new Date().toISOString() };
    }
    let touched: boolean | undefined;
    if (isDraftNew.value) {
      // 新建草稿只有偏离初始快照才算用户写过：模板默认内容（PPT 占位标题等）
      // 不落库，否则「新建」入口会被一份空模板草稿永久劫持。显式「暂存」仍允许。
      touched =
        title.value !== newDraftSnapshot.title || content.value !== newDraftSnapshot.content;
      if (!touched && !opts?.force) {
        return { updatedAt: localDraftSavedAt.value ?? new Date().toISOString() };
      }
    }
    // 结构化页面的恢复价值在 pageConfig，不能只按 Markdown 是否为空判断。
    if (!isDraftNew.value && !content.value.trim() && !isStructured.value) {
      return { updatedAt: localDraftSavedAt.value ?? new Date().toISOString() };
    }
    const entry = saveLocalDraft(sessionPageId, wiki.currentUser.id, {
      title: title.value,
      content: content.value,
      visibility: visibility.value,
      allowedUserIds: parseAllowedIds(),
      allowedTeams: parseAllowedTeams(),
      editorMode: editorMode.value,
      collabMode: collabMode.value,
      pageType: pageType.value,
      pageConfig: pageConfig.value,
      baseRevNo: baseRevNo.value,
      spaceId: sessionSpaceId,
      parentId: sessionParentId,
      touched,
    });
    localDraftSavedAt.value = entry.savedAt;
    hasLocalDraft.value = true;
    return { updatedAt: entry.savedAt };
  }

  /** 暂存：仅保存本地草稿，不提交正文/不改版本号（发布才提交正文） */
  async function saveDraftNow() {
    try {
      await persistDraft({ force: true });
    } catch {
      /* ignore */
    }
  }

  function scheduleDraftSave() {
    if (!editorReady || suppressDraftSave) return;
    if (draftTimer) clearTimeout(draftTimer);
    draftTimer = setTimeout(async () => {
      try {
        await persistDraft();
      } catch {
        /* ignore autosave errors */
      }
    }, 800);
  }

  /* ---- 协同（collab）文档的标题/配置自动保存（防抖 1s）。
   *  仅共享在线文档走自动保存；普通（normal）文档回退为独立编辑页「发布/暂存」手动保存。 ---- */
  let metaTimer: ReturnType<typeof setTimeout> | null = null;
  let metaDirty = false;
  let metaPageConfigChanged = false;
  function scheduleMetaSave(opts?: { fromPageConfig?: boolean }) {
    if (!editorReady || suppressDraftSave || isDraftNew.value || !pageId.value) return;
    // 只有协同文档自动保存元数据；普通文档由发布动作统一提交
    if (collabMode.value !== 'collab') return;
    // 加载态赋值不触发保存：与 store 里已存的标题一致说明是初始化而非用户改动。
    // 仅标题驱动的调用才检查标题守卫；pageConfig 驱动的调用直接放行。
    if (!opts?.fromPageConfig && (title.value === (page.value?.title ?? '') || title.value === '无标题文档')) {
      return;
    }
    metaDirty = true;
    if (opts?.fromPageConfig) metaPageConfigChanged = true;
    if (metaTimer) clearTimeout(metaTimer);
    metaTimer = setTimeout(async () => {
      metaTimer = null;
      if (!metaDirty) return;
      metaDirty = false;
      const savePageConfig = metaPageConfigChanged;
      metaPageConfigChanged = false;
      try {
        const updated = await wiki.updatePageMeta(pageId.value, {
          title: title.value.trim() || '无标题文档',
          ...(savePageConfig ? { pageConfig: pageConfig.value } : {}),
        });
        if (updated) {
          title.value = updated.title;
          visibility.value = updated.visibility;
          allowAllEdit.value = Boolean(updated.allowAllEdit);
          if (savePageConfig && updated.pageConfig) {
            pageConfig.value = JSON.parse(JSON.stringify(updated.pageConfig));
          }
        }
      } catch {
        /* 自动保存失败静默，下次改动再触发 */
      }
    }, 1000);
  }
  function flushMetaSave() {
    if (metaTimer) {
      clearTimeout(metaTimer);
      metaTimer = null;
      if (metaDirty) {
        metaDirty = false;
        const savePageConfig = metaPageConfigChanged;
        metaPageConfigChanged = false;
        void wiki
          .updatePageMeta(pageId.value, {
            title: title.value.trim() || '无标题文档',
            ...(savePageConfig ? { pageConfig: pageConfig.value } : {}),
          })
          .catch(() => {});
      }
    }
  }

  /** 新建草稿发布：先落库创建页面，再正式保存正文，最后跳到阅读页 */
  async function publishNewDraft() {
    const sp = wiki.getSpace(spaceId.value);
    const vis = visibility.value || (sp?.isPersonal ? 'private' : 'public');
    const finalTitle = title.value.trim() || '未命名文档';

    const newPageId = await wiki.createPage(
      spaceId.value,
      finalTitle,
      parentId.value,
      vis,
      parseAllowedIds(),
      '',
      editorMemberIds(),
      editorMode.value,
      collabMode.value,
      pageType.value,
      pageConfig.value,
      allowAllEdit.value
    );

    try {
      // 取初始版本号（建立初始修订），避免普通文档首次发布触发无谓的三路合并
      const info = await wiki.loadWikiEditInfo(newPageId);
      const result = await wiki.saveWikiPageCollab(newPageId, info.baseRevNo, content.value, {
        title: finalTitle,
        visibility: vis,
        allowAllEdit: allowAllEdit.value,
        allowedUserIds: parseAllowedIds(),
        allowedTeams: parseAllowedTeams(),
        editorUserIds: editorMemberIds(),
        editorMode: editorMode.value,
        pageType: pageType.value,
        pageConfig: pageConfig.value,
      });
      if (result.conflict) {
        saveConflictSession({
          pageId: newPageId,
          spaceId: spaceId.value,
          baseRevNo: info.baseRevNo,
          mergedDraft: result.mergedDraft,
          title: finalTitle,
          visibility: vis,
          allowedUserIds: parseAllowedIds(),
          allowedTeams: parseAllowedTeams(),
        });
        suppressDraftSave = true;
        removeLocalDraft('new', wiki.currentUser.id);
        await router.replace({
          name: 'page-conflict',
          params: { spaceId: spaceId.value, pageId: newPageId },
        });
        return;
      }
    } catch (e) {
      // 发布失败：删除刚创建的页面并保留本地草稿，用户可重试
      try {
        await wiki.deletePage(newPageId);
      } catch {
        /* ignore */
      }
      throw e;
    }

    if (draftTimer) {
      clearTimeout(draftTimer);
      draftTimer = null;
    }
    suppressDraftSave = true;
    removeLocalDraft('new', wiki.currentUser.id);
    hasLocalDraft.value = false;
    localDraftSavedAt.value = null;
    published.value = true;
    await router.replace({
      name: 'page',
      params: { spaceId: spaceId.value, pageId: newPageId },
    });
  }

  /** 丢弃新建草稿：清掉本地草稿并返回空间首页（此后才能再创建新文档） */
  async function discardNewDraft() {
    suppressDraftSave = true;
    if (draftTimer) {
      clearTimeout(draftTimer);
      draftTimer = null;
    }
    removeLocalDraft('new', wiki.currentUser.id);
    hasLocalDraft.value = false;
    localDraftSavedAt.value = null;
    await router.push({ name: 'space', params: { spaceId: spaceId.value } });
  }

  /**
   * 结构化内容的冲突兜底。
   *
   * 表格 / PPT / 富文档的正文是结构化配置，服务端没法做三方合并：基线版本一变就直接 409。
   * 而本地草稿里存的是**当初那份基线**，所以「刷新后再发布」照样冲突——用户会卡在这一步
   * （提示里让他刷新，其实刷新解决不了）。这里给一条走得通的路：
   * 明确告知会覆盖对方这次的改动，确认后把基线更新到服务端最新版本再发一次。
   */
  async function rebaseStructuredConflict(): Promise<boolean> {
    const confirmed = window.confirm(
      '这篇文档的结构化内容已被别处更新，无法自动合并。\n\n' +
        '确定：以你当前编辑的内容为准发布（会覆盖对方这次的改动）\n' +
        '取消：先不发布，你的草稿已经保留'
    );
    if (!confirmed) return false;
    try {
      const info = await wiki.loadWikiEditInfo(pageId.value);
      baseRevNo.value = info.baseRevNo;
      const status = await collabSave();
      return status !== 'conflict';
    } catch {
      return false;
    }
  }

  /** 发布：保存正式版并跳转到阅读页（发布并查看） */
  async function publish() {
    // 正文尚未加载完成时不允许发布，否则会把空正文写入正式版
    if (!ready.value) return;
    if (!isStructured.value && !content.value.trim() && (page.value?.content ?? '').trim()) return;

    if (isDraftNew.value) {
      await publishNewDraft();
      return;
    }

    await persistDraft();
    try {
      const status = await collabSave();
      if (status === 'conflict') return;
    } catch (e) {
      const message = e instanceof Error ? e.message : '发布失败，本地草稿已保留';
      const recovered = message.includes('结构化配置无法自动合并')
        ? await rebaseStructuredConflict()
        : false;
      if (!recovered) {
        window.alert(message);
        return;
      }
    }

    published.value = true;
    // 发布成功：本地草稿清掉，阅读页不再提示恢复
    removeLocalDraft(pageId.value, wiki.currentUser.id);
    hasLocalDraft.value = false;
    localDraftSavedAt.value = null;
    if (!route.name?.toString().includes('conflict')) {
      await router.push({ name: 'page', params: { spaceId: spaceId.value, pageId: pageId.value } });
    }
  }

  function goBack() {
    router.back();
  }

  function goToReader() {
    router.push({ name: 'page', params: { spaceId: spaceId.value, pageId: pageId.value } });
  }

  // 权限变更（如审批通过）后 page.editorUserIds 变化时，同步「可编辑成员」列表，无需刷新页面
  watch(
    () => page.value?.editorUserIds,
    (ids) => {
      const p = page.value;
      if (!p || !ids) return;
      editorMembers.value = toMembers([p.editorId, ...ids]);
    }
  );

  watch(pageId, loadEditor, { immediate: true });
watch(
  [title, content, pageType, pageConfig, visibility, viewerMembers, editorMembers, pageTeams],
  scheduleDraftSave,
  {
    deep: true,
  }
);
  /** 协同文档：标题改动自动保存到服务端（普通文档由「发布」提交） */
  watch(title, () => scheduleMetaSave());
// 协同文档：pageConfig（块编辑器 JSON 等）经 PATCH /meta 自动保存
watch(
  pageConfig,
  (next, prev) => {
    if (JSON.stringify(next) === JSON.stringify(prev)) return;
    if (collabMode.value !== 'collab') return;
    // 远端广播应用的字体：不回声 PATCH（持久化由变更方负责），消费标记
    if (applyingRemoteFont) {
      applyingRemoteFont = false;
      return;
    }
    scheduleMetaSave({ fromPageConfig: true });
  },
  { deep: true }
);

  onBeforeUnmount(() => {
    if (draftTimer) {
      clearTimeout(draftTimer);
      draftTimer = null;
    }
    // 卸载前兜底落一次本地草稿，避免防抖未触发导致内容丢失。
    // 新建草稿即使只改了标题也要落，否则离开后标题就丢了。
    const titleTouched =
      isDraftNew.value &&
      title.value.trim() !== '' &&
      title.value.trim() !== '未命名文档' &&
      title.value.trim() !== '无标题文档';
    if (editorReady && !suppressDraftSave && (content.value.trim() || isStructured.value || titleTouched)) {
      void persistDraft();
    }
    // 协同文档元数据自动保存兜底：标题未及触发也写入
    flushMetaSave();
    // 字体等元信息订阅与防抖定时器
    if (pageMetaSyncTimer) {
      clearTimeout(pageMetaSyncTimer);
      pageMetaSyncTimer = null;
    }
    offPageMetaSync();
  });

  /** 结构化同步（块编辑器 y-prosemirror）：协同已连接且完成首次同步后才激活，激活前走 Markdown 往返的旧路径 */
  const collabDocFragment = computed(() =>
    collab.connected.value && collab.synced.value ? collab.docFragment.value : null
  );
  /** fragment 为空时，只有「播种客户端」（clientID 最小者）负责写入初始内容 */
  const collabDocSeedAllowed = computed(
    () => collab.connected.value && collab.synced.value && collab.docSeeder.value
  );
  /** 共享 Y.Doc（结构化协同用：PPT 等自己在上面挂 Y.Array/Y.Map）；未同步完成时为 null */
  const collabYDoc = computed(() =>
    collab.connected.value && collab.synced.value ? collab.getYDoc() : null
  );

  return {
    wiki,
    page,
    space,
    spaceId,
    pageId,
    canEdit,
    isNew,
    isDraftNew,
    parentId,
    ready,
    title,
    content,
    editorMode,
    collabMode,
    pageType,
    pageConfig,
    visibility,
    allowAllEdit,
    editorMembers,
    viewerMembers,
    pageTeams,
    savingMembers,
    saveMembers,
    savePermissions,
    refreshMembers,
    creatorId,
    draftSavedAt,
    published,
    hasDraft,
    hasLocalDraft,
    localDraftSavedAt,
    formatLocalDraftTime,
    baseRevNo,
    draftBaseStale,
    activeTemplateId,
    markdownTemplates: MARKDOWN_TEMPLATES,
    visibilityOptions: VISIBILITY_OPTIONS,
    formatDraftTime,
    applyTemplate,
    saveDraftNow,
    publish,
    discardNewDraft,
    goBack,
    goToReader,
    collabConnected: collab.connected,
    collabSynced: collab.synced,
    collabPeers: collab.peers,
    collabTick: collab.awarenessTick,
    collabDocFragment,
    collabDocSeedAllowed,
    collabYDoc,
    setLocalCursor: collab.setLocalCursor,
    clearLocalCursor: collab.clearLocalCursor,
    setEditorActive: collab.setEditorActive,
  };
}
