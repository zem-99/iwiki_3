<script setup lang="ts">
import { computed, nextTick, onErrorCaptured, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useWikiStore } from '@/stores/wiki';
import { useWikiUiStore, type AiContext } from '@/stores/wiki-ui';
import {
  useAiHomeChatStore,
  CANCEL_PENDING_NOTE,
  type AiChatSession,
  type AiMountConfig,
  type AiMountMode,
} from '@/stores/ai-home-chat';
import { askRagStream, type AskRagOptions, type RagMessage } from '@/services/ai-rag';
import { api } from '@/services/api';
import { getToken } from '@/services/auth-token';
import { useUserAvatar } from '@/composables/useUserAvatar';
import ToolCallCard from './ai/ToolCallCard.vue';
import AiUsageBar from './ai/AiUsageBar.vue';
import {
  runAgentStream,
  createAgentRun,
  cancelAgentRunIdempotent,
  activeAgentReaders,
  type AgentRunOptions,
  retryAgentTool,
  type AgentStep,
} from '@/services/ai-agent-client';

import { canOfferWebFollowup, agentProgressLabel } from '@/services/agent-message';
import {
  agentDefinition,
  agentForRoute,
  DEFAULT_AGENTS,
  type AgentDefinition,
  type AgentId,
} from '@/services/agent-definitions';

const aiModels = ref<{ id: string; label: string; available: boolean }[]>([]);
/** 后端 Agent 工具模式总开关（GET /models 返回） */
const agentEnabled = ref(false);
/** Agent 检索范围是否包含全网（search_web） */
const webIncluded = ref(true);
const stepRetryRunning = ref(false);

const HERO_PROMPTS = [
  'OAuth 登录流程是怎么配置的？',
  '部署指南里有哪些环境变量？',
  'Markdown 支持哪些扩展语法？',
  '如何申请无权限文档的访问？',
] as const;

const props = withDefaults(
  defineProps<{
    /** inline＝页面内嵌；float＝右下角浮窗；page＝整页模式（会话列表在页面上，面板只负责对话区） */
    placement?: 'inline' | 'float' | 'page';
    hideTrigger?: boolean;
    size?: 'default' | 'hero';
    context?: AiContext;
    pageId?: string;
    spaceId?: string;
    searchQuery?: string;
  }>(),
  // 注意：context 不能给默认值 —— 给了默认值会让 `props.context ?? ui.aiContext`
  // 永远解析成 global，浮窗在文档页/编辑页就丢掉路由上下文（挂载范围、写作助手全失效）
  { placement: 'inline', size: 'default' }
);

const isFloat = computed(() => props.placement === 'float');
const isPage = computed(() => props.placement === 'page');
/** 整页模式的顶栏标题＝当前会话名（浮窗/内嵌仍显示产品名） */
const pageTitle = computed(() => (chat.activeSession?.title ?? '').trim() || '新对话');
const isHero = computed(() => props.size === 'hero' && !isFloat.value);

const route = useRoute();
const router = useRouter();
const wiki = useWikiStore();
const ui = useWikiUiStore();
const chat = useAiHomeChatStore();

const input = ref('');
const localStreaming = ref(false);
const streaming = computed({
  get: () => localStreaming.value || chat.messages.some((message) => message.streaming && message.agentRun?.status === 'running'),
  set: (value: boolean) => { localStreaming.value = value; },
});
const modelOpen = ref(false);
const sessionsOpen = ref(false);
const mountOpen = ref(false);
const pickerOpen = ref(false);
const pickerQuery = ref('');
const writingOpen = ref(false);
const writingLang = ref('英语');
const writingRunning = ref(false);
const inputRef = ref<HTMLTextAreaElement | null>(null);
const historyRef = ref<HTMLElement | null>(null);
const panelRef = ref<HTMLElement | null>(null);
const stickToBottom = ref(true);
let scrollRaf = 0;
const streamingDisplay = ref('');
let streamRenderTimer: number | null = null;
let pendingStreamContent = '';
const abortRef = ref<AbortController | null>(null);
const aiAvailable = ref<boolean | null>(null);
const thinkingExpanded = ref<Record<string, boolean>>({});
const agentStepsCollapsed = ref<Record<string, boolean>>({});

const messages = computed(() => {
  void chat.messagesRevision;
  return chat.messages;
});

function hasDelegateSteps(message: RagMessage): boolean {
  return Boolean(message.agentSteps?.some((step) => step.name === 'delegate_agent'));
}

function delegateStepStats(message: RagMessage) {
  const steps = (message.agentSteps ?? []).filter((step) => step.name === 'delegate_agent');
  return { total: steps.length, returned: steps.filter((step) => step.status === 'ok').length };
}

function isAgentStepsCollapsed(message: RagMessage): boolean {
  return agentStepsCollapsed.value[message.id] === true;
}

function toggleAgentSteps(message: RagMessage) {
  agentStepsCollapsed.value[message.id] = !isAgentStepsCollapsed(message);
}

const effectiveContext = computed(() => props.context ?? ui.aiContext);
const effectivePageId = computed(() => props.pageId ?? ui.currentPageId);
const effectiveSpaceId = computed(() => props.spaceId ?? ui.currentSpaceId);

const aiAgents = ref<AgentDefinition[]>(DEFAULT_AGENTS);
const selectedAgent = ref<AgentId>('super');
const agentOpen = ref(false);
const agentManuallySelected = ref(false);
const routeAgent = computed(() => agentForRoute(
  route.path,
  route.hash,
  effectiveSpaceId.value ? wiki.getSpace(effectiveSpaceId.value)?.name ?? '' : '',
));
const currentAgent = computed(() => agentDefinition(selectedAgent.value, aiAgents.value));
const isSuperAgent = computed(() => selectedAgent.value === 'super');
watch(routeAgent, (id) => {
  if (!agentManuallySelected.value) selectedAgent.value = id;
}, { immediate: true });
watch(() => route.fullPath, () => {
  agentManuallySelected.value = false;
  selectedAgent.value = routeAgent.value;
});
function selectAgent(id: AgentId) {
  selectedAgent.value = id;
  agentManuallySelected.value = true;
  agentOpen.value = false;
  mountOpen.value = false;
  writingOpen.value = false;
  if (id !== 'super') pickerOpen.value = false;
}

function defaultMount(): AiMountConfig {
  if (effectiveContext.value === 'document' && effectivePageId.value) {
    return {
      mode: 'document',
      pageId: effectivePageId.value,
      spaceId: effectiveSpaceId.value,
    };
  }
  if (effectiveContext.value === 'space' && effectiveSpaceId.value) {
    return { mode: 'space', spaceId: effectiveSpaceId.value };
  }
  return { mode: 'global' };
}

const currentMount = computed(
  (): AiMountConfig => chat.activeSession?.mount ?? defaultMount()
);

function ensureSessionReady() {
  chat.ensureActive();
  const session = chat.activeSession;
  if (!session) return;
  // 空会话跟随当前页面上下文默认挂载；用户自己设过挂载范围就不再动它
  if (session.messages.length === 0 && !session.mount.userSet) {
    const next = defaultMount();
    const cur = session.mount;
    const changed =
      cur.mode !== next.mode ||
      cur.pageId !== next.pageId ||
      cur.spaceId !== next.spaceId;
    if (changed) chat.setMount(next);
  }
}

function appendMessage(msg: RagMessage) {
  chat.pushMessage(msg);
}

function findMessage(id: string) {
  return chat.messages.find((m) => m.id === id);
}

function persistChat() {
  chat.save();
}

function syncDraft(value: string) {
  if (!chat.userId) return;
  chat.draft = value;
  chat.persist();
}

const availableModels = computed(() => aiModels.value.filter((model) => model.available));
/*
 * 模型下拉：
 * - 普通用户只列「可用」的模型——未配置（如还没有 DeepSeek Key）或被管理员停用的模型
 *   直接不出现，避免选到一个永远失败的名字；
 * - 管理员保留完整列表（不可用的灰显 +「当前不可用」），便于判断该配哪个 Key。
 */
const modelOptions = computed(() =>
  wiki.isPlatformAdmin ? aiModels.value : aiModels.value.filter((m) => m.available)
);

async function refreshAiStatus() {
  if (!getToken()) {
    aiAvailable.value = null;
    aiModels.value = [];
    return;
  }
  try {
    const res = await api.getAiModels();
    aiModels.value = res.models;
    aiAvailable.value = res.configured;
    agentEnabled.value = Boolean((res as { agentEnabled?: boolean }).agentEnabled);
    const agents = (res as { agents?: AgentDefinition[] }).agents;
    if (agents?.length) aiAgents.value = agents;
    const current = res.models.find((model) => model.id === ui.aiModel && model.available);
    if (!current && res.default) {
      ui.setAiModel(res.default);
    }
  } catch {
    aiAvailable.value = null;
    aiModels.value = [];
    agentEnabled.value = false;
  }
}

const inlineExpanded = computed(
  // 整页模式（page）永远展开：没有「点一下才开始对话」的收起态
  () => !isFloat.value && (isPage.value || ui.aiInlineFocused || messages.value.length > 0)
);

const heroChatting = computed(
  () => isHero.value && (messages.value.length > 0 || streaming.value)
);

const showHistory = computed(() => {
  const hasContent = messages.value.length > 0 || streaming.value;
  if (isFloat.value) return floatExpanded.value && hasContent;
  if (isHero.value) return heroChatting.value;
  return inlineExpanded.value && hasContent;
});

const floatExpanded = computed({
  get: () => isFloat.value && ui.aiExpanded,
  set: (v) => {
    if (isFloat.value) ui.aiExpanded = v;
  },
});

const showPanel = computed(() => (isFloat.value ? floatExpanded.value : true));
// 触发按钮常驻（图钉态也保留）：图钉只是右缘的偏好入口，不能让主入口消失
const showFloatTrigger = computed(() => isFloat.value && !floatExpanded.value && !props.hideTrigger);
/** 右缘 24px 图钉形态（偏好 aiPinned 时附加显示） */
const showPin = computed(() => isFloat.value && !floatExpanded.value && ui.aiPinned && !props.hideTrigger);

const mountLabel = computed(() => {
  const m = currentMount.value;
  /** 附件 = 挂载的文档 + 本地文件（叠加在基础范围之上） */
  const extra = (m.mode === 'pages' ? 0 : m.pageIds?.length ?? 0) + (m.localDocs?.length ?? 0);
  const withLocal = (base: string) => (extra ? `${base} +${extra} 附件` : base);
  if (m.mode === 'document') {
    const p = m.pageId ? wiki.getPage(m.pageId) : null;
    return withLocal(p ? `当前文档 · ${p.title}` : '当前文档');
  }
  if (m.mode === 'space') {
    const s = m.spaceId ? wiki.getSpace(m.spaceId) : null;
    return withLocal(s ? `本空间 · ${s.name}` : '本空间全部文档');
  }
  if (m.mode === 'pages') {
    const n = m.pageIds?.length ?? 0;
    return n ? `只看挂载的 ${n} 篇文档` : '只看挂载的文档';
  }
  if (effectiveContext.value === 'search') return withLocal('全部有权限文档 · 搜索');
  return withLocal('全部有权限文档');
});

const welcomeText = computed(() => {
  const m = currentMount.value;
  if (agentActive.value && !isSuperAgent.value) return currentAgent.value.greeting;
  if (m.mode === 'document') return '我可以基于当前文档回答你的问题，并引用相关段落。';
  if (m.mode === 'space') return '我只会检索本空间内已挂载的文档来回答。';
  if (m.mode === 'pages') return '我只会检索你选中的文档来回答。';
  return agentActive.value ? currentAgent.value.greeting : '我可以检索您有权限的文档并回答问题，回答会标注引用来源。';
});

const DOMAIN_PROMPTS: Partial<Record<AgentId, string[]>> = {
  courses: ['数据结构有哪些课件？', '帮我找历年真题'],
  party: ['我现在还差多少学时？', '我之前提交的活动审核通过了吗？'],
  competition: ['有没有正在招人的队伍？', '我发布的组队招募有多少申请？'],
  flows: ['大创申报还有几天截止？', '国家奖学金申请要准备哪些材料？'],
  research: ['学院有哪些 AI 相关导师？', '有哪些适合新手的科研项目？'],
  growth: ['有哪些科研入门经验？', '学长学姐如何准备保研？'],
  'student-work': ['活动策划需要哪些步骤？', '有哪些往届工作流程可以参考？'],
};

/** 空会话示例问题：按挂载上下文微调 */
const examplePrompts = computed(() => {
  if (agentActive.value && !isSuperAgent.value) return DOMAIN_PROMPTS[selectedAgent.value] ?? [];
  const m = currentMount.value;
  if (m.mode === 'document') {
    return ['总结当前文档的要点', '搜一下权限管理相关资料', '帮我写个会议纪要'];
  }
  if (m.mode === 'space') {
    return ['总结本空间关于权限管理的文档', '梳理本空间的文档结构', '帮我写个会议纪要'];
  }
  return ['总结一下我们空间里关于权限管理的文档', '搜一下权限管理相关资料', '帮我写个会议纪要'];
});

const placeholder = computed(() => {
  const m = currentMount.value;
  const local = m.localDocs?.length ?? 0;
  if (m.mode === 'document') return '针对本文档提问…';
  if (m.mode === 'space') return '针对本空间文档提问…';
  if (m.mode === 'pages') return local ? '针对已挂载文档 / 本地文件提问…' : '针对已挂载文档提问…';
  if (effectiveContext.value === 'search') return '结合全库搜索提问…';
  return '例如：如何部署项目？架构设计要点？';
});

const currentModelLabel = computed(() => {
  const model = modelOptions.value.find((m) => m.id === ui.aiModel);
  if (!model) return ui.aiModel || '选择模型';
  return model.available ? model.label : `${model.label}（当前不可用）`;
});

const mountOptions = computed(() => {
  const opts: { mode: AiMountMode; label: string; disabled?: boolean }[] = [
    { mode: 'global', label: '全部有权限文档' },
  ];
  if (effectiveSpaceId.value) {
    opts.push({ mode: 'space', label: '本空间全部文档' });
  }
  if (effectivePageId.value) {
    opts.push({ mode: 'document', label: '仅当前文档' });
  }
  opts.push({ mode: 'pages', label: '只看挂载的文档' });
  return opts;
});

/** 文档选择器：服务端搜索，只取当前需要的一页，不依赖整树 */
const pickerResults = ref<
  { id: string; spaceId: string; title: string; updatedAt: string; spaceName: string }[]
>([]);
const pickerLoading = ref(false);
let pickerTimer: ReturnType<typeof setTimeout> | null = null;

async function searchPickerPages() {
  pickerLoading.value = true;
  try {
    const { pages } = await api.searchPickerPages({
      q: pickerQuery.value,
      spaceId: effectiveSpaceId.value,
      limit: 40,
    });
    pickerResults.value = pages;
  } catch {
    pickerResults.value = [];
  } finally {
    pickerLoading.value = false;
  }
}

watch(pickerQuery, () => {
  if (pickerTimer) clearTimeout(pickerTimer);
  pickerTimer = setTimeout(() => void searchPickerPages(), 220);
});

watch(pickerOpen, (open) => {
  if (open) void searchPickerPages();
});

const pickerPages = computed(() => pickerResults.value);

const mountedPageChips = computed(() => {
  const mount = currentMount.value;
  return (mount.pageIds ?? []).map((id) => ({
    id,
    // 文档不在本地 store（比如在别的空间）时退回挂载时记下的标题
    title: wiki.getPage(id)?.title ?? mount.pageTitles?.[id] ?? '（已挂载文档）',
  }));
});

/** 发给 Agent 的挂载清单（自选文档模式）：带上标题，模型才知道该读哪几篇 */
const mountedDocsForRequest = computed(() => {
  const mount = currentMount.value;
  const docs = (mount.pageIds ?? []).map((id) => ({
    id,
    title: wiki.getPage(id)?.title ?? mount.pageTitles?.[id],
  }));
  return docs.length ? docs : undefined;
});

/** 本地文件（挂在会话上，随请求带给模型；不在知识库里） */
const localDocs = computed(() => currentMount.value.localDocs ?? []);
const localDocsInput = ref<HTMLInputElement | null>(null);
/** 本地文件正文上限（服务端同样校验，这里先挡住明显过大的文件） */
const LOCAL_DOC_MAX_CHARS = 20_000;

/* ---- 挂载文档搜索 + 本地文件（挂载面板） ---- */

function closeDocPicker() {
  pickerOpen.value = false;
  pickerQuery.value = '';
}

function pickLocalDocs() {
  localDocsInput.value?.click();
}

async function onLocalDocsPicked(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = [...(input.files ?? [])];
  input.value = '';
  if (!files.length) return;
  const next = [...localDocs.value];
  for (const file of files) {
    try {
      const text = await file.text();
      if (!text.trim()) {
        pushPickerNote(`「${file.name}」是空文件，已跳过`);
        continue;
      }
      if (next.length >= 5) {
        pushPickerNote('本地文件最多 5 个');
        break;
      }
      next.push({
        id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: file.name,
        text: text.length > LOCAL_DOC_MAX_CHARS ? text.slice(0, LOCAL_DOC_MAX_CHARS) : text,
        size: file.size,
      });
    } catch {
      pushPickerNote(`「${file.name}」读取失败`);
    }
  }
  chat.setLocalDocs(next);
}

function removeLocalDoc(id: string) {
  chat.setLocalDocs(localDocs.value.filter((d) => d.id !== id));
}

/* ---- 随消息上传的图片（多模态；只上传拿 URL，不把 base64 落进会话存储） ---- */
const MAX_SEND_IMAGES = 4;
type ComposerImage = { id: string; url: string; name: string };
const composerImages = ref<ComposerImage[]>([]);
const imageInput = ref<HTMLInputElement | null>(null);
const imageUploading = ref(0);

function pickImages() {
  imageInput.value?.click();
}

async function addImageFiles(files: File[]) {
  if (!files.length) return;
  for (const file of files) {
    if (composerImages.value.length >= MAX_SEND_IMAGES) {
      pushPickerNote(`最多一次带 ${MAX_SEND_IMAGES} 张图片`);
      break;
    }
    if (!file.type.startsWith('image/')) {
      pushPickerNote(`「${file.name}」不是图片，已跳过`);
      continue;
    }
    imageUploading.value += 1;
    try {
      // AI 面板专用压缩：模型侧对图片体积敏感（>150KB 会被上游按字节计 token 顶爆）
      const { AI_IMAGE_UPLOAD_OPTS } = await import('@/utils/compress-image');
      const uploaded = await api.uploadImage(file, undefined, AI_IMAGE_UPLOAD_OPTS);
      composerImages.value = [
        ...composerImages.value,
        { id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, url: uploaded.url, name: file.name },
      ];
    } catch (error) {
      pushPickerNote(`「${file.name}」上传失败：${error instanceof Error ? error.message : '未知错误'}`);
    } finally {
      imageUploading.value -= 1;
    }
  }
}

function onImagesPicked(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = [...(input.files ?? [])];
  input.value = '';
  void addImageFiles(files);
}

function removeComposerImage(id: string) {
  composerImages.value = composerImages.value.filter((item) => item.id !== id);
}

/** 输入框粘贴图片（截图直接 Ctrl+V） */
function onComposerPaste(event: ClipboardEvent) {
  const files = [...(event.clipboardData?.items ?? [])]
    .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
    .map((item) => item.getAsFile())
    .filter((file): file is File => Boolean(file));
  if (!files.length) return;
  event.preventDefault();
  void addImageFiles(files);
}

/** 拖拽图片到输入区 */
function onComposerDrop(event: DragEvent) {
  const files = [...(event.dataTransfer?.files ?? [])].filter((file) => file.type.startsWith('image/'));
  if (!files.length) return;
  event.preventDefault();
  void addImageFiles(files);
}

const pickerNote = ref('');
let pickerNoteTimer: number | null = null;
function pushPickerNote(text: string) {
  pickerNote.value = text;
  if (pickerNoteTimer) window.clearTimeout(pickerNoteTimer);
  pickerNoteTimer = window.setTimeout(() => { pickerNote.value = ''; }, 4000);
}

function isThinkingExpanded(msg: RagMessage) {
  if (!msg.thinking) return false;
  // 思考过程默认收起（流式中也不自动展开），点击「思考过程」条查看
  return thinkingExpanded.value[msg.id] ?? false;
}

function toggleThinking(msg: RagMessage) {
  thinkingExpanded.value[msg.id] = !isThinkingExpanded(msg);
}

function thinkingLabel(msg: RagMessage) {
  if (msg.streaming && !msg.content.trim()) return '思考中…';
  return '思考过程';
}

function appendToMessage(id: string, field: 'content' | 'thinking', chunk: string) {
  chat.appendToMessage(id, field, chunk);
}

const userAvatarUrl = useUserAvatar();

// 防御性兜底：任何子节点渲染异常只降级该消息，不再让「打开 AI 问答」按钮无反应
onErrorCaptured(onRenderError);

const chatHistory = computed(() =>
  messages.value
    .filter((m) => m.id !== 'welcome' && !m.streaming)
    .map((m) => ({
      role: m.role,
      /*
       * 历史协议是纯文本：之前发过的图不在上下文里了。
       * 把图片地址附在历史文案里，模型追问时可用 read_image 重新读取同一张图，
       * 而不是回答「我看不到你之前发的图片」。
       */
      content: m.images?.length
        ? `${m.content}\n（本条消息附带 ${m.images.length} 张图片：${m.images.map((img) => img.url).join('、')}；需要查看图片内容时可调 read_image）`
        : m.content,
    }))
);

function buildAskOptions(): AskRagOptions {
  const mount = currentMount.value;
  const localDocs = (mount.localDocs ?? []).map((d) => ({ name: d.name, text: d.text }));
  const base: AskRagOptions = {
    model: ui.aiModel,
    history: chatHistory.value,
  };

  if (mount.mode === 'document' && mount.pageId) {
    return { ...base, scope: 'document', pageId: mount.pageId, localDocs };
  }
  if (mount.mode === 'space' && mount.spaceId) {
    return { ...base, scope: 'space', spaceId: mount.spaceId, localDocs };
  }
  if (mount.mode === 'pages' && mount.pageIds?.length) {
    return { ...base, scope: 'pages', pageIds: mount.pageIds, localDocs };
  }
  // 只挂了本地文件（没有知识库文档）：走全库范围，本地文件正文照样随请求带上
  return {
    ...base,
    scope: 'global',
    localDocs,
    searchQuery: effectiveContext.value === 'search' ? ui.searchQuery : undefined,
  };
}

function activateInline() {
  if (isFloat.value) return;
  ensureSessionReady();
  ui.focusAiInline();
  void refreshAiStatus();
  nextTick(() => inputRef.value?.focus());
}

function onHistoryScroll() {
  const el = historyRef.value;
  if (!el) return;
  const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
  stickToBottom.value = distance < 96;
}

/**
 * 光标底下的、位于对话区内部的滚动容器（工具返回的长文本、思考过程正文等）。
 * 滚轮默认应该先滚它，而不是被外层对话区吞掉。
 */
function innerScrollerAt(target: EventTarget | null, boundary: HTMLElement): HTMLElement | null {
  let node = target instanceof HTMLElement ? target : null;
  while (node && node !== boundary) {
    const style = getComputedStyle(node);
    if ((style.overflowY === 'auto' || style.overflowY === 'scroll') && node.scrollHeight - node.clientHeight > 1) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

function onHistoryWheel(e: WheelEvent) {
  const el = historyRef.value;
  if (!el) return;
  /*
   * 卡片内部自己就能滚（例如工具返回的详情块）：把滚轮让给它。
   * 之前这里一律 stopPropagation / 贴底贴顶时还 preventDefault，
   * 结果鼠标停在卡片里怎么滑都不动——用户以为是「内部滚动失效」。
   */
  const inner = innerScrollerAt(e.target, el);
  if (inner) {
    const atInnerTop = inner.scrollTop <= 0 && e.deltaY < 0;
    const atInnerBottom = inner.scrollTop + inner.clientHeight >= inner.scrollHeight - 1 && e.deltaY > 0;
    if (!atInnerTop && !atInnerBottom) return;
  }
  // 空会话或消息很短时对话区没有可滚动内容：直接把滚轮交还给页面，
  // 否则用户在面板上滑动会发现「怎么都滑不动」。
  const scrollable = el.scrollHeight - el.clientHeight > 1;
  if (!scrollable) return;
  // 有内容时在对话区内滚动，不带动页面；到顶/底仍吞掉，避免滚到边界后页面突然跳走
  e.stopPropagation();
  const atTop = el.scrollTop <= 0 && e.deltaY < 0;
  const atBottom =
    el.scrollTop + el.clientHeight >= el.scrollHeight - 1 && e.deltaY > 0;
  if (atTop || atBottom) {
    e.preventDefault();
  }
}

function scrollToBottom(force = false) {
  if (!force && !stickToBottom.value) return;
  cancelAnimationFrame(scrollRaf);
  scrollRaf = requestAnimationFrame(() => {
    const el = historyRef.value;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  });
}

const STREAM_RENDER_INTERVAL = 120;

function queueStreamRender(content: string) {
  pendingStreamContent = content;
  if (streamRenderTimer !== null) return;
  streamRenderTimer = window.setTimeout(() => {
    streamRenderTimer = null;
    streamingDisplay.value = pendingStreamContent;
  }, STREAM_RENDER_INTERVAL);
}

function flushStreamRender() {
  if (streamRenderTimer !== null) {
    window.clearTimeout(streamRenderTimer);
    streamRenderTimer = null;
  }
  streamingDisplay.value = pendingStreamContent;
}

function createNewChat() {
  if (streaming.value) return;
  abortRef.value?.abort();
  streaming.value = false;
  chat.newSession(defaultMount());
  input.value = '';
  sessionsOpen.value = false;
  mountOpen.value = false;
  pickerOpen.value = false;
  nextTick(() => {
    inputRef.value?.focus();
    scrollToBottom(true);
  });
}

function switchToSession(id: string) {
  if (streaming.value) return;
  abortRef.value?.abort();
  streaming.value = false;
  chat.switchSession(id);
  input.value = chat.draft;
  sessionsOpen.value = false;
  nextTick(() => scrollToBottom(true));
}

/**
 * 会话里是否有正在生成的回答。
 * 别的标签页跑的 run 不归本标签页所有，但 normalizeSession 已从 agentRun 还原
 * streaming 标记，所以历史列表里同样能看到「生成中」——用户才找得到正在跑的会话。
 */
function sessionRunning(session: AiChatSession): boolean {
  return session.messages.some((m) => m.streaming || m.agentRun?.status === 'running');
}

function removeSession(id: string, e: Event) {
  e.stopPropagation();
  if (streaming.value) return;
  if (!window.confirm('删除该对话？')) return;
  if (chat.activeSessionId === id) {
    abortRef.value?.abort();
    streaming.value = false;
  }
  chat.deleteSession(id);
  input.value = chat.draft;
}

/**
 * 输入框左侧「＋」：开关挂载面板。
 * 挂载是叠加的——面板里勾文档/传文件只管往附件里加，
 * 不动「基础范围」（全部有权限 / 本空间 / 仅当前文档）。
 */
function toggleAttachPanel() {
  mountOpen.value = false;
  sessionsOpen.value = false;
  pickerOpen.value = !pickerOpen.value;
}

/** 把当前打开的文档挂成附件（阅读页/编辑页有上下文时才有） */
function attachCurrentDoc() {
  const id = effectivePageId.value;
  if (!id) return;
  const ids = new Set(currentMount.value.pageIds ?? []);
  ids.add(id);
  chat.setMount({
    ...currentMount.value,
    pageIds: [...ids],
    pageTitles: {
      ...currentMount.value.pageTitles,
      [id]: wiki.getPage(id)?.title ?? '当前文档',
    },
  }, { user: true });
}

/** 当前文档是否已在附件里 */
const currentDocAttached = computed(
  () => !!effectivePageId.value && (currentMount.value.pageIds ?? []).includes(effectivePageId.value)
);

/** 附件条：挂载的文档 + 本地文件合成一条，输入框上方常驻可见 */
type AttachmentItem = { key: string; kind: 'doc' | 'file'; title: string; remove: () => void };
const attachments = computed<AttachmentItem[]>(() => {
  const mount = currentMount.value;
  const docs = (mount.pageIds ?? []).map((id) => ({
    key: `doc-${id}`,
    kind: 'doc' as const,
    title: wiki.getPage(id)?.title ?? mount.pageTitles?.[id] ?? '已挂载文档',
    remove: () => removeMountedPage(id),
  }));
  const files = (mount.localDocs ?? []).map((d) => ({
    key: `file-${d.id}`,
    kind: 'file' as const,
    title: d.name,
    remove: () => removeLocalDoc(d.id),
  }));
  return [...docs, ...files];
});

function applyMountMode(mode: AiMountMode) {
  /*
   * 只换「基础范围」，已挂载的文档/本地文件一律保留：
   * 先挂「全部有权限文档」再挂几篇具体的，是叠加关系，不该互相顶掉。
   */
  const keep = {
    pageIds: currentMount.value.pageIds,
    pageTitles: currentMount.value.pageTitles,
  };
  if (mode === 'document' && effectivePageId.value) {
    chat.setMount({
      mode: 'document',
      pageId: effectivePageId.value,
      spaceId: effectiveSpaceId.value,
      ...keep,
    }, { user: true });
  } else if (mode === 'space' && effectiveSpaceId.value) {
    chat.setMount({ mode: 'space', spaceId: effectiveSpaceId.value, ...keep }, { user: true });
  } else if (mode === 'pages') {
    chat.setMount({ mode: 'pages', spaceId: effectiveSpaceId.value, ...keep }, { user: true });
  } else {
    chat.setMount({ mode: 'global', ...keep }, { user: true });
  }
  mountOpen.value = false;
}

function togglePickerPage(pageId: string) {
  const mount = currentMount.value;
  const set = new Set(mount.mode === 'pages' ? mount.pageIds ?? [] : []);
  const titles = { ...mount.pageTitles };
  if (set.has(pageId)) {
    set.delete(pageId);
    delete titles[pageId];
  } else {
    set.add(pageId);
    const hit = pickerPages.value.find((p) => p.id === pageId);
    const title = hit?.title ?? wiki.getPage(pageId)?.title;
    if (title) titles[pageId] = title;
  }
  chat.setMount({
    mode: 'pages',
    spaceId: effectiveSpaceId.value,
    pageIds: [...set],
    pageTitles: titles,
  }, { user: true });
}

function isPageMounted(pageId: string) {
  return (currentMount.value.pageIds ?? []).includes(pageId);
}

function removeMountedPage(pageId: string) {
  const ids = (currentMount.value.pageIds ?? []).filter((id) => id !== pageId);
  chat.setMount({
    mode: 'pages',
    spaceId: effectiveSpaceId.value,
    pageIds: ids,
  }, { user: true });
}

watch(
  () => wiki.currentUser.id,
  (id) => {
    abortRef.value?.abort();
    if (!id) { chat.resetSession(); return; }
    void refreshAiStatus();
    chat.loadForUser(id);
    ensureSessionReady();
    input.value = chat.draft;
    // 需求12：应用启动 / 切换账号时也补发一次（旧的断网遗留意图）
    void chat.flushPendingCancels();
  },
  { immediate: true }
);

watch(input, (value) => {
  syncDraft(value);
  nextTick(autoGrowInput);
});

watch([effectiveContext, effectivePageId, effectiveSpaceId], () => {
  ensureSessionReady();
});

watch(
  () => ui.aiPromptSeed,
  () => {
    if (!ui.aiPromptText) return;
    input.value = ui.aiPromptText;
    ui.focusAiInline();
    nextTick(() => inputRef.value?.focus());
  }
);

watch(() => messages.value.length, () => scrollToBottom(true));

watch(streaming, (active) => {
  if (active) stickToBottom.value = true;
});

watch(
  () => {
    const last = messages.value.at(-1);
    if (!last || last.role !== 'assistant') return 0;
    return streamingDisplay.value.length + (last.thinking?.length ?? 0);
  },
  () => {
    if (streaming.value) scrollToBottom();
  }
);

watch(floatExpanded, (open) => {
  if (!open) return;
  try {
    ensureSessionReady();
  } catch (e) {
    console.error('[AiChatPanel] 会话初始化失败，已重置会话存储:', e);
    try {
      chat.newSession(defaultMount());
    } catch {
      /* 自愈失败不阻塞面板打开 */
    }
  }
  void refreshAiStatus();
  nextTick(() => scrollToBottom(true));
});

async function send() {
  // 允许「只发图片」：带图时用一句中性提问兜底（服务端要求 question 非空）
  const q = input.value.trim() || (composerImages.value.length ? '请看图片' : '');
  if (!q || streaming.value) return;
  if (aiAvailable.value === false) return;
  if (imageUploading.value > 0) {
    pushPickerNote('图片还在上传，稍等一下再发送');
    return;
  }

  ensureSessionReady();

  // 自选文档模式下一篇都没选就不能发；但只挂了本地文件时可以照常提问
  if (
    currentMount.value.mode === 'pages' &&
    !(currentMount.value.pageIds?.length) &&
    !(currentMount.value.localDocs?.length)
  ) {
    pickerOpen.value = true;
    return;
  }

  if (!inlineExpanded.value && !isFloat.value) {
    ui.focusAiInline();
  }

  const sentImages = composerImages.value.map((item) => ({ url: item.url, name: item.name }));
  const imageUrls = sentImages.map((item) => item.url);
  const historyForApi = chatHistory.value;
  const askOptions = { ...buildAskOptions(), history: historyForApi, images: imageUrls };

  appendMessage({
    id: `u-${Date.now()}`,
    role: 'user',
    content: q,
    images: sentImages.length ? sentImages : undefined,
  });
  composerImages.value = [];
  input.value = '';
  syncDraft('');

  // Agent 工具模式：走多步工具循环（卡片过程 + 最终回答）
  if (agentActive.value) {
    const mount = currentMount.value;
    await runAgent(q, {
      pageId: mount.mode === 'document' ? mount.pageId : effectivePageId.value,
      spaceId: mount.mode === 'space' ? mount.spaceId : effectiveSpaceId.value,
      // 自选文档模式：把挂着的那几篇点名告诉 Agent（否则它既不知道 doc_id 也检索不到）
      mountedDocs: mountedDocsForRequest.value,
      localDocs: (mount.localDocs ?? []).map((d) => ({ name: d.name, text: d.text })),
      images: imageUrls.length ? imageUrls : undefined,
      history: historyForApi,
    });
    return;
  }

  const assistantId = `a-${Date.now()}`;
  appendMessage({
    id: assistantId,
    role: 'assistant',
    content: '',
    thinking: '',
    streaming: true,
  });
  persistChat();

  streaming.value = true;
  streamingDisplay.value = '';
  pendingStreamContent = '';
  abortRef.value?.abort();
  const controller = new AbortController();
  abortRef.value = controller;
  stickToBottom.value = true;
  nextTick(() => scrollToBottom(true));

  try {
    await askRagStream(
      q,
      askOptions,
      {
        onCitations(citations) {
          chat.patchMessage(assistantId, { citations });
        },
        onRetrieval(info) {
          // 让用户看到「搜了什么、读了哪些文档」，而不是只看到答案
          chat.patchMessage(assistantId, {
            retrieval: { query: info.query, scope: info.scope, documents: info.documents },
            retrievalRunning: true,
          });
        },
        onDelta(content) {
          const msg = findMessage(assistantId);
          if (msg && content && msg.thinking && !msg.content) {
            thinkingExpanded.value[assistantId] = false;
          }
          // 首个正文片段到达，检索阶段结束
          if (msg?.retrievalRunning) {
            chat.patchMessage(assistantId, { retrievalRunning: false });
          }
          appendToMessage(assistantId, 'content', content);
          const updated = findMessage(assistantId);
          if (updated) queueStreamRender(updated.content);
        },
        onThinking(content) {
          appendToMessage(assistantId, 'thinking', content);
        },
      },
      controller.signal
    );
  } catch (e) {
    if (controller.signal.aborted) return;
    const msg = findMessage(assistantId);
    const errText = e instanceof Error ? e.message : '请求失败，请稍后重试';
    if (msg) {
      chat.patchMessage(assistantId, {
        content: msg.content ? `${msg.content}\n\n（${errText}）` : errText,
      });
    } else {
      appendMessage({ id: `err-${Date.now()}`, role: 'assistant', content: errText });
    }
  } finally {
    flushStreamRender();
    const msg = findMessage(assistantId);
    if (msg) {
      const content =
        !msg.content.trim() && !msg.thinking?.trim()
          ? '未收到回复，请稍后重试。'
          : msg.content;
      chat.patchMessage(assistantId, { streaming: false, content });
    }
    streaming.value = false;
    abortRef.value = null;
    persistChat();
    nextTick(() => {
      scrollToBottom();
      inputRef.value?.focus();
    });
  }
}

function applyPrompt(text: string) {
  input.value = text;
  ui.focusAiInline();
  nextTick(() => inputRef.value?.focus());
}

/** Server stages remain visible even while the model emits no text. */
const progressNow = ref(Date.now());
/*
 * 「已用时 N 秒」只需要在真跑任务时走秒。
 * 之前这里是一个常驻的 1 秒定时器：不管有没有在生成，每秒都改一次响应式值，
 * 于是整个消息列表（连同所有工具卡片、引用块）每秒重渲染一次——
 * 对话越长越明显，页面一直开着就一直烧 CPU，用户体感就是「用久了变卡」。
 */
let progressTimer: number | null = null;
const hasLiveRun = computed(() => messages.value.some((m) => m.streaming && m.agentRun));
watch(hasLiveRun, (on) => {
  if (on && progressTimer === null) {
    progressNow.value = Date.now();
    progressTimer = window.setInterval(() => { progressNow.value = Date.now(); }, 1000);
  } else if (!on && progressTimer !== null) {
    window.clearInterval(progressTimer);
    progressTimer = null;
  }
}, { immediate: true });
const stageText = computed(() => {
  const msg = chat.messages.find((m) => m.streaming && m.agentRun);
  if (!msg?.agentRun) return '';
  const run = msg.agentRun;
  const elapsed = Math.floor((progressNow.value - run.startedAt) / 1000);
  const text = run.reconnecting ? '连接中断，正在恢复…' : agentProgressLabel(run.progress, run.linkIndex) || '正在处理…';
  return elapsed >= 10 ? `${text} · 已用时 ${elapsed} 秒` : text;
});

async function stopGeneration() {
  const msg = [...messages.value].reverse().find((item) => item.streaming);
  if (!msg?.agentRun) { abortRef.value?.abort(); return; }
  const owner = chat.userId!;
  const sessionId = chat.activeSessionId!;
  const run = msg.agentRun;
  // Persist the stop intent before disconnecting. Reload must never resume this run.
  chat.updateSessionMessage(owner, sessionId, msg.id, (current) => ({
    ...current, streaming: false,
    content: `${current.content}${current.content ? '\n\n' : ''}（已停止生成）`,
    agentRun: { ...current.agentRun!, status: 'cancelled', reconnecting: false },
    agentSteps: current.agentSteps?.map((step) => step.status === 'running' ? { ...step, status: 'error', error: '已停止' } : step),
  }));
  activeAgentReaders.get(run.runId)?.abort();
  streaming.value = false;
  try { await cancelAgentRunIdempotent(run.runId, run.request.creation_token); }
  catch (error) {
    // 需求12：取消请求网络失败 → 按用户持久化「待取消意图」，文案先标为「本地已停止显示」，
    // 联网（online）/ 面板挂载时由 store 幂等补发；服务端已无该任务（404/410）在上面已按成功处理
    const reason = error instanceof Error ? error.message : '网络异常';
    console.warn('[AiChatPanel] 停止请求未送达，已记录待补发意图:', error);
    chat.recordPendingCancel({
      runId: run.runId,
      creationToken: run.request.creation_token,
      sessionId,
      messageId: msg.id,
      reason,
    });
    chat.updateSessionMessage(owner, sessionId, msg.id, (current) => ({
      ...current,
      content: `${current.content}${current.content ? '\n\n' : ''}${CANCEL_PENDING_NOTE}`,
    }));
  }
}

/** 需求12：浏览器恢复联网 → 补发待取消意图（重复触发由 store 的 in-flight 守卫去重） */
function onNetworkOnline() {
  void chat.flushPendingCancels();
}

/* ==================== Wiki Agent 工具模式 ==================== */
const agentActive = computed(() => agentEnabled.value && ui.agentMode);

async function runAgent(q: string, options: { pageId?: string; spaceId?: string; mountedDocs?: { id: string; title?: string }[]; localDocs?: { name: string; text: string }[]; images?: string[]; history: { role: 'user' | 'assistant'; content: string }[]; model?: string; agentId?: AgentId; webSearchFirst?: boolean; allowWeb?: boolean }) {
  const owner = chat.userId;
  const sessionId = chat.activeSessionId;
  if (!owner || !sessionId) return;
  streaming.value = true;
  const preparing = new AbortController();
  abortRef.value = preparing;
  try {
    const ticket = await createAgentRun();
    if (preparing.signal.aborted || chat.userId !== owner || chat.activeSessionId !== sessionId) return;
    const request: AgentRunOptions = {
      question: q, model: options.model ?? ui.aiModel, agentId: options.agentId ?? selectedAgent.value, pageId: options.pageId, spaceId: options.spaceId,
      mountedDocs: options.mountedDocs, localDocs: options.localDocs, images: options.images,
      history: options.history, allowWeb: options.allowWeb ?? webIncluded.value,
      webSearchFirst: options.webSearchFirst, run_id: ticket.run_id, creation_token: ticket.creation_token,
    };
    const assistantId = `a-${ticket.run_id}`;
    appendMessage({ id: assistantId, role: 'assistant', content: '', thinking: '', streaming: true,
      agentRun: { runId: ticket.run_id, cursor: 0, status: 'running', request, startedAt: Date.now() } });
    chat.persist();
    await attachAgent(owner, sessionId, assistantId, false);
  } catch (error) {
    if (!preparing.signal.aborted && chat.userId === owner && chat.activeSessionId === sessionId) {
      appendMessage({ id: `err-${crypto.randomUUID()}`, role: 'assistant', content: error instanceof Error ? error.message : '请求失败' });
      chat.persist();
    }
  } finally {
    if (abortRef.value === preparing) { abortRef.value = null; streaming.value = false; }
  }
}

async function attachAgent(owner: string, sessionId: string, assistantId: string, resume: boolean) {
  const message = chat.sessions.find((s) => s.id === sessionId)?.messages.find((m) => m.id === assistantId);
  const run = message?.agentRun;
  if (!run || run.status !== 'running') return;
  const existingReader = activeAgentReaders.get(run.runId);
  if (existingReader && !existingReader.signal.aborted) {
    streaming.value = true;
    return;
  }
  const controller = new AbortController();
  activeAgentReaders.set(run.runId, controller);
  abortRef.value = controller;
  streaming.value = true;
  try {
    await runAgentStream({ ...run.request, run_id: run.runId, resume, lastEventId: run.cursor }, {
      onEvent(event) {
        if (controller.signal.aborted || chat.userId !== owner) return;
        if (!chat.applySessionAgentEvent(owner, sessionId, assistantId, event)) controller.abort();
        if (chat.activeSessionId === sessionId) nextTick(() => scrollToBottom());
      },
      onReconnect() {
        chat.updateSessionMessage(owner, sessionId, assistantId, (current) => ({ ...current, agentRun: { ...current.agentRun!, reconnecting: true } }));
      },
    }, controller.signal);
  } catch (error) {
    if (!controller.signal.aborted && chat.userId === owner) {
      chat.updateSessionMessage(owner, sessionId, assistantId, (current) => ({
        ...current, streaming: false, agentRun: { ...current.agentRun!, status: 'error', reconnecting: false },
        content: `${current.content}${current.content ? '\n\n' : ''}${error instanceof Error ? error.message : '请求失败'}`,
        agentSteps: current.agentSteps?.map((step) => step.status === 'running' ? { ...step, status: 'error', error: '连接已结束' } : step),
      }));
    }
  } finally {
    if (activeAgentReaders.get(run.runId) === controller) {
      activeAgentReaders.delete(run.runId);
      window.dispatchEvent(new Event('iwiki-agent-reader-released'));
    }
    if (abortRef.value === controller) { abortRef.value = null; streaming.value = false; }
  }
}

async function continueWithWeb(message: RagMessage) {
  if (streaming.value || !canOfferWebFollowup(message) || !message.agentRun || !chat.userId || !chat.activeSessionId) return;
  const original = message.agentRun.request;
  chat.updateSessionMessage(chat.userId, chat.activeSessionId, message.id, (current) => ({ ...current, agentRun: { ...current.agentRun!, webFollowupUsed: true } }));
  await runAgent(original.question, {
    ...original, history: [...(original.history ?? []), { role: 'user', content: original.question }, { role: 'assistant', content: message.content }],
    allowWeb: true, webSearchFirst: true,
  });
}

watch(() => [chat.userId, chat.activeSessionId] as const, ([owner, sessionId]) => {
  abortRef.value?.abort();
  abortRef.value = null;
  streaming.value = false;
  if (!owner || !sessionId) return;
  const pending = chat.messages.find((m) => m.agentRun?.status === 'running');
  if (pending) void attachAgent(owner, sessionId, pending.id, true);
}, { flush: 'post' });

/** 失败步骤「重试」：单独重跑该工具 */
async function retryStep(step: AgentStep) {
  if (stepRetryRunning.value || streaming.value) return;
  // 反问类工具不能单独执行（后端也会拒），别浪费一次请求
  if (step.name === 'ask_clarify') return;
  if (!step.args) {
    applyPrompt(input.value || '');
    return;
  }
  const owner = chat.userId;
  const sessionId = chat.activeSessionId;
  const messageId = activeMsgIdForStep(step.id);
  if (!owner || !sessionId || !messageId) return;
  const agentId = chat.sessions.find((session) => session.id === sessionId)?.messages.find((message) => message.id === messageId)?.agentRun?.request.agentId ?? selectedAgent.value;
  const patchStep = (patch: Partial<AgentStep>) => chat.updateSessionMessage(owner, sessionId, messageId, (message) => ({ ...message, agentSteps: message.agentSteps?.map((item) => item.id === step.id ? { ...item, ...patch } : item) }));
  stepRetryRunning.value = true;
  try {
    const result = await retryAgentTool(step.name, step.args, {
      pageId: effectivePageId.value,
      spaceId: effectiveSpaceId.value,
      agentId,
    });
    patchStep({
      status: result.ok ? 'ok' : 'error',
      ms: result.ms,
      summary: result.summary,
      error: result.error,
      kbHits: result.kbHits,
      webHits: result.webHits,
      noteRef: result.noteRef,
    });
    persistChat();
  } catch (e) {
    patchStep({
      status: 'error',
      error: e instanceof Error ? e.message : '重试失败',
    });
  } finally {
    stepRetryRunning.value = false;
  }
}

/** 重试时在最近一条含该步骤的助手消息里找 */
function activeMsgIdForStep(stepId: string): string | null {
  const list = [...messages.value].reverse();
  for (const m of list) {
    if (m.agentSteps?.some((s) => s.id === stepId)) return m.id;
  }
  return null;
}

function openUrl(url: string) {
  window.open(url, '_blank', 'noopener,noreferrer');
}

/* ---- 浮窗宽度拖拽 + 全局快捷键 ---- */


/* ---- 浮窗整体拖动：按住头部拖到任意位置，位置记忆；双击头部复位 ---- */
const floatPosStyle = computed(() => {
  const pos = ui.aiFloatPos;
  if (!isFloat.value || !pos) return undefined;
  // 相对右下定位：视口变化时面板始终贴着拖放过的角落，不会跑到屏幕中上部
  return { right: `${Math.round(pos.br)}px`, bottom: `${Math.round(pos.bb)}px` };
});

/**
 * 拖动只挂在头部最左侧的专用把手（⠿）上。
 * 早先绑整个头部 + 用 closest('button') 排除内部元素的做法行不通：
 * 头部几乎被「历史 / 模型 / 挂载 / 写作」按钮占满，空白命中区极小，
 * 手势还和按钮的 click 打架 —— 实际几乎拖不动。
 */
/**
 * 收起态入口胶囊的拖动：按住即可拖到任意位置（与展开面板共用同一位置记忆）；
 * 松手时若几乎没位移则当作点击、正常展开面板。
 */
let suppressTriggerClick = false;
function onTriggerPointerDown(event: PointerEvent) {
  if (!isFloat.value) return;
  const handle = event.currentTarget as HTMLElement;
  const rect = handle.getBoundingClientRect();
  const pos = ui.aiFloatPos
    ?? { br: Math.max(0, window.innerWidth - rect.right), bb: Math.max(0, window.innerHeight - rect.bottom) };
  const startX = event.clientX;
  const startY = event.clientY;
  let moved = false;
  try {
    handle.setPointerCapture(event.pointerId);
  } catch {
    /* ignore */
  }
  const onMove = (e: PointerEvent) => {
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (!moved && Math.abs(dx) + Math.abs(dy) < 6) return; // 位移阈值：不把点击误判成拖动
    moved = true;
    // 相对右下偏移：指针右移/下移 = 偏移变小；夹在视口内
    const br = Math.min(
      Math.max(8, pos.br - dx),
      Math.max(8, window.innerWidth - rect.width - 8)
    );
    const bb = Math.min(
      Math.max(8, pos.bb - dy),
      Math.max(8, window.innerHeight - rect.height - 8)
    );
    ui.setAiFloatPos({ br, bb });
  };
  const onUp = () => {
    handle.removeEventListener('pointermove', onMove);
    handle.removeEventListener('pointerup', onUp);
    handle.removeEventListener('pointercancel', onUp);
    if (moved) {
      // 拖完松手浏览器会补发 click：吞掉这一次，避免拖完面板直接展开
      suppressTriggerClick = true;
      window.setTimeout(() => { suppressTriggerClick = false; }, 120);
    }
  };
  handle.addEventListener('pointermove', onMove);
  handle.addEventListener('pointerup', onUp);
  handle.addEventListener('pointercancel', onUp);
}

function onTriggerClick() {
  if (suppressTriggerClick) return;
  toggleFloat();
}

function onDragHandleDown(event: PointerEvent) {
  if (!isFloat.value) return;
  const handle = event.currentTarget as HTMLElement;
  // 没拖过时从当前实际位置接管（CSS 默认右下角 → 距右/底偏移）
  const rect = panelRef.value?.getBoundingClientRect();
  const pos = ui.aiFloatPos
    ?? (rect
      ? { br: Math.max(0, window.innerWidth - rect.right), bb: Math.max(0, window.innerHeight - rect.bottom) }
      : { br: 20, bb: 20 });
  const startX = event.clientX;
  const startY = event.clientY;
  const width = rect?.width ?? 420;
  const height = rect?.height ?? 480;

  // setPointerCapture：指针移出把手后事件仍派发给把手，拖动不丢
  try {
    handle.setPointerCapture(event.pointerId);
  } catch {
    /* ignore */
  }
  const onMove = (e: PointerEvent) => {
    // 指针右移/下移 = 面板靠右下更多 = 偏移变小；并夹在视口内（至少露出把手可拖回）
    const br = Math.min(
      Math.max(8, pos.br - (e.clientX - startX)),
      Math.max(8, window.innerWidth - Math.min(width, window.innerWidth) - 8)
    );
    const bb = Math.min(
      Math.max(8, pos.bb - (e.clientY - startY)),
      Math.max(8, window.innerHeight - Math.min(height, window.innerHeight) - 8)
    );
    ui.setAiFloatPos({ br, bb });
  };
  const onUp = () => {
    handle.removeEventListener('pointermove', onMove);
    handle.removeEventListener('pointerup', onUp);
    handle.removeEventListener('pointercancel', onUp);
    document.body.style.cursor = '';
  };
  document.body.style.cursor = 'move';
  handle.addEventListener('pointermove', onMove);
  handle.addEventListener('pointerup', onUp);
  handle.addEventListener('pointercancel', onUp);
  event.preventDefault();
}

/** 双击把手：回到右下角默认位置 */
/**
 * 右上角「整页打开」：**新开一个标签页**进入 /ai（会话是同一份存储，接着聊），
 * 原来的页面（文档 / 浮窗）保持不动——原先是在原地 push，等于把当前页覆盖掉。
 */
function openAiPage() {
  const href = router.resolve({ name: 'ai-chat' }).href;
  window.open(href, '_blank', 'noopener');
}

function onDragHandleDblClick() {
  if (isFloat.value) ui.setAiFloatPos(null);
}

/** 浮窗缩放的八个方向（四边 + 四角） */
type FloatResizeEdge = 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se';
const FLOAT_RESIZE_EDGES: FloatResizeEdge[] = ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'];

/**
 * 八向缩放。浮窗以**右下角**为锚点（贴视口右下，可拖到任意位置后仍按右下偏移记忆）：
 * - 左缘：向左拖 → 变宽（左边缘跟着鼠标）；
 * - 上缘：向上拖 → 变高（上边缘跟着鼠标）；
 * - 右/下缘：边缘跟着鼠标走，宽度/高度相应增减，受「距视口边距」限制（贴边后不再变）；
 * - 四角＝相邻两边同时生效。
 * 之前的实现把四角也按「右缘固定」算，拐角处方向与直觉相反，已改为按边分别计算。
 */
function onResizeStart(e: MouseEvent, edge: FloatResizeEdge) {
  if (!isFloat.value) return;
  e.preventDefault();
  e.stopPropagation();
  const startX = e.clientX;
  const startY = e.clientY;
  const startW = ui.aiFloatWidth;
  const startH = ui.aiFloatHeight;
  const startBr = ui.aiFloatPos?.br ?? 20;
  const startBb = ui.aiFloatPos?.bb ?? 20;
  const onMove = (ev: MouseEvent) => {
    const dx = ev.clientX - startX;
    const dy = ev.clientY - startY;
    let w = startW;
    let h = startH;
    let br = startBr;
    let bb = startBb;
    if (edge.includes('w')) w = startW - dx;
    if (edge.includes('n')) h = startH - dy;
    if (edge.includes('e')) {
      const grow = Math.max(0, Math.min(dx, startBr - 8));
      w = startW + grow;
      br = startBr - grow;
    }
    if (edge.includes('s')) {
      const grow = Math.max(0, Math.min(dy, startBb - 8));
      h = startH + grow;
      bb = startBb - grow;
    }
    ui.setAiFloatWidth(w);
    ui.setAiFloatHeight(h);
    if (br !== startBr || bb !== startBb) ui.setAiFloatPos({ br, bb });
  };
  const onUp = () => {
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
  };
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
}

function onGlobalKeydown(e: KeyboardEvent) {
  // Esc：关掉所有弹层（有弹层打开时才消费，别抢其它组件的 Esc）
  if (e.key === 'Escape' && anyPopoverOpen()) {
    closeAllPopovers();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && (e.key === 'j' || e.key === 'J')) {
    if (!isFloat.value) return;
    const target = e.target as HTMLElement | null;
    if (target && ['INPUT', 'TEXTAREA'].includes(target.tagName) && !floatExpanded.value) {
      // 输入中也能唤起
    }
    e.preventDefault();
    if (ui.aiExpanded) {
      ui.aiExpanded = false;
    } else {
      ui.openAi();
      nextTick(() => inputRef.value?.focus());
    }
  }
}

/** 渲染异常兜底：单条消息渲染出错不影响整个面板（对应「打开 AI 问答无反应」防御性修复） */
function onRenderError(err: unknown, _vm: unknown, info: string) {
  console.error('[AiChatPanel] 渲染异常已拦截:', err, info);
  return false;
}

function onComposerKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    void send();
  }
}

function openCitation(spaceId: string, pageId: string, pageNo?: number) {
  router.push({
    name: 'page',
    params: { spaceId, pageId },
    // 附件命中带页码：查看器（P1 深链）按 ?page=N 定位；未实现深链的视图忽略即可
    ...(pageNo && pageNo > 1 ? { query: { page: String(pageNo) } } : {}),
  });
}

/** 触发按钮/图钉：一律「打开」（不 toggle，防重复事件把刚打开的面板又关上） */
function toggleFloat() {
  openFloatPanel();
}

/** 打开浮窗：没有进行中的对话时开始一段新对话，并挂载当前所在文档 */
function openFloatPanel() {
  ui.openAi();
  const current = chat.activeSession;
  const target = defaultMount();
  const mounted = current?.mount;
  const sameTarget =
    mounted?.mode === target.mode &&
    mounted?.pageId === target.pageId &&
    mounted?.spaceId === target.spaceId;
  // 已有一段「还没用过的、且已挂载当前上下文」的对话就直接用，避免每次打开都堆一个空会话
  if (!current || current.messages.length > 0 || !sameTarget) {
    chat.newSession(target);
  }
  void refreshAiStatus();
  nextTick(() => nextTick(() => inputRef.value?.focus()));
}

/** 收起浮窗：× 按钮专用（不能用 toggleFloat，它为了防重复事件永远是打开） */
function closeFloatPanel() {
  if (isFloat.value) ui.aiExpanded = false;
}

function selectModel(id: string) {
  const model = modelOptions.value.find((item) => item.id === id);
  if (!model?.available) return;
  ui.setAiModel(id);
  modelOpen.value = false;
}

/* ---- 写作助手（总结 / 续写 / 翻译）：并入同一面板，不再单独开弹窗 ---- */
type WritingTask = 'summarize' | 'continue' | 'translate';

const WRITING_TASKS: { value: WritingTask; label: string }[] = [
  { value: 'summarize', label: '总结全文' },
  { value: 'continue', label: '续写扩展' },
  { value: 'translate', label: '翻译全文' },
];

const WRITING_LANGUAGES = ['英语', '日语', '韩语', '法语', '德语', '俄语', '西班牙语', '繁体中文'];

/** 当前文档正文（写作助手的输入） */
const docContent = computed(() => {
  const id = effectivePageId.value;
  if (!id) return '';
  return wiki.getPage(id)?.content ?? '';
});

const docTitle = computed(() => {
  const id = effectivePageId.value;
  return id ? wiki.getPage(id)?.title ?? '' : '';
});

const canUseWriting = computed(
  () => isSuperAgent.value && effectiveContext.value === 'document' && Boolean(docContent.value.trim())
);

function toggleWriting() {
  writingOpen.value = !writingOpen.value;
  if (writingOpen.value) {
    sessionsOpen.value = false;
    mountOpen.value = false;
    modelOpen.value = false;
    pickerOpen.value = false;
    void refreshAiStatus();
  }
}

/** 写作任务同样走对话流：提问 → 流式回答，结果可引用、可继续追问 */
async function runWriting(task: WritingTask) {
  if (writingRunning.value || streaming.value) return;
  if (!canUseWriting.value) return;
  const label = WRITING_TASKS.find((t) => t.value === task)?.label ?? '';
  const extra =
    task === 'translate' ? `，目标语言：${writingLang.value}。请保留 Markdown 结构` : '';
  const question = `请对当前文档《${docTitle.value}》执行「${label}」${extra}。`;
  writingRunning.value = true;
  try {
    input.value = question;
    writingOpen.value = false;
    await send();
  } finally {
    writingRunning.value = false;
  }
}

function collapseInline() {
  if (streaming.value) return;
  if (messages.value.length > 0) return;
  modelOpen.value = false;
  sessionsOpen.value = false;
  mountOpen.value = false;
  pickerOpen.value = false;
  ui.aiInlineFocused = false;
  inputRef.value?.blur();
}

function canCollapseOnOutsideClick() {
  return (
    !isFloat.value &&
    inlineExpanded.value &&
    !streaming.value &&
    messages.value.length === 0
  );
}

/**
 * 本次点击是否落在某个弹层「自己的区域」之外。
 * 每个弹层（含触发按钮）都有自己的 wrapper：点 wrapper 之外的任何地方——包括面板内
 * 的其它区域——都应当把它关掉，而不是只有点面板外部才关（用户不必去找 ✕）。
 */
function clickedOutside(target: EventTarget | null, ...selectors: string[]): boolean {
  const el = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
  if (!el) return true;
  return !selectors.some((selector) => el.closest(selector));
}

/** 关掉所有弹层（点外部 / Esc 共用） */
function closeAllPopovers() {
  modelOpen.value = false;
  agentOpen.value = false;
  sessionsOpen.value = false;
  mountOpen.value = false;
  writingOpen.value = false;
  if (pickerOpen.value) closeDocPicker();
}

function anyPopoverOpen(): boolean {
  return modelOpen.value || agentOpen.value || sessionsOpen.value || mountOpen.value || writingOpen.value || pickerOpen.value;
}

function onDocumentPointerDown(e: PointerEvent) {
  const target = e.target as Node;

  // 各自判外：点这个弹层自己的 wrapper 之外就关，不再要求点到面板外
  if (sessionsOpen.value && clickedOutside(e.target, '.ai-panel__sessions-wrap')) sessionsOpen.value = false;
  if (modelOpen.value && clickedOutside(e.target, '.ai-panel__model-wrap:not(.ai-panel__agent-wrap)')) modelOpen.value = false;
  if (agentOpen.value && clickedOutside(e.target, '.ai-panel__agent-wrap')) agentOpen.value = false;
  if (mountOpen.value && clickedOutside(e.target, '.ai-panel__mount-wrap')) mountOpen.value = false;
  if (writingOpen.value && clickedOutside(e.target, '.ai-panel__writing-wrap')) writingOpen.value = false;
  // 挂载文档卡片：卡片本体或输入框里的 ＋（触发按钮）都算内部，避免点 ＋ 先关又开
  if (pickerOpen.value && clickedOutside(e.target, '.ai-panel__picker', '.ai-panel__attach')) closeDocPicker();

  const root = panelRef.value;
  if (!root || root.contains(target)) return;

  if (canCollapseOnOutsideClick()) {
    collapseInline();
  }
}

function resumePendingAgent() {
  const pending = chat.messages.find((m) => m.agentRun?.status === 'running');
  if (pending && chat.userId && chat.activeSessionId) {
    void attachAgent(chat.userId, chat.activeSessionId, pending.id, true);
  } else if (!abortRef.value) {
    streaming.value = false;
  }
}

watch(() => chat.messagesRevision, () => {
  if (!abortRef.value) streaming.value = chat.messages.some((m) => m.agentRun?.status === 'running');
});

/**
 * 输入框高度跟内容走：空的时候一行高，敲字往上长（到 9rem 停）。
 * 固定两行时，窄浮窗里会出现「文字在上、＋/发送在下」的错位观感。
 */
const INPUT_MAX_PX = 144;
function autoGrowInput() {
  const el = inputRef.value;
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, INPUT_MAX_PX)}px`;
}

/**
 * 窄屏（手机）：整页模式左侧会话栏是隐藏的，
 * 工具条上要补回「新建 / 历史」，否则手机上没法开新对话、翻历史。
 */
const narrowViewport = ref(false);
let narrowMq: MediaQueryList | null = null;
function syncNarrow(event?: MediaQueryListEvent) {
  narrowViewport.value = event ? event.matches : !!narrowMq?.matches;
}

onMounted(() => {
  narrowMq = window.matchMedia('(max-width: 720px)');
  syncNarrow();
  narrowMq.addEventListener('change', syncNarrow);
  nextTick(autoGrowInput);
  window.addEventListener('iwiki-agent-reader-released', resumePendingAgent);
  const pending = chat.messages.find((m) => m.agentRun?.status === 'running');
  if (pending && chat.userId && chat.activeSessionId) void attachAgent(chat.userId, chat.activeSessionId, pending.id, true);
  if (chat.loaded) {
    input.value = chat.draft;
    try {
      ensureSessionReady();
    } catch (e) {
      // localStorage 会话损坏时自愈：重置会话存储，保证输入框可用
      console.error('[AiChatPanel] 会话初始化失败，已重置会话存储:', e);
      try {
        chat.newSession(defaultMount());
      } catch {
        /* 彻底失败也不阻塞输入框渲染 */
      }
    }
  }
  void refreshAiStatus();
  // 需求12：面板挂载时补发一次待取消意图，并监听浏览器恢复联网
  window.addEventListener('online', onNetworkOnline);
  void chat.flushPendingCancels();
  /*
   * 用 pointerdown 而不是 mousedown：浮窗拖动把手在自己的 pointerdown 里 preventDefault()，
   * 浏览器随后不会补发 mousedown —— 用 mousedown 的话「点把手」永远关不掉弹层。
   */
  document.addEventListener('pointerdown', onDocumentPointerDown, true);
  document.addEventListener('keydown', onGlobalKeydown);
});

onUnmounted(() => {
  narrowMq?.removeEventListener('change', syncNarrow);
  narrowMq = null;
  window.removeEventListener('iwiki-agent-reader-released', resumePendingAgent);
  window.removeEventListener('online', onNetworkOnline);
  abortRef.value?.abort();
  if (progressTimer !== null) { window.clearInterval(progressTimer); progressTimer = null; }
  document.removeEventListener('pointerdown', onDocumentPointerDown, true);
  document.removeEventListener('keydown', onGlobalKeydown);
  if (streamRenderTimer !== null) {
    window.clearTimeout(streamRenderTimer);
    streamRenderTimer = null;
  }
  cancelAnimationFrame(scrollRaf);
});
defineExpose({ open: openFloatPanel });
</script>

<template>
  <button
    v-if="showFloatTrigger"
    type="button"
    class="ai-float-trigger"
    aria-label="打开 AI 问答"
    data-onboarding-target="ai-float"
    :style="floatPosStyle"
    @pointerdown="onTriggerPointerDown"
    @click="onTriggerClick"
  >
    <span class="ai-float-trigger__icon" aria-hidden="true">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75">
        <path d="M12 3a7 7 0 0 1 7 7c0 2.5-1.2 4.7-3 6.1V19l-3.5-2.1A7 7 0 1 1 12 3z"/>
      </svg>
    </span>
    <span class="ai-float-trigger__label">AI 助手</span>
  </button>

  <!-- 右缘 24px 图钉形态：贴边常驻，点击展开 -->
  <button
    v-if="showPin"
    type="button"
    class="ai-pin"
    aria-label="打开 AI 问答"
    data-onboarding-target="ai-float"
    title="AI 问答（⌘/Ctrl+J）· 双击切换图钉/悬浮"
    @click="toggleFloat"
    @dblclick="ui.setAiPinned(false)"
  >
    <span class="ai-pin__icon" aria-hidden="true">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75">
        <path d="M12 3a7 7 0 0 1 7 7c0 2.5-1.2 4.7-3 6.1V19l-3.5-2.1A7 7 0 1 1 12 3z"/>
      </svg>
    </span>
    <span class="ai-pin__label">AI 问答</span>
  </button>

  <section
    v-else-if="showPanel"
    ref="panelRef"
    class="ai-panel"
    :style="[
      isFloat ? { '--ai-float-w': `${ui.aiFloatWidth}px`, '--ai-float-h': `${ui.aiFloatHeight}px` } : undefined,
      floatPosStyle,
    ]"
    :class="{
      'iwiki-surface': isFloat,
      'ai-panel--inline': !isFloat,
      'ai-panel--inline-compact': !isFloat && !inlineExpanded,
      'ai-panel--inline-expanded': !isFloat && inlineExpanded,
      'ai-panel--hero': isHero,
      'ai-panel--hero-chatting': heroChatting,
      'ai-panel--float': isFloat,
      'ai-panel--page': isPage,
      'ai-panel--chatting': showHistory,
    }"
  >
    <button
      v-if="!isFloat && !inlineExpanded"
      type="button"
      class="ai-panel__compact"
      :class="{ 'ai-panel__compact--hero': isHero }"
      @click="activateInline"
    >
      <span class="ai-panel__compact-icon" aria-hidden="true">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75">
          <path d="M12 3a7 7 0 0 1 7 7c0 2.5-1.2 4.7-3 6.1V19l-3.5-2.1A7 7 0 1 1 12 3z"/>
        </svg>
      </span>
      <span class="ai-panel__compact-text">{{ placeholder }}</span>
      <span class="ai-panel__compact-hint">点击开始对话</span>
    </button>

    <template v-else>
      <!-- 八向缩放手柄：四边 + 四角，透明抓取区（悬停出对应的缩放光标，不画可见把手） -->
      <template v-if="isFloat">
        <div
          v-for="edge in FLOAT_RESIZE_EDGES"
          :key="edge"
          class="ai-panel__rz"
          :class="`ai-panel__rz--${edge}`"
          :data-edge="edge"
          aria-hidden="true"
          @mousedown="onResizeStart($event, edge)"
        />
      </template>
      <div class="ai-panel__toolbar">
        <div class="ai-panel__head">
          <button
            v-if="isFloat"
            type="button"
            class="ai-panel__drag"
            aria-label="拖动移动面板"
            title="按住拖动移动面板 · 双击回到底部"
            @pointerdown.stop="onDragHandleDown"
            @dblclick="onDragHandleDblClick"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <circle cx="9" cy="7" r="1.5"/><circle cx="15" cy="7" r="1.5"/>
              <circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/>
              <circle cx="9" cy="17" r="1.5"/><circle cx="15" cy="17" r="1.5"/>
            </svg>
          </button>
          <div class="ai-panel__head-left">
            <div class="ai-panel__brand">
              <span class="ai-panel__brand-icon" aria-hidden="true">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M12 3a7 7 0 0 1 7 7c0 2.5-1.2 4.7-3 6.1V19l-3.5-2.1A7 7 0 1 1 12 3z"/>
                </svg>
              </span>
              <span class="ai-panel__title">{{ isPage ? pageTitle : 'AI 问答' }}</span>
            </div>
          </div>

          <!-- 右侧：模型 / Agent 是一组「设置」，窗口按钮（整页打开、关闭）自成一组 -->
          <div class="ai-panel__head-right">
            <div v-if="agentActive" class="ai-panel__model-wrap ai-panel__agent-wrap">
              <button
                type="button"
                class="ai-panel__model-btn ai-panel__agent-btn"
                :aria-expanded="agentOpen"
                :title="`当前为${currentAgent.label}，点击切换`"
                @click="agentOpen = !agentOpen; modelOpen = false; writingOpen = false"
              >
                <span class="ai-panel__model-label">{{ currentAgent.label }}</span>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
              </button>
              <div v-if="agentOpen" class="ai-panel__model-menu ai-panel__agent-menu">
                <button
                  v-for="agent in aiAgents"
                  :key="agent.id"
                  type="button"
                  class="ai-panel__model-item"
                  :class="{ 'ai-panel__model-item--active': selectedAgent === agent.id }"
                  @click="selectAgent(agent.id)"
                >{{ agent.label }}</button>
              </div>
            </div>
            <div v-if="modelOptions.length > 0" class="ai-panel__model-wrap">
              <button
                type="button"
                class="ai-panel__model-btn"
                :aria-expanded="modelOpen"
                :disabled="modelOptions.length <= 1"
                @click="modelOptions.length > 1 && (modelOpen = !modelOpen, writingOpen = false, agentOpen = false)"
              >
                <span class="ai-panel__model-label" :title="currentModelLabel">{{ currentModelLabel }}</span>
                <svg
                  v-if="modelOptions.length > 1"
                  class="ai-panel__model-chevron"
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  aria-hidden="true"
                >
                  <path d="M6 9l6 6 6-6"/>
                </svg>
              </button>
              <div v-if="modelOpen && modelOptions.length > 1" class="ai-panel__model-menu">
                <button
                  v-for="m in modelOptions"
                  :key="m.id"
                  type="button"
                  class="ai-panel__model-item"
                  :class="{ 'ai-panel__model-item--active': ui.aiModel === m.id }"
                  :disabled="!m.available"
                  @click="selectModel(m.id)"
                >
                  {{ m.label }}<span v-if="!m.available">（当前不可用）</span>
                </button>
              </div>
            </div>

            <button
              v-if="agentEnabled"
              type="button"
              class="ai-panel__tool-btn"
              :class="{ 'ai-panel__tool-btn--on': ui.agentMode }"
              :title="ui.agentMode ? 'Agent 工具模式：开启（多步检索 · 可写笔记 · 全程可见）' : 'Agent 工具模式：关闭'"
              :aria-pressed="ui.agentMode"
              @click="ui.setAgentMode(!ui.agentMode)"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true">
                <path d="M12 2v4M12 18v4M2 12h4M18 12h4M5 5l2.8 2.8M16.2 16.2 19 19M19 5l-2.8 2.8M7.8 16.2 5 19" />
                <circle cx="12" cy="12" r="3.2" />
              </svg>
              Agent
            </button>

            <span v-if="isFloat || !isPage" class="ai-panel__head-sep" aria-hidden="true"></span>

            <!-- 窗口按钮：先「整页打开」，再「关闭」（叉号在最右） -->
            <button
              v-if="!isPage"
              type="button"
              class="ai-panel__expand"
              title="在整页中打开（新页面只显示 AI 对话）"
              aria-label="整页打开 AI 对话"
              @click="openAiPage"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>
              </svg>
            </button>
            <button
              v-if="isFloat"
              type="button"
              class="ai-panel__minimize"
              aria-label="收起 AI 问答"
              @click="closeFloatPanel"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M6 6l12 12M18 6L6 18"/>
              </svg>
            </button>
            <button
              v-else-if="!isFloat && !isPage && messages.length === 0"
              type="button"
              class="ai-panel__minimize"
              aria-label="收起"
              @click="collapseInline"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M6 6l12 12M18 6L6 18"/>
              </svg>
            </button>
          </div>
        </div>

        <div class="ai-panel__mount">
          <!-- 左：会话动作（新建 / 历史 / 写作） -->
          <div class="ai-panel__tools">
            <button
              v-if="!isPage || narrowViewport"
              type="button"
              class="ai-panel__tool-btn ai-panel__tool-btn--primary"
              :disabled="streaming"
              title="新建对话"
              @click="createNewChat"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                <path d="M12 5v14M5 12h14"/>
              </svg>
              新建
            </button>
          <div class="ai-panel__sessions-wrap">
              <button
                v-if="!isPage || narrowViewport"
                type="button"
                class="ai-panel__tool-btn"
                :aria-expanded="sessionsOpen"
                title="历史对话"
                @click="sessionsOpen = !sessionsOpen; mountOpen = false; modelOpen = false; writingOpen = false"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true">
                  <circle cx="12" cy="12" r="8.25"/>
                  <path d="M12 7.5V12l3 1.8"/>
                </svg>
                历史
                <svg class="ai-panel__tool-caret" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <path d="M6 9l6 6 6-6"/>
                </svg>
              </button>
            <div v-if="sessionsOpen" class="ai-panel__sessions-menu">
                <button
                  type="button"
                  class="ai-panel__session-new"
                  :disabled="streaming"
                  @click="createNewChat"
                >
                  + 新建对话
                </button>
              <div class="ai-panel__session-list">
                <div
                    v-for="s in chat.sessionList"
                    :key="s.id"
                    class="ai-panel__session-item"
                    :class="{
                      'ai-panel__session-item--active': s.id === chat.activeSessionId,
                      // 正在生成的会话不去灰显：它是用户最需要看到的那条
                      'ai-panel__session-item--disabled': streaming && !sessionRunning(s),
                      'ai-panel__session-item--running': sessionRunning(s),
                    }"
                    role="button"
                    tabindex="0"
                    @click="!streaming && switchToSession(s.id)"
                    @keydown.enter.prevent="!streaming && switchToSession(s.id)"
                  >
                    <span class="ai-panel__session-title">{{ s.title }}</span>
                    <span
                      v-if="sessionRunning(s)"
                      class="ai-panel__session-live"
                      title="正在生成回答"
                    >
                      <span class="ai-panel__session-live-dot" aria-hidden="true" />
                      生成中
                    </span>
                    <button
                      type="button"
                      class="ai-panel__session-del"
                      title="删除"
                      aria-label="删除对话"
                      :disabled="streaming"
                      @click="removeSession(s.id, $event)"
                    >
                      ×
                    </button>
                  </div>
                </div>
              </div>
            </div>

          <div v-if="canUseWriting" class="ai-panel__writing-wrap">
              <button
                type="button"
                class="ai-panel__tool-btn"
                :class="{ 'ai-panel__tool-btn--on': writingOpen }"
                :aria-expanded="writingOpen"
                title="写作助手"
                @click="toggleWriting"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true">
                  <path d="M4 20h4L19 9l-4-4L4 16v4z"/>
                  <path d="M14.5 5.5l4 4"/>
                </svg>
                写作
                <svg class="ai-panel__tool-caret" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <path d="M6 9l6 6 6-6"/>
                </svg>
              </button>
            <div v-if="writingOpen" class="ai-panel__writing-menu">
                <p class="ai-panel__writing-title">对《{{ docTitle }}》执行</p>
                <button
                  v-for="t in WRITING_TASKS"
                  :key="t.value"
                  type="button"
                  class="ai-panel__writing-item"
                  :disabled="writingRunning || streaming"
                  @click="runWriting(t.value)"
                >
                  {{ t.label }}
                </button>
              <div class="ai-panel__writing-lang">
                  <span>目标语言</span>
                  <select v-model="writingLang" :disabled="writingRunning || streaming">
                    <option v-for="lang in WRITING_LANGUAGES" :key="lang" :value="lang">{{ lang }}</option>
                  </select>
                </div>
              </div>
            </div>

          </div>

          <!-- 右：检索范围（挂载 / 全网） -->
          <div class="ai-panel__scope">
            <div v-if="!agentActive || isSuperAgent" class="ai-panel__mount-wrap">
            <button
              type="button"
              class="ai-panel__mount-btn"
              :aria-expanded="mountOpen"
              title="挂载范围：决定 AI 检索哪些文档"
              @click="mountOpen = !mountOpen; sessionsOpen = false; modelOpen = false; writingOpen = false"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                <path d="M20 11.5 12.3 19.2a4.6 4.6 0 0 1-6.5-6.5l8-8a3.1 3.1 0 0 1 4.4 4.4l-8 8a1.6 1.6 0 0 1-2.2-2.2l7.4-7.4"/>
              </svg>
              <span class="ai-panel__mount-value">{{ mountLabel }}</span>
              <svg class="ai-panel__tool-caret" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                <path d="M6 9l6 6 6-6"/>
              </svg>
            </button>
            <div v-if="mountOpen" class="ai-panel__mount-menu">
              <button
                v-for="opt in mountOptions"
                :key="opt.mode"
                type="button"
                class="ai-panel__mount-item"
                :class="{ 'ai-panel__mount-item--active': currentMount.mode === opt.mode }"
                :disabled="opt.disabled"
                @click="applyMountMode(opt.mode)"
              >
                {{ opt.label }}
              </button>
            </div>
            </div>
            <label
              v-if="agentActive && isSuperAgent"
              class="ai-panel__web-toggle"
              :class="{ 'ai-panel__web-toggle--on': webIncluded }"
              title="开启后 Agent 可使用全网搜索工具补充知识库没有的内容"
            >
              <input v-model="webIncluded" type="checkbox" />
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
                <circle cx="12" cy="12" r="8.5"/>
                <path d="M3.5 12h17M12 3.5c2.2 2.3 3.3 5.3 3.3 8.5S14.2 18.2 12 20.5c-2.2-2.3-3.3-5.3-3.3-8.5S9.8 5.8 12 3.5z"/>
              </svg>
              <span>全网</span>
            </label>
          </div>
        </div>

      </div>


      <p v-if="aiAvailable === false" class="ai-panel__warn">
        AI 未配置：请管理员在「平台管理 → AI 问答」填写 DeepSeek API Key，或添加自定义 OpenAI 兼容 / vLLM 端点。
      </p>

      <div class="ai-panel__body" :class="{ 'ai-panel__body--welcome': isPage && !showHistory }">
        <div
          v-if="showHistory"
          ref="historyRef"
          class="ai-panel__history"
          @scroll="onHistoryScroll"
          @wheel="onHistoryWheel"
        >
          <article
            v-for="msg in messages"
            :key="msg.id"
            class="ai-msg"
            :class="`ai-msg--${msg.role}`"
          >
            <div
              class="ai-msg__avatar"
              :class="{ 'ai-msg__avatar--ai': msg.role === 'assistant' }"
              aria-hidden="true"
            >
              <template v-if="msg.role === 'assistant'">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M12 3a7 7 0 0 1 7 7c0 2.5-1.2 4.7-3 6.1V19l-3.5-2.1A7 7 0 1 1 12 3z"/>
                </svg>
              </template>
              <template v-else-if="userAvatarUrl">
                <img :src="userAvatarUrl" :alt="wiki.currentUser.name" class="ai-msg__avatar-img" />
              </template>
              <template v-else>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75">
                  <circle cx="12" cy="8" r="4" />
                  <path d="M5 20c0-3.314 3.134-6 7-6s7 2.686 7 6" />
                </svg>
              </template>
            </div>

            <div class="ai-msg__body">
              <div class="ai-msg__meta">
                <span class="ai-msg__name">{{ msg.role === 'assistant' ? 'AI 助手' : wiki.currentUser.name }}</span>
              </div>

              <div
                v-if="msg.thinking"
                class="ai-msg__thinking"
                :class="{ 'ai-msg__thinking--live': msg.streaming && !msg.content.trim() }"
              >
                <button type="button" class="ai-msg__thinking-toggle" @click="toggleThinking(msg)">
                  <span>{{ thinkingLabel(msg) }}</span>
                  <svg
                    class="ai-msg__thinking-chevron"
                    :class="{ 'ai-msg__thinking-chevron--open': isThinkingExpanded(msg) }"
                    width="12"
                    height="12"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    aria-hidden="true"
                  >
                    <path d="M6 9l6 6 6-6"/>
                  </svg>
                </button>
                <div v-if="isThinkingExpanded(msg)" class="ai-msg__thinking-body">
                  <span class="ai-msg__thinking-text">{{ msg.thinking }}</span>
                  <span v-if="msg.streaming && !msg.content.trim()" class="ai-msg__cursor" aria-hidden="true" />
                </div>
              </div>

              <!-- 检索过程：让用户看到在搜什么、读了哪些文档 -->
              <div v-if="msg.retrieval" class="ai-msg__retrieval">
                <p class="ai-msg__retrieval-line">
                  <span class="ai-msg__retrieval-icon" aria-hidden="true">⌕</span>
                  {{ msg.retrievalRunning ? '正在检索知识库' : '已检索知识库' }}：{{ msg.retrieval.query }}
                </p>
                <p v-if="msg.retrieval.documents.length" class="ai-msg__retrieval-docs">
                  {{ msg.retrievalRunning ? '读取文档' : '已读取' }}：
                  <button
                    v-for="doc in msg.retrieval.documents"
                    :key="doc.pageId"
                    type="button"
                    class="ai-msg__retrieval-doc"
                    @click="openCitation(doc.spaceId, doc.pageId)"
                  >《{{ doc.title }}》</button>
                </p>
                <p v-else class="ai-msg__retrieval-docs ai-msg__retrieval-docs--empty">
                  没有命中相关文档，将基于通用知识回答
                </p>
              </div>

              <!-- Agent 过程步骤卡片（旁白 / 工具调用）：思考块与正文之间 -->
              <div v-if="hasDelegateSteps(msg)" class="ai-msg__steps-toolbar">
                <button
                  type="button"
                  class="ai-msg__steps-toggle"
                  :aria-expanded="!isAgentStepsCollapsed(msg)"
                  @click="toggleAgentSteps(msg)"
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" :class="{ 'is-collapsed': isAgentStepsCollapsed(msg) }" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
                  <span>子代理调用</span>
                  <span class="ai-msg__steps-progress">{{ delegateStepStats(msg).returned }}/{{ delegateStepStats(msg).total }} 已返回</span>
                  <span class="ai-msg__steps-action">{{ isAgentStepsCollapsed(msg) ? '展开全部子代理' : '折叠全部子代理' }}</span>
                </button>
              </div>
              <div v-if="msg.agentSteps?.length && !isAgentStepsCollapsed(msg)" class="ai-msg__steps">
                <ToolCallCard
                  v-for="step in msg.agentSteps"
                  :key="step.id"
                  :step="step"
                  @open="openCitation"
                  @edit="(spaceId, pageId) => router.push({ name: 'page-edit', params: { spaceId, pageId } })"
                  @open-url="openUrl"
                  @retry="retryStep"
                />
              </div>

              <div v-if="msg.content || msg.images?.length || (msg.streaming && msg.role === 'assistant')" class="ai-msg__bubble">
                <!-- 用户消息附带的图片：缩略图，点击新窗口看原图 -->
                <div v-if="msg.images?.length" class="ai-msg__images">
                  <button
                    v-for="img in msg.images"
                    :key="img.url"
                    type="button"
                    class="ai-msg__image"
                    :title="img.name ? `${img.name}（点击看原图）` : '点击看原图'"
                    @click="openUrl(img.url)"
                  >
                    <img :src="img.url" :alt="img.alt || img.name || '上传的图片'" loading="lazy" />
                  </button>
                </div>
                <SlMarkdownView
                  v-if="msg.role === 'assistant'"
                  :content="!msg.agentRun && msg.streaming && streaming ? streamingDisplay || msg.content : msg.content"
                  class="ai-msg__markdown"
                />
                <span v-else-if="msg.content" class="ai-msg__text">{{ msg.content }}</span>
                <span
                  v-if="msg.role === 'assistant' && msg.streaming && streaming && stageText"
                  class="ai-msg__stage"
                >{{ stageText }}</span>
                <span v-if="msg.streaming" class="ai-msg__cursor" aria-hidden="true" />
              </div>

              <div v-if="msg.citations?.length && !msg.streaming" class="ai-msg__citations">
                <span class="ai-msg__cite-label">引用来源</span>
                <div class="ai-msg__cite-list">
                  <button
                    v-for="c in msg.citations"
                    :key="c.pageId"
                    type="button"
                    class="ai-msg__cite"
                    @click="openCitation(c.spaceId, c.pageId, c.pageNo)"
                  >
                    <span class="ai-msg__cite-title">{{ c.title }}<em v-if="c.sourceType === 'file' && c.pageNo" class="ai-msg__cite-page">{{ c.pageCount && c.pageCount > 1 ? `第 ${c.pageNo}/${c.pageCount} 页` : '文件内容' }}</em></span>
                    <span class="ai-msg__cite-excerpt">{{ c.excerpt }}</span>
                  </button>
                </div>
              </div>

              <button v-if="canOfferWebFollowup(msg)" type="button" class="ai-panel__prompt-chip" :disabled="streaming" @click="continueWithWeb(msg)">
                要不要联网搜一下？
              </button>

              <!-- AI 笔记 -->
              <div v-if="msg.notes?.length && !msg.streaming" class="ai-msg__citations">
                <span class="ai-msg__cite-label">AI 笔记</span>
                <div class="ai-msg__cite-list">
                  <button
                    v-for="n in msg.notes"
                    :key="n.pageId"
                    type="button"
                    class="ai-msg__cite ai-msg__cite--note"
                    @click="openCitation(n.spaceId, n.pageId)"
                  >
                    <span class="ai-msg__cite-title">《{{ n.title }}》</span>
                    <span class="ai-msg__cite-excerpt">已创建 → {{ n.spaceName }}</span>
                  </button>
                </div>
              </div>

              <!-- Agent 来源：知识库 / 网络分组 -->
              <div
                v-if="(msg.kbCitations?.length || msg.webCitations?.length) && !msg.streaming"
                class="ai-msg__citations"
              >
                <template v-if="msg.kbCitations?.length">
                  <span class="ai-msg__cite-label">知识库来源</span>
                  <div class="ai-msg__cite-list">
                    <button
                      v-for="c in msg.kbCitations"
                      :key="`kb-${c.pageId}`"
                      type="button"
                      class="ai-msg__cite"
                      @click="openCitation(c.spaceId, c.pageId)"
                    >
                      <span class="ai-msg__cite-title">{{ c.title }}</span>
                      <span class="ai-msg__cite-excerpt">{{ c.excerpt }}</span>
                    </button>
                  </div>
                </template>
                <template v-if="msg.webCitations?.length">
                  <span class="ai-msg__cite-label ai-msg__cite-label--gap">网络来源</span>
                  <div class="ai-msg__cite-list">
                    <button
                      v-for="w in msg.webCitations"
                      :key="`web-${w.url}`"
                      type="button"
                      class="ai-msg__cite"
                      @click="openUrl(w.url)"
                    >
                      <span class="ai-msg__cite-title">{{ w.title }} ↗</span>
                      <span class="ai-msg__cite-excerpt">{{ w.snippet }}</span>
                    </button>
                  </div>
                </template>
              </div>
            </div>
          </article>
        </div>

        <!-- 空会话欢迎区：浮窗走紧凑版，整页模式走「大标题 + 示例卡片」版 -->
        <div v-else-if="isFloat || isPage" class="ai-panel__greet" :class="{ 'ai-panel__greet--page': isPage }">
          <template v-if="isPage">
            <span class="ai-panel__greet-glyph" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
                <path d="M12 3a7 7 0 0 1 7 7c0 2.5-1.2 4.7-3 6.1V19l-3.5-2.1A7 7 0 1 1 12 3z" />
              </svg>
            </span>
            <p class="ai-panel__greet-title">有什么可以帮你？</p>
            <p class="ai-panel__greet-text">{{ welcomeText }}</p>
            <div class="ai-panel__suggestions">
              <button
                v-for="q in examplePrompts"
                :key="q"
                type="button"
                class="ai-panel__suggestion"
                @click="applyPrompt(q)"
              >
                <span class="ai-panel__suggestion-text">{{ q }}</span>
                <svg class="ai-panel__suggestion-arrow" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M7 17 17 7M9 7h8v8" />
                </svg>
              </button>
            </div>
          </template>
          <template v-else>
            <p class="ai-panel__greet-text">{{ welcomeText }}</p>
            <div class="ai-panel__prompts-list">
              <button
                v-for="q in examplePrompts"
                :key="q"
                type="button"
                class="ai-panel__prompt-chip"
                @click="applyPrompt(q)"
              >
                {{ q }}
              </button>
            </div>
          </template>
        </div>

        <form
          class="ai-panel__composer"
          :class="{ 'ai-panel__composer--solo': isHero && !heroChatting }"
          @submit.prevent="send"
        >
          <div v-if="isHero && !heroChatting" class="ai-panel__hero-intro">
            <p class="ai-panel__hero-title">有什么可以帮你？</p>
            <p class="ai-panel__hero-desc">{{ welcomeText }}</p>
          </div>

      <div v-if="pickerOpen" class="ai-panel__picker">
        <div class="ai-panel__picker-head">
          <span class="ai-panel__picker-title">挂载文档</span>
          <button
            v-if="effectivePageId && !currentDocAttached"
            type="button"
            class="ai-panel__picker-quick"
            title="把当前打开的文档挂成附件"
            @click="attachCurrentDoc"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
              <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/>
              <path d="M14 3v5h5"/>
            </svg>
            当前文档
          </button>
          <button
            type="button"
            class="ai-panel__picker-quick ai-panel__picker-quick--file"
            title="上传本地文件（txt / md / csv 等纯文本，内容随提问一起给 AI）"
            @click="pickLocalDocs"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14"/>
            </svg>
            本地文件
          </button>
          <button
            type="button"
            class="ai-panel__picker-quick ai-panel__picker-quick--file"
            title="上传图片（多模态：AI 直接看图回答；也可在输入框粘贴截图或拖入图片）"
            @click="pickImages"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
              <rect x="3" y="4.5" width="18" height="15" rx="2"/>
              <circle cx="8.5" cy="9.5" r="1.6"/>
              <path d="M21 16 16 11 6 20"/>
            </svg>
            图片
          </button>
          <button
            type="button"
            class="ai-panel__picker-close"
            aria-label="收起挂载面板"
            title="收起"
            @click="closeDocPicker"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18"/>
            </svg>
          </button>
        </div>
        <input
          ref="localDocsInput"
          class="ai-panel__picker-file"
          type="file"
          multiple
          accept=".txt,.md,.markdown,.csv,.json,.log,.yml,.yaml,.xml,.html,.ts,.js,.vue,.py,.java,.go,.sql,text/*"
          @change="onLocalDocsPicked"
        />
        <input
          ref="imageInput"
          class="ai-panel__picker-file"
          type="file"
          multiple
          accept="image/*"
          @change="onImagesPicked"
        />
        <input
          v-model="pickerQuery"
          class="ai-panel__picker-search"
          type="search"
          placeholder="搜索知识库文档…"
          @keydown.esc="closeDocPicker"
        />
        <div class="ai-panel__picker-list">
          <button
            v-for="p in pickerPages"
            :key="p.id"
            type="button"
            class="ai-panel__picker-item"
            :class="{ 'ai-panel__picker-item--on': isPageMounted(p.id) }"
            @click="togglePickerPage(p.id)"
          >
            <span>{{ p.title }}</span>
            <span class="ai-panel__picker-space">{{ 'spaceName' in p ? p.spaceName : '' }}</span>
            <span class="ai-panel__picker-check">{{ isPageMounted(p.id) ? '✓' : '+' }}</span>
          </button>
          <p v-if="pickerLoading" class="ai-panel__picker-empty">搜索中…</p>
          <p v-else-if="!pickerPages.length" class="ai-panel__picker-empty">没有可挂载的文档</p>
        </div>
        <p v-if="pickerNote" class="ai-panel__picker-note">{{ pickerNote }}</p>
        <p v-else class="ai-panel__picker-hint">挂载的文档和本地文件会叠加在当前检索范围上，提问时一起给 AI。</p>
      </div>

          <!-- 附件条：挂着的文档 / 本地文件常驻输入框上方，点一下移除 -->
          <div v-if="attachments.length" class="ai-panel__attachments">
            <button
              v-for="a in attachments"
              :key="a.key"
              type="button"
              class="ai-panel__attachment"
              :class="`ai-panel__attachment--${a.kind}`"
              :title="`移除：${a.title}`"
              @click="a.remove()"
            >
              <svg v-if="a.kind === 'doc'" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
                <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/>
                <path d="M14 3v5h5"/>
              </svg>
              <svg v-else width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
                <path d="M20 11.5 12.3 19.2a4.6 4.6 0 0 1-6.5-6.5l8-8a3.1 3.1 0 0 1 4.4 4.4l-8 8a1.6 1.6 0 0 1-2.2-2.2l7.4-7.4"/>
              </svg>
              <span class="ai-panel__attachment-title">{{ a.title }}</span>
              <svg class="ai-panel__attachment-x" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18"/>
              </svg>
            </button>
          </div>

          <!-- 待发图片：上传完就出缩略图，发出后随消息展示 -->
          <div v-if="composerImages.length || imageUploading" class="ai-panel__image-strip">
            <span
              v-for="img in composerImages"
              :key="img.id"
              class="ai-panel__image-chip"
              :title="img.name"
            >
              <img :src="img.url" :alt="img.name" loading="lazy" />
              <button
                type="button"
                class="ai-panel__image-x"
                :aria-label="`移除图片：${img.name}`"
                title="移除"
                @click="removeComposerImage(img.id)"
              >×</button>
            </span>
            <span v-if="imageUploading" class="ai-panel__image-chip ai-panel__image-chip--loading">
              上传中…
            </span>
          </div>

          <div class="ai-panel__input-shell" @dragover.prevent @drop="onComposerDrop">
            <button
              v-if="!agentActive || isSuperAgent"
              type="button"
              class="ai-panel__attach"
              :class="{ 'ai-panel__attach--on': pickerOpen }"
              :aria-expanded="pickerOpen"
              title="挂载文档 / 本地文件 / 图片"
              aria-label="挂载文档、本地文件或图片"
              @click="toggleAttachPanel"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true">
                <path d="M12 5v14M5 12h14"/>
              </svg>
            </button>
            <textarea
              ref="inputRef"
              v-model="input"
              class="ai-panel__textarea"
              :placeholder="placeholder"
              :disabled="streaming"
              rows="1"
              aria-label="向 AI 提问"
              @focus="ui.focusAiInline()"
              @keydown="onComposerKeydown"
              @paste="onComposerPaste"
            />
            <button
              v-if="streaming"
              type="button"
              class="ai-panel__send ai-panel__stop"
              aria-label="停止生成"
              title="停止生成"
              @click="stopGeneration"
            >
              <span class="ai-panel__stop-icon" aria-hidden="true" />
            </button>
            <button
              v-else
              type="submit"
              class="ai-panel__send"
              :disabled="!input.trim() || aiAvailable === false"
              aria-label="发送"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4 20-7z"/>
              </svg>
            </button>
          </div>

          <p v-if="!isHero || heroChatting" class="ai-panel__composer-tip">
            Enter 发送 · Shift+Enter 换行 · 挂载范围决定检索文档
          </p>

          <!-- 用量/速度状态栏（浮窗与整页共用；没有用量数据时不渲染） -->
          <AiUsageBar :messages="messages" />

          <div v-if="isHero && !heroChatting" class="ai-panel__prompts">
            <span class="ai-panel__prompts-label">试试问</span>
            <div class="ai-panel__prompts-list">
              <button
                v-for="q in HERO_PROMPTS"
                :key="q"
                type="button"
                class="ai-panel__prompt-chip"
                @click="applyPrompt(q)"
              >
                {{ q }}
              </button>
            </div>
          </div>
        </form>
      </div>
    </template>
  </section>
</template>

<style scoped>
.ai-panel {
  --ai-chat-width: 48rem;
  min-width: 0;
  color: var(--iwiki-fg);
}
.ai-panel--inline {
  overflow: visible;
  width: 100%;
}
.ai-panel--inline-compact {
  padding: 0;
  background: transparent;
  box-shadow: none;
  border: none;
}
.ai-panel--inline-expanded {
  overflow: hidden;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius-lg);
  background: var(--iwiki-card);
  display: flex;
  flex-direction: column;
  max-height: min(40rem, calc(100vh - 8rem));
}
.ai-panel--hero.ai-panel--inline-expanded {
  border: 1px solid var(--iwiki-border-subtle);
  background: var(--iwiki-card);
  box-shadow: none;
}
.ai-panel--hero.ai-panel--hero-chatting {
  min-height: auto;
  height: min(42rem, calc(100dvh - 10rem));
  max-height: min(42rem, calc(100dvh - 10rem));
}
.ai-panel__body {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1;
  overflow: hidden;
}
.ai-panel--float {
  position: fixed;
  right: 1.25rem;
  bottom: 1.25rem;
  width: var(--ai-float-w, 28rem);
  min-width: min(20rem, calc(100vw - 2rem));
  max-width: calc(100vw - 2.5rem);
  height: var(--ai-float-h, 35rem);
  max-height: calc(100vh - 4rem);
  z-index: 90;
  border-radius: 14px;
  box-shadow:
    0 18px 50px -12px rgba(15, 23, 42, 0.22),
    0 4px 16px -4px rgba(15, 23, 42, 0.1);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  animation: ai-float-in 0.25s var(--iwiki-ease);
}
/* 浮窗左缘拖拽手柄 */
/* 八向缩放：只在四边/四角覆盖透明抓取区，靠光标提示可拖拽，不画可见把手 */
.ai-panel__rz { position: absolute; z-index: 55; }
.ai-panel__rz--n { top: 0; left: 10px; right: 10px; height: 6px; cursor: ns-resize; }
.ai-panel__rz--s { bottom: 0; left: 10px; right: 10px; height: 6px; cursor: ns-resize; }
.ai-panel__rz--w { left: 0; top: 10px; bottom: 10px; width: 6px; cursor: ew-resize; }
.ai-panel__rz--e { right: 0; top: 10px; bottom: 10px; width: 6px; cursor: ew-resize; }
.ai-panel__rz--nw { top: 0; left: 0; width: 12px; height: 12px; cursor: nwse-resize; }
.ai-panel__rz--ne { top: 0; right: 0; width: 12px; height: 12px; cursor: nesw-resize; }
.ai-panel__rz--sw { bottom: 0; left: 0; width: 12px; height: 12px; cursor: nesw-resize; }
.ai-panel__rz--se { bottom: 0; right: 0; width: 12px; height: 12px; cursor: nwse-resize; }

/* 全网开关做成和同排一致的胶囊：整块 label 就是开关，选中态变蓝 */
.ai-panel__web-toggle {
  cursor: pointer;
  white-space: nowrap;
  user-select: none;
  transition: border-color 0.15s ease, color 0.15s ease, background 0.15s ease;
}
.ai-panel__web-toggle input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}
.ai-panel__web-toggle--on {
  border-color: color-mix(in srgb, var(--iwiki-primary) 34%, transparent) !important;
  background: color-mix(in srgb, var(--iwiki-primary) 8%, var(--iwiki-card)) !important;
  color: var(--iwiki-primary) !important;
}
.ai-panel__web-toggle:hover {
  border-color: color-mix(in srgb, var(--iwiki-primary) 32%, transparent);
  color: var(--iwiki-primary);
}
.ai-panel__web-toggle:focus-within {
  outline: 2px solid var(--iwiki-primary);
  outline-offset: 2px;
}
/* Agent 步骤卡片容器 */
.ai-msg__steps-toolbar {
  margin: 0.25rem 0 0.125rem;
}
.ai-msg__steps-toggle {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  max-width: 100%;
  padding: 0.1875rem 0.375rem;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--iwiki-text-secondary, #64748b);
  font: inherit;
  font-size: 0.75rem;
  cursor: pointer;
}
.ai-msg__steps-toggle:hover {
  background: color-mix(in srgb, var(--iwiki-muted, #f1f2f4) 70%, transparent);
  color: var(--iwiki-fg);
}
.ai-msg__steps-toggle svg {
  flex: none;
  transition: transform 0.15s ease;
}
.ai-msg__steps-toggle svg.is-collapsed {
  transform: rotate(-90deg);
}
.ai-msg__steps-progress {
  color: var(--iwiki-muted-fg, #94a3b8);
  font-size: 0.6875rem;
}
.ai-msg__steps-action {
  color: var(--iwiki-primary, #3370ff);
  font-size: 0.6875rem;
}
.ai-msg__steps {
  margin: 0.25rem 0 0.5rem;
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  min-width: 0;
}
.ai-msg__cite-label--gap {
  margin-top: 0.5rem;
}
.ai-msg__cite--note {
  border: 1px dashed color-mix(in srgb, var(--iwiki-primary, #4f6ef7) 40%, transparent);
}
.ai-panel--float.ai-panel--chatting {
  height: min(var(--ai-float-h, 40rem), calc(100vh - 5rem));
}
.ai-panel--float .ai-panel__body {
  flex: 1;
  min-height: 0;
}
.ai-panel--float .ai-panel__history {
  height: auto;
  max-height: none;
  flex: 1;
}
@keyframes ai-float-in {
  from { opacity: 0; transform: translateY(12px) scale(0.96); }
  to { opacity: 1; transform: none; }
}

.ai-panel__compact {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  width: 100%;
  padding: 0.75rem 0.875rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius-lg);
  background: var(--iwiki-card);
  cursor: text;
  font-family: inherit;
  text-align: left;
  transition: border-color var(--iwiki-duration) var(--iwiki-ease),
              box-shadow var(--iwiki-duration) var(--iwiki-ease);
}
.ai-panel__compact:hover,
.ai-panel__compact:focus-visible {
  border-color: rgba(59, 130, 246, 0.35);
  box-shadow: 0 0 0 3px var(--iwiki-ring);
  outline: none;
}
.ai-panel__compact-icon {
  display: flex;
  color: var(--iwiki-primary);
  flex-shrink: 0;
}
.ai-panel__compact-text {
  flex: 1;
  font-size: 0.9375rem;
  color: var(--iwiki-muted-fg);
}
.ai-panel__compact-hint {
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
  opacity: 0.8;
  flex-shrink: 0;
}
.ai-panel__compact--hero {
  min-height: 3.75rem;
  padding: 1rem 1.125rem;
  box-shadow: var(--iwiki-shadow-sm);
}
.ai-panel__compact--hero .ai-panel__compact-text {
  font-size: 1rem;
}

.ai-float-trigger {
  position: fixed;
  right: 1.25rem;
  bottom: 1.25rem;
  z-index: 85;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.6875rem 1.125rem 0.6875rem 0.9375rem;
  border: 1px solid rgba(59, 130, 246, 0.18);
  border-radius: 999px;
  background: var(--iwiki-card);
  backdrop-filter: blur(12px);
  box-shadow: 0 8px 28px rgba(59, 130, 246, 0.16);
  color: var(--iwiki-primary);
  font-family: inherit;
  font-size: 0.8125rem;
  font-weight: 600;
  cursor: pointer;
  transition: transform var(--iwiki-duration) var(--iwiki-ease),
              box-shadow var(--iwiki-duration) var(--iwiki-ease);
}
.ai-float-trigger:hover {
  transform: translateY(-1px);
  box-shadow: 0 10px 32px rgba(59, 130, 246, 0.22);
}
.ai-float-trigger__icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 1.75rem;
  height: 1.75rem;
  border-radius: 50%;
  background: var(--iwiki-primary-soft);
}

.ai-panel__toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.375rem 0.75rem;
  padding: 0.625rem 0.875rem;
  border-bottom: 1px solid var(--iwiki-border-subtle);
  background: linear-gradient(to bottom, color-mix(in srgb, var(--iwiki-primary, #4f6ef7) 4%, transparent), transparent);
  background: color-mix(in srgb, var(--iwiki-muted) 45%, var(--iwiki-card));
  flex-shrink: 0;
  position: relative;
  z-index: 2;
}
.ai-panel__head {
  display: flex;
  align-items: center;
  /* 不用 space-between：换行时它会把品牌推到行尾，右组靠自己的 margin-left:auto 靠右 */
  justify-content: flex-start;
  gap: 0.375rem 0.5rem;
  padding: 0;
  flex: 1 1 auto;
  min-width: 0;
  /* 窄浮窗/手机放不下时右组整组换行，而不是把标题压住 */
  flex-wrap: wrap;
}
.ai-panel__head-left {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.375rem 0.5rem;
  min-width: 0;
}
/* 头部右侧：模型/Agent 一组，竖线后面是窗口按钮（整页打开、关闭） */
.ai-panel__head-right {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 0.375rem;
  margin-left: auto;
  min-width: 0;
}
.ai-panel__head-sep {
  width: 1px;
  height: 1rem;
  margin: 0 0.125rem;
  background: var(--iwiki-border-subtle);
}
.ai-panel__brand {
  margin-right: 0.375rem;
  display: flex;
  align-items: center;
  gap: 0.4375rem;
  min-width: 0;
}
.ai-panel__brand-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 1.5rem;
  height: 1.5rem;
  border-radius: 0.375rem;
  background: var(--iwiki-primary-soft);
  color: var(--iwiki-primary);
}
.ai-panel__title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--iwiki-fg);
}
.ai-panel__tool-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
  padding: 0.25rem 0.5rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 999px;
  background: var(--iwiki-muted);
  font-family: inherit;
  font-size: 0.6875rem;
  font-weight: 500;
  color: var(--iwiki-fg-secondary);
  cursor: pointer;
}
.ai-panel__tool-btn:hover {
  border-color: rgba(59, 130, 246, 0.3);
  color: var(--iwiki-primary);
}
.ai-panel__tool-btn--primary {
  background: var(--iwiki-primary-soft);
  border-color: rgba(59, 130, 246, 0.22);
  color: var(--iwiki-primary);
}
.ai-panel__tool-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.ai-panel__sessions-wrap,
.ai-panel__model-wrap,
.ai-panel__writing-wrap,
.ai-panel__mount-wrap {
  position: relative;
  min-width: 0;
  max-width: 100%;
}
.ai-panel__writing-menu {
  position: absolute;
  top: calc(100% + 0.375rem);
  left: 0;
  width: 13rem;
  padding: 0.375rem;
  background: var(--iwiki-card);
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius);
  box-shadow: var(--iwiki-shadow-md);
  z-index: 20;
}
.ai-panel__writing-title {
  margin: 0.125rem 0.25rem 0.375rem;
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ai-panel__writing-item {
  display: block;
  width: 100%;
  padding: 0.4375rem 0.5rem;
  border: none;
  border-radius: var(--iwiki-radius);
  background: transparent;
  font-family: inherit;
  font-size: 0.8125rem;
  color: var(--iwiki-fg);
  text-align: left;
  cursor: pointer;
}
.ai-panel__writing-item:hover:not(:disabled) { background: var(--iwiki-muted); }
.ai-panel__writing-item:disabled { opacity: 0.5; cursor: not-allowed; }
.ai-panel__writing-lang {
  display: flex;
  align-items: center;
  gap: 0.375rem;
  margin-top: 0.25rem;
  padding: 0.375rem 0.5rem 0.25rem;
  border-top: 1px solid var(--iwiki-border-subtle);
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg);
}
.ai-panel__writing-lang select {
  flex: 1;
  min-width: 0;
  padding: 0.1875rem 0.375rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius-sm);
  background: var(--iwiki-card);
  font-family: inherit;
  font-size: 0.6875rem;
  color: var(--iwiki-fg);
}
.ai-panel__tool-btn--on {
  background: var(--iwiki-primary-soft);
  border-color: rgba(59, 130, 246, 0.22);
  color: var(--iwiki-primary);
}
.ai-panel__sessions-menu,
.ai-panel__model-menu,
.ai-panel__mount-menu {
  position: absolute;
  top: calc(100% + 0.375rem);
  left: 0;
  width: 16rem;
  max-width: calc(100vw - 4rem);
  padding: 0.375rem;
  background: var(--iwiki-card);
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius);
  box-shadow: var(--iwiki-shadow-md);
  z-index: 20;
}
.ai-panel__model-menu {
  right: 0;
  left: auto;
  width: 14rem;
}
.ai-panel__agent-menu {
  max-height: min(22rem, 60vh);
  overflow-y: auto;
}
.ai-panel__agent-btn {
  max-width: 12rem;
}
.ai-panel__mount-menu {
  right: 0;
  left: auto;
}
.ai-panel--float .ai-panel__mount-menu {
  left: 0;
  right: auto;
}
.ai-panel__session-new {
  display: block;
  width: 100%;
  margin-bottom: 0.375rem;
  padding: 0.5rem 0.625rem;
  border: 1px dashed rgba(59, 130, 246, 0.35);
  border-radius: var(--iwiki-radius);
  background: var(--iwiki-primary-soft);
  color: var(--iwiki-primary);
  font-family: inherit;
  font-size: 0.8125rem;
  font-weight: 600;
  cursor: pointer;
}
.ai-panel__session-list {
  max-height: 14rem;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.ai-panel__session-item {
  display: flex;
  align-items: center;
  gap: 0.375rem;
  width: 100%;
  padding: 0.5rem 0.5rem 0.5rem 0.625rem;
  border: none;
  background: transparent;
  text-align: left;
  font-family: inherit;
  font-size: 0.8125rem;
  border-radius: var(--iwiki-radius);
  cursor: pointer;
  box-sizing: border-box;
}
.ai-panel__session-item:hover { background: var(--iwiki-muted); }
.ai-panel__session-item--active {
  color: var(--iwiki-primary);
  font-weight: 600;
  background: var(--iwiki-primary-soft);
}
.ai-panel__session-item--disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
/* 正在生成的会话：脉冲圆点 + 「生成中」，别的标签页跑的会话在这里同样可见 */
.ai-panel__session-live {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0 0.25rem;
  color: var(--iwiki-primary);
  font-size: 0.6875rem;
  font-weight: 500;
}
.ai-panel__session-live-dot {
  width: 0.375rem;
  height: 0.375rem;
  border-radius: 50%;
  background: currentColor;
  animation: iwiki-pulse 1.4s ease-in-out infinite;
}
.ai-panel__session-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ai-panel__session-del {
  flex-shrink: 0;
  width: 1.25rem;
  height: 1.25rem;
  border: none;
  border-radius: 0.25rem;
  background: transparent;
  color: var(--iwiki-muted-fg);
  cursor: pointer;
  font-size: 0.875rem;
  line-height: 1;
}
.ai-panel__session-del:hover {
  background: #fee2e2;
  color: #dc2626;
}
.ai-panel__model-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 12rem;
}
.ai-panel__model-btn {
  max-width: 100%;
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.25rem 0.5625rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 999px;
  background: var(--iwiki-muted);
  font-family: inherit;
  font-size: 0.6875rem;
  font-weight: 500;
  color: var(--iwiki-fg-secondary);
  cursor: pointer;
}
.ai-panel__model-btn:disabled {
  cursor: default;
  opacity: 0.92;
}
.ai-panel__model-chevron {
  flex-shrink: 0;
  opacity: 0.7;
}
.ai-panel__model-btn:hover {
  border-color: rgba(59, 130, 246, 0.3);
  color: var(--iwiki-primary);
}
.ai-panel__model-item,
.ai-panel__mount-item {
  display: block;
  width: 100%;
  padding: 0.5rem 0.625rem;
  border: none;
  background: transparent;
  text-align: left;
  font-family: inherit;
  font-size: 0.8125rem;
  border-radius: var(--iwiki-radius);
  cursor: pointer;
}
.ai-panel__model-item:hover,
.ai-panel__mount-item:hover { background: var(--iwiki-muted); }
.ai-panel__model-item--active,
.ai-panel__mount-item--active {
  color: var(--iwiki-primary);
  font-weight: 600;
  background: var(--iwiki-primary-soft);
}
.ai-panel__minimize {
  display: flex;
  padding: 0.25rem;
  border: none;
  background: transparent;
  color: var(--iwiki-muted-fg);
  cursor: pointer;
  border-radius: var(--iwiki-radius);
  flex-shrink: 0;
}
.ai-panel__minimize:hover { background: var(--iwiki-muted); color: var(--iwiki-fg); }
.ai-panel__expand {
  display: flex;
  padding: 0.25rem;
  border: none;
  background: transparent;
  color: var(--iwiki-muted-fg);
  cursor: pointer;
  border-radius: var(--iwiki-radius);
  flex-shrink: 0;
}
.ai-panel__expand:hover { background: var(--iwiki-muted); color: var(--iwiki-fg); }

/* 整页模式：面板不再是浮层，铺满宿主列（对话区高度撑满） */
.ai-panel--page {
  position: static;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  max-width: none;
  max-height: none;
  border-radius: 0;
  box-shadow: none;
  background: transparent;
  animation: none;
  overflow: hidden;
}
/* 整页模式：顶栏做成「会话标题 + 右侧工具」的聊天头，去掉重复品牌名 */
.ai-panel--page .ai-panel__toolbar {
  border-bottom: 1px solid var(--iwiki-border-subtle);
  /* 顶栏和消息区都不铺底色，让整页背景（网格 + 线框图形）从顶到底是一整块 */
  background: transparent;
}
.ai-panel--page .ai-panel__history {
  background: transparent;
}
.ai-panel--page .ai-panel__title {
  font-size: 0.9375rem;
  font-weight: 600;
  letter-spacing: -0.01em;
}
/* 整页输入区：白底 + 圆角 + 浅投影，发送键做成圆形主按钮（对齐主流对话站） */
.ai-panel--page .ai-panel__composer {
  border-top: none;
  background: transparent;
  padding: 0.75rem 1.5rem 1.25rem;
}
.ai-panel--page .ai-panel__input-shell {
  padding: 0.5rem 0.5rem 0.5rem 0.5rem;
  border: 1px solid var(--iwiki-border-subtle, #e6e8ee);
  border-radius: 16px;
  background: var(--iwiki-card, #fff);
  box-shadow: 0 2px 12px -4px rgb(15 23 42 / 8%);
}
.ai-panel--page .ai-panel__input-shell:focus-within {
  border-color: color-mix(in srgb, var(--iwiki-primary) 45%, var(--iwiki-border-subtle));
  box-shadow: 0 4px 18px -6px rgb(51 112 255 / 22%);
}
.ai-panel--page .ai-panel__textarea {
  padding: 0.4375rem 0.5rem;
  font-size: 0.9375rem;
}
.ai-panel--page .ai-panel__send {
  width: 2.125rem;
  height: 2.125rem;
  border-radius: 50%;
}
.ai-panel--page .ai-panel__composer-tip {
  text-align: center;
}
/*
 * 整页新建对话：欢迎区与输入框合成一列居中（对齐主流对话站首屏），
 * 发出第一条消息后这个类消失，输入框自动落回底部。
 */
.ai-panel--page .ai-panel__body--welcome {
  justify-content: center;
}
.ai-panel--page .ai-panel__body--welcome .ai-panel__greet {
  flex: 0 1 auto;
  padding: 0 1.5rem 1.25rem;
}
.ai-panel--page .ai-panel__body--welcome .ai-panel__composer {
  padding: 0 1.5rem 2.5rem;
}
/* 输入框与示例卡片同宽，首屏看起来是一整列 */
.ai-panel--page .ai-panel__body--welcome .ai-panel__composer > * {
  max-width: 40rem;
}

.ai-panel__mount {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.375rem 0.75rem;
  padding: 0;
  min-width: 0;
  max-width: 100%;
  flex-wrap: wrap;
}
/* 第二行工具条分两组：左边会话动作、右边检索范围，窄面板换行时也是整组换行 */
.ai-panel__tools,
.ai-panel__scope {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.375rem;
  min-width: 0;
}
.ai-panel__scope {
  margin-left: auto;
}
/* 同排小胶囊统一尺寸与字重，避免参差不齐 */
.ai-panel__mount :is(.ai-panel__tool-btn, .ai-panel__mount-btn, .ai-panel__web-toggle) {
  display: inline-flex;
  align-items: center;
  gap: 0.3125rem;
  padding: 0.3125rem 0.5625rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 999px;
  background: var(--iwiki-card);
  font-family: inherit;
  font-size: 0.6875rem;
  font-weight: 500;
  line-height: 1.2;
  color: var(--iwiki-fg-secondary);
}
.ai-panel__mount :is(.ai-panel__tool-btn, .ai-panel__mount-btn):hover {
  border-color: color-mix(in srgb, var(--iwiki-primary) 32%, transparent);
  color: var(--iwiki-primary);
}
.ai-panel__tool-caret {
  flex: none;
  opacity: 0.65;
}
.ai-panel__mount-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  max-width: 100%;
  padding: 0.3125rem 0.625rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 999px;
  background: var(--iwiki-card);
  font-family: inherit;
  font-size: 0.6875rem;
  color: var(--iwiki-fg-secondary);
  cursor: pointer;
}
.ai-panel__mount-value {
  max-width: 14rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-panel__picker {
  flex-shrink: 0;
  padding: 0.625rem 0.875rem;
  border-bottom: 1px solid var(--iwiki-border-subtle);
  background: var(--iwiki-card);
  max-height: 12rem;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  min-height: 0;
}
/* 挂载面板头：标题 + 「本地文件」+ 收起（.ai-panel__picker-close） */
.ai-panel__picker-head {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 0.5rem;
}
.ai-panel__picker-title {
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--iwiki-fg);
}
.ai-panel__picker-add {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  margin-left: auto;
  padding: 0.25rem 0.5rem;
  border: 1px solid color-mix(in srgb, var(--iwiki-primary) 28%, var(--iwiki-border-subtle));
  border-radius: 999px;
  background: color-mix(in srgb, var(--iwiki-primary) 6%, var(--iwiki-card));
  color: var(--iwiki-primary);
  font-family: inherit;
  font-size: 0.6875rem;
  font-weight: 500;
  cursor: pointer;
}
.ai-panel__picker-add:hover {
  background: color-mix(in srgb, var(--iwiki-primary) 12%, var(--iwiki-card));
}
.ai-panel__picker-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.5rem;
  height: 1.5rem;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--iwiki-muted-fg, #94a3b8);
  cursor: pointer;
}
.ai-panel__picker-close:hover {
  background: var(--iwiki-muted);
  color: var(--iwiki-fg);
}
.ai-panel__picker-file {
  display: none;
}
.ai-panel__picker-note {
  margin: 0.375rem 0 0;
  font-size: 0.6875rem;
  color: var(--iwiki-primary);
}
.ai-panel__chips--local {
  margin-top: 0.375rem;
}
.ai-panel__chips-label {
  align-self: center;
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg, #94a3b8);
}
.ai-panel__chip--local {
  border-style: dashed;
}

/* ==== 输入框左侧「挂载」＋：和输入框同一套圆角/描边语言，展开时转成 × ==== */
.ai-panel__attach {
  flex: none;
  align-self: flex-end;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.875rem;
  height: 1.875rem;
  margin: 0 0.0625rem 0.0625rem;
  padding: 0;
  border: none;
  border-radius: 50%;
  /* 默认就是输入框里的一枚浅色图标，不额外描边，免得和输入框抢视线 */
  background: transparent;
  color: color-mix(in srgb, var(--iwiki-fg-secondary) 78%, transparent);
  cursor: pointer;
  transition: color 0.16s ease, background 0.16s ease, transform 0.2s ease;
}
.ai-panel__attach:hover {
  background: color-mix(in srgb, var(--iwiki-primary) 9%, transparent);
  color: var(--iwiki-primary);
}
.ai-panel__attach--on {
  transform: rotate(45deg);
  background: color-mix(in srgb, var(--iwiki-primary) 12%, transparent);
  color: var(--iwiki-primary);
}

/* ==== 附件条：挂在输入框正上方，一条条胶囊，点一下移除 ==== */
.ai-panel__attachments {
  display: flex;
  flex-wrap: wrap;
  gap: 0.375rem;
  margin-bottom: 0.4375rem;
}
.ai-panel__attachment {
  display: inline-flex;
  align-items: center;
  gap: 0.3125rem;
  max-width: 16rem;
  padding: 0.25rem 0.5rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 999px;
  background: var(--iwiki-card);
  color: var(--iwiki-fg-secondary);
  font-family: inherit;
  font-size: 0.75rem;
  cursor: pointer;
  transition: border-color 0.15s ease, color 0.15s ease;
}
.ai-panel__attachment:hover {
  border-color: color-mix(in srgb, #d9480f 35%, transparent);
  color: #c92a2a;
}
.ai-panel__attachment--doc:hover {
  border-color: color-mix(in srgb, var(--iwiki-primary) 40%, transparent);
  color: var(--iwiki-primary);
}
.ai-panel__attachment-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ai-panel__attachment-x {
  flex: none;
  opacity: 0.5;
}
.ai-panel__attachment:hover .ai-panel__attachment-x {
  opacity: 1;
}

/* ==== 挂载面板：输入框上方展开，不遮挡输入 ==== */
.ai-panel__picker {
  max-height: min(22rem, 42vh);
  margin-bottom: 0.5rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 14px;
  box-shadow: 0 10px 30px -14px rgb(15 23 42 / 22%);
}
.ai-panel__picker-quick {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.25rem 0.5rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 999px;
  background: var(--iwiki-card);
  color: var(--iwiki-fg-secondary);
  font-family: inherit;
  font-size: 0.6875rem;
  font-weight: 500;
  cursor: pointer;
}
.ai-panel__picker-quick:hover {
  border-color: color-mix(in srgb, var(--iwiki-primary) 34%, transparent);
  color: var(--iwiki-primary);
}
.ai-panel__picker-quick--file {
  color: var(--iwiki-primary);
  border-color: color-mix(in srgb, var(--iwiki-primary) 28%, var(--iwiki-border-subtle));
  background: color-mix(in srgb, var(--iwiki-primary) 6%, var(--iwiki-card));
}
.ai-panel__picker-hint {
  margin: 0.375rem 0 0;
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg, #94a3b8);
}

.ai-panel__picker-search {
  width: 100%;
  padding: 0.375rem 0.625rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 0.5rem;
  font-family: inherit;
  font-size: 0.75rem;
  box-sizing: border-box;
}
.ai-panel__picker-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}
.ai-panel__picker-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  width: 100%;
  padding: 0.375rem 0.5rem;
  border: none;
  border-radius: 0.375rem;
  background: transparent;
  text-align: left;
  font-family: inherit;
  font-size: 0.75rem;
  color: var(--iwiki-fg);
  cursor: pointer;
}
.ai-panel__picker-space {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg);
}
.ai-panel__picker-item:hover { background: var(--iwiki-muted); }
.ai-panel__picker-item--on {
  background: var(--iwiki-primary-soft);
  color: var(--iwiki-primary);
  font-weight: 600;
}
.ai-panel__picker-check {
  flex-shrink: 0;
  opacity: 0.8;
}
.ai-panel__picker-empty {
  margin: 0.5rem 0;
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
  text-align: center;
}
.ai-panel__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.375rem;
}
.ai-panel__chip {
  padding: 0.1875rem 0.5rem;
  border: 1px solid rgba(59, 130, 246, 0.25);
  border-radius: 999px;
  background: var(--iwiki-primary-soft);
  font-family: inherit;
  font-size: 0.6875rem;
  color: var(--iwiki-primary);
  cursor: pointer;
}

.ai-panel__warn {
  margin: 0;
  padding: 0.625rem 1rem;
  font-size: 0.75rem;
  line-height: 1.5;
  color: #92400e;
  background: #fffbeb;
  border-bottom: 1px solid #fde68a;
  flex-shrink: 0;
}
.ai-panel__warn code {
  font-size: 0.6875rem;
  padding: 0.0625rem 0.25rem;
  border-radius: 0.25rem;
  background: rgba(0, 0, 0, 0.06);
}

.ai-panel__history {
  flex: 1 1 auto;
  min-height: 0;
  height: auto;
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  scroll-behavior: auto;
  scrollbar-gutter: stable;
  padding: 1.5rem 1rem;
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
  background: var(--iwiki-card);
}
.ai-msg__markdown :deep(.sl-markdown) {
  font-size: 0.875rem;
}
.ai-msg__markdown :deep(.sl-markdown p:last-child) {
  margin-bottom: 0;
}
.ai-msg__markdown :deep(.sl-markdown pre) {
  margin-bottom: 0.5rem;
  font-size: 0.75rem;
}

.ai-msg {
  display: flex;
  gap: 0.625rem;
  align-items: flex-start;
  width: 100%;
  max-width: var(--ai-chat-width);
  margin-inline: auto;
  flex-shrink: 0;
}
.ai-msg--user {
  flex-direction: row-reverse;
}
.ai-msg__avatar {
  flex-shrink: 0;
  width: 1.75rem;
  height: 1.75rem;
  border-radius: 0.5rem;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--iwiki-muted-fg);
  background: var(--iwiki-muted);
  overflow: hidden;
}
.ai-msg__avatar-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.ai-msg__avatar--ai {
  color: var(--iwiki-primary);
  background: var(--iwiki-primary-soft);
}
.ai-msg__body {
  min-width: 0;
  flex: 1;
  max-width: calc(100% - 2.375rem);
}
.ai-msg--user .ai-msg__body {
  flex: 0 1 auto;
  max-width: min(85%, calc(100% - 2.375rem));
  display: flex;
  flex-direction: column;
  align-items: flex-end;
}
.ai-msg__meta {
  margin-bottom: 0.25rem;
}
.ai-msg__name {
  font-size: 0.6875rem;
  font-weight: 600;
  color: var(--iwiki-muted-fg);
  letter-spacing: 0.01em;
}
.ai-msg--user .ai-msg__name {
  text-align: right;
}
.ai-msg__bubble {
  position: relative;
  padding: 0.6875rem 0.875rem;
  border-radius: 0.875rem;
  font-size: 0.875rem;
  line-height: 1.65;
  word-break: break-word;
}
.ai-msg--assistant .ai-msg__bubble {
  padding: 0.25rem 0;
  color: var(--iwiki-fg);
}
.ai-msg--user .ai-msg__bubble {
  background: var(--iwiki-primary-soft);
  color: var(--iwiki-fg);
  border: 1px solid color-mix(in srgb, var(--iwiki-primary) 12%, transparent);
  border-bottom-right-radius: 0.3125rem;
}
/* 用户消息里的图片：一排缩略图（多了自动换行） */
.ai-msg__images {
  display: flex;
  flex-wrap: wrap;
  gap: 0.375rem;
  margin-bottom: 0.375rem;
}
.ai-msg__image {
  display: block;
  padding: 0;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 8px;
  background: var(--iwiki-muted);
  overflow: hidden;
  cursor: zoom-in;
}
.ai-msg__image img {
  display: block;
  width: 7rem;
  height: 5.25rem;
  object-fit: cover;
}
.ai-msg__image:hover { border-color: var(--iwiki-primary); }

/* 待发图片条：输入框上方，上传完立即可见、可单张移除 */
.ai-panel__image-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 0.375rem;
  padding: 0.375rem 0.25rem 0;
}
.ai-panel__image-chip {
  position: relative;
  display: inline-flex;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 8px;
  background: var(--iwiki-muted);
  overflow: hidden;
}
.ai-panel__image-chip img {
  display: block;
  width: 3.5rem;
  height: 3.5rem;
  object-fit: cover;
}
.ai-panel__image-chip--loading {
  align-items: center;
  padding: 0 0.625rem;
  height: 3.5rem;
  color: var(--iwiki-muted-fg);
  font-size: 0.6875rem;
}
.ai-panel__image-x {
  position: absolute;
  top: 0.125rem;
  right: 0.125rem;
  width: 1rem;
  height: 1rem;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: rgba(15, 23, 42, 0.55);
  color: #fff;
  font-size: 0.75rem;
  line-height: 1;
  cursor: pointer;
}
.ai-panel__image-x:hover { background: rgba(198, 40, 40, 0.9); }

.ai-msg__text {
  white-space: pre-wrap;
}
.ai-msg__thinking {
  margin-bottom: 0.5rem;
  border: 1px dashed rgba(59, 130, 246, 0.22);
  border-radius: 0.75rem;
  background: var(--iwiki-muted);
  overflow: hidden;
}
.ai-msg__thinking--live {
  border-style: solid;
  box-shadow: 0 0 0 1px rgba(59, 130, 246, 0.08);
}
.ai-msg__thinking-toggle {
  display: flex;
  align-items: center;
  gap: 0.375rem;
  width: 100%;
  padding: 0.5rem 0.75rem;
  border: none;
  background: transparent;
  font-family: inherit;
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--iwiki-primary-hover);
  cursor: pointer;
  text-align: left;
}
.ai-msg__thinking-toggle:hover {
  background: rgba(59, 130, 246, 0.06);
}
.ai-msg__thinking-chevron {
  margin-left: auto;
  transition: transform 0.2s ease;
}
.ai-msg__thinking-chevron--open {
  transform: rotate(180deg);
}
.ai-msg__thinking-body {
  padding: 0 0.75rem 0.75rem;
  max-height: 12rem;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.ai-msg__thinking-text {
  display: block;
  font-size: 0.75rem;
  line-height: 1.6;
  color: var(--iwiki-muted-fg);
  white-space: pre-wrap;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
.ai-msg__cursor {
  display: inline-block;
  width: 2px;
  height: 1em;
  margin-left: 1px;
  vertical-align: text-bottom;
  background: var(--iwiki-primary);
  animation: ai-cursor-blink 0.9s step-end infinite;
}
.ai-msg__stage {
  display: inline-block;
  margin-left: 0.5rem;
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
  vertical-align: text-bottom;
  animation: ai-stage-pulse 1.6s ease-in-out infinite;
}
@keyframes ai-stage-pulse {
  0%, 100% { opacity: 0.55; }
  50% { opacity: 1; }
}
@keyframes ai-cursor-blink {
  0%, 100% { opacity: 1; }
  50% { opacity: 0; }
}
.ai-msg__retrieval {
  margin: 0 0 .5rem;
  padding: .45rem .65rem;
  border-left: 2px solid var(--iwiki-border-subtle);
  color: var(--iwiki-muted-fg);
  font-size: .76rem;
  line-height: 1.6;
}
.ai-msg__retrieval-line { margin: 0; display: flex; align-items: baseline; gap: .3rem; }
.ai-msg__retrieval-icon { color: var(--iwiki-primary); }
.ai-msg__retrieval-docs { margin: .15rem 0 0; }
.ai-msg__retrieval-docs--empty { color: var(--iwiki-muted-fg); }
.ai-msg__retrieval-doc {
  padding: 0; border: 0; background: none; color: var(--iwiki-primary);
  font: inherit; cursor: pointer;
}
.ai-msg__retrieval-doc:hover { text-decoration: underline; }
.ai-msg__citations {
  margin-top: 0.875rem;
  padding-top: 0.625rem;
  border-top: 1px solid var(--iwiki-border-subtle);
}
.ai-msg__cite-label {
  display: block;
  margin-bottom: 0.375rem;
  font-size: 0.6875rem;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--iwiki-muted-fg);
}
.ai-msg__cite-list {
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
}
.ai-msg__cite {
  text-align: left;
  padding: 0.5625rem 0.75rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 0.625rem;
  background: var(--iwiki-muted);
  cursor: pointer;
  font-family: inherit;
  transition: border-color var(--iwiki-duration) var(--iwiki-ease),
              background var(--iwiki-duration) var(--iwiki-ease);
}
.ai-msg__cite:hover {
  border-color: rgba(59, 130, 246, 0.35);
  background: var(--iwiki-primary-soft);
}
.ai-msg__cite-title {
  display: block;
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--iwiki-primary);
  margin-bottom: 0.125rem;
}
.ai-msg__cite-page {
  font-style: normal;
  font-weight: 500;
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg);
  background: var(--iwiki-muted-bg, rgba(51, 112, 255, 0.08));
  border-radius: 4px;
  padding: 0 4px;
  margin-left: 6px;
  vertical-align: 1px;
}
.ai-msg__cite-excerpt {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
  line-height: 1.45;
}

.ai-panel__composer {
  flex-shrink: 0;
  min-width: 0;
  padding: 0.875rem 1rem 1rem;
  border-top: 1px solid var(--iwiki-border-subtle);
  background: var(--iwiki-card);
}
.ai-panel__composer--solo {
  flex-shrink: 1;
  min-height: 0;
  border-top: none;
  padding: 1.75rem 1.25rem 1.5rem;
  overflow-y: auto;
}
.ai-panel__hero-intro {
  margin-bottom: 1.25rem;
  text-align: center;
}
.ai-panel__hero-title {
  margin: 0 0 0.375rem;
  font-size: clamp(1.125rem, 2vw, 1.375rem);
  font-weight: 600;
  letter-spacing: -0.02em;
  color: var(--iwiki-fg);
}
.ai-panel__hero-desc {
  margin: 0;
  font-size: 0.8125rem;
  line-height: 1.55;
  color: var(--iwiki-muted-fg);
}
.ai-panel__input-shell {
  display: flex;
  align-items: flex-end;
  gap: 0.4375rem;
  padding: 0.4375rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 0.875rem;
  background: var(--iwiki-muted);
  transition: border-color var(--iwiki-duration) var(--iwiki-ease),
              box-shadow var(--iwiki-duration) var(--iwiki-ease),
              background var(--iwiki-duration) var(--iwiki-ease);
}
.ai-panel__input-shell:focus-within {
  border-color: color-mix(in srgb, var(--iwiki-primary) 55%, var(--iwiki-border-subtle));
  background: var(--iwiki-card);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--iwiki-primary) 10%, transparent);
}
.ai-panel__textarea {
  flex: 1;
  min-width: 0;
  /* 空的时候就是一行高，敲字自动长高（autoGrowInput），窄窗里才不会「字在上面、按钮在下面」 */
  height: 2.5rem;
  max-height: 9rem;
  padding: 0.5rem 0.625rem;
  border: none;
  border-radius: 0.625rem;
  font-family: inherit;
  font-size: 0.875rem;
  line-height: 1.55;
  resize: none;
  outline: none;
  background: transparent;
  box-sizing: border-box;
  color: var(--iwiki-fg);
}
.ai-panel__send {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 2.25rem;
  height: 2.25rem;
  border: none;
  border-radius: 0.625rem;
  background: var(--iwiki-primary);
  color: #fff;
  cursor: pointer;
  transition: opacity var(--iwiki-duration) var(--iwiki-ease),
              transform var(--iwiki-duration) var(--iwiki-ease);
}
.ai-panel__send:hover:not(:disabled) {
  transform: translateY(-1px);
}
.ai-panel__send:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.ai-panel__stop {
  background: var(--iwiki-danger, #c62828);
}
.ai-panel__stop-icon {
  width: 0.75rem;
  height: 0.75rem;
  border-radius: 0.125rem;
  background: currentColor;
}
.ai-panel__send-spinner {
  width: 1rem;
  height: 1rem;
  border: 2px solid rgba(255, 255, 255, 0.35);
  border-top-color: #fff;
  border-radius: 50%;
  animation: ai-spin 0.7s linear infinite;
}
@keyframes ai-spin {
  to { transform: rotate(360deg); }
}
.ai-panel__composer-tip {
  margin: 0.4375rem 0 0;
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg);
  line-height: 1.45;
}
.ai-panel__prompts {
  margin-top: 0.875rem;
}
.ai-panel__prompts-label {
  text-align: center;
  display: block;
  font-size: 0.6875rem;
  font-weight: 600;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--iwiki-muted-fg);
  margin-bottom: 0.5rem;
}
.ai-panel__prompts-list {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}
.ai-panel__prompt-chip {
  padding: 0.4375rem 0.8125rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 999px;
  background: var(--iwiki-card);
  font-family: inherit;
  font-size: 0.8125rem;
  color: var(--iwiki-fg-secondary);
  cursor: pointer;
  transition: background var(--iwiki-duration) var(--iwiki-ease),
              border-color var(--iwiki-duration) var(--iwiki-ease),
              color var(--iwiki-duration) var(--iwiki-ease),
              transform var(--iwiki-duration) var(--iwiki-ease);
}
.ai-panel__prompt-chip:hover {
  background: var(--iwiki-primary-soft);
  border-color: rgba(59, 130, 246, 0.25);
  color: var(--iwiki-fg);
  transform: translateY(-1px);
}
.ai-panel__greet {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 0.875rem;
  padding: 1.5rem 1rem;
  overflow-y: auto;
}
/* 整页欢迎区：居中大标题 + 说明 + 示例卡片（对齐主流对话站的首屏） */
.ai-panel__greet--page {
  align-items: center;
  justify-content: center;
  gap: 0.625rem;
  padding: 3rem 1.5rem 2rem;
}
.ai-panel__greet-glyph {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 46px;
  height: 46px;
  margin-bottom: 0.375rem;
  border-radius: 50%;
  background: linear-gradient(145deg, #eef3ff, #f7f9ff);
  color: var(--iwiki-primary, #3370ff);
  box-shadow: inset 0 0 0 1px rgb(51 112 255 / 12%);
}
.ai-panel__greet-title {
  margin: 0;
  font-size: 1.375rem;
  font-weight: 600;
  letter-spacing: -0.015em;
  color: var(--iwiki-fg);
}
.ai-panel__greet--page .ai-panel__greet-text {
  margin: 0;
  max-width: 30rem;
  font-size: 0.875rem;
  line-height: 1.6;
  text-align: center;
  color: var(--iwiki-muted-fg, #94a3b8);
}
.ai-panel__suggestions {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr));
  gap: 0.5rem;
  width: 100%;
  max-width: 40rem;
  margin-top: 1.125rem;
}
.ai-panel__suggestion {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.6875rem 0.8125rem;
  border: 1px solid var(--iwiki-border-subtle, #e6e8ee);
  border-radius: 12px;
  background: var(--iwiki-card, #fff);
  color: var(--iwiki-fg);
  font: inherit;
  font-size: 0.8125rem;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.15s ease, box-shadow 0.15s ease, transform 0.15s ease;
}
.ai-panel__suggestion:hover {
  border-color: color-mix(in srgb, var(--iwiki-primary, #3370ff) 40%, transparent);
  box-shadow: 0 4px 14px -6px rgb(51 112 255 / 35%);
  transform: translateY(-1px);
}
.ai-panel__suggestion-text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ai-panel__suggestion-arrow {
  flex: none;
  color: var(--iwiki-muted-fg, #b6bdc9);
  transition: color 0.15s ease;
}
.ai-panel__suggestion:hover .ai-panel__suggestion-arrow {
  color: var(--iwiki-primary, #3370ff);
}
.ai-panel__greet-text {
  margin: 0;
  font-size: 0.875rem;
  line-height: 1.6;
  color: var(--iwiki-muted-fg);
}

@media (max-width: 640px) {
  .ai-panel__compact-hint { display: none; }
  .ai-panel--float {
    left: 0;
    right: 0;
    bottom: 0;
    width: 100%;
    max-width: none;
    height: calc(100dvh - 3rem);
    max-height: calc(100dvh - 3rem);
    border-radius: var(--iwiki-radius-lg) var(--iwiki-radius-lg) 0 0;
  }
  .ai-panel--hero.ai-panel--hero-chatting {
    height: min(28rem, calc(100dvh - 8rem));
    max-height: min(28rem, calc(100dvh - 8rem));
  }
  .ai-panel__composer {
    padding: 0.75rem 0.75rem 0.875rem;
  }
  .ai-panel__composer-tip { display: none; }
  .ai-panel__toolbar { padding: 0.625rem 0.75rem; }
  .ai-panel__history { padding: 1rem 0.75rem; }
  .ai-panel__composer--solo { padding: 1.25rem 0.75rem; }
  .ai-float-trigger {
    right: 1rem;
    /* 底部标签栏可见时上移，避免被遮住 */
    bottom: calc(var(--iwiki-tabbar-h, 0px) + 1rem);
    padding: 0.75rem 1rem 0.75rem 0.875rem;
  }
  .ai-panel__mount-value {
    max-width: 9rem;
  }
}

/* 手机/窄屏：浮层铺满宽度并整体上移到标签栏之上。
   限定 >640px：更窄时走上面的 640px 全宽 bottom-sheet 规则，
   避免两个断点同时命中、源码顺序靠后的本块把手机版几何覆盖掉 */
@media (min-width: 640.02px) and (max-width: 900px) {
  .ai-panel--float {
    left: 0.75rem;
    right: 0.75rem;
    width: auto;
    max-width: none;
    bottom: calc(var(--iwiki-tabbar-h, 0px) + 0.75rem);
    max-height: calc(100dvh - var(--iwiki-tabbar-h, 0px) - 2rem);
  }
  .ai-panel--float.ai-panel--chatting {
    height: calc(100dvh - var(--iwiki-tabbar-h, 0px) - 2rem);
  }
}

/* Share one reading column between the conversation and composer. */
.ai-panel__composer > * {
  max-width: var(--ai-chat-width);
  margin-inline: auto;
}
.ai-panel__composer--solo > * { max-width: 40rem; }
.ai-panel__composer-tip { text-align: center; }
.ai-panel__textarea:focus {
  outline: none;
  box-shadow: none;
  border: none;
}
.ai-panel__textarea::placeholder { color: var(--iwiki-muted-fg); }
.ai-panel__prompts .ai-panel__prompts-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.ai-panel__prompts .ai-panel__prompt-chip {
  border-radius: 0.625rem;
  text-align: left;
  line-height: 1.5;
  background: color-mix(in srgb, var(--iwiki-muted) 50%, var(--iwiki-card));
}
.ai-panel__prompt-chip { overflow-wrap: anywhere; }
.ai-panel__greet .ai-panel__prompts-list { flex-direction: column; align-items: stretch; }
.ai-panel__greet .ai-panel__prompt-chip { text-align: left; border-radius: 0.625rem; }
.ai-panel__model-item,
.ai-panel__mount-item,
.ai-panel__session-item { color: var(--iwiki-fg); }
.ai-panel__model-item--active,
.ai-panel__mount-item--active,
.ai-panel__session-item--active { color: var(--iwiki-primary); }
.ai-panel__picker-search { background: var(--iwiki-card); color: var(--iwiki-fg); }
.ai-panel__mount-btn svg { flex-shrink: 0; }
.ai-msg__bubble,
.ai-msg__cite { min-width: 0; max-width: 100%; overflow-wrap: anywhere; }
.ai-msg__markdown { min-width: 0; overflow-wrap: anywhere; }
.ai-msg__markdown :deep(pre) { max-width: 100%; overflow-x: auto; }
.ai-msg__markdown :deep(table) { display: block; max-width: 100%; overflow-x: auto; }
.ai-msg__markdown :deep(img) { max-width: 100%; height: auto; }
.ai-panel button:focus-visible {
  outline: 2px solid var(--iwiki-primary);
  outline-offset: 2px;
}
.ai-panel--float .ai-panel__toolbar { gap: 0.5rem; }
.ai-panel--float .ai-panel__head { flex-basis: 100%; }
/* 浮窗拖动手柄：只有按在这里才移动面板，避免和头部的按钮抢手势 */
.ai-panel__drag {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.3rem;
  height: 1.5rem;
  margin-right: 0.15rem;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--iwiki-muted-fg, #94a3b8);
  font-size: 0.95rem;
  line-height: 1;
  cursor: grab;
  user-select: none;
  touch-action: none;
}
.ai-panel__drag:hover { color: var(--iwiki-primary, #2563eb); }
.ai-panel__drag:active { cursor: grabbing; }
.ai-panel--float .ai-panel__mount { width: 100%; }
/* 浮窗窄：挂载值收窄，保证第二行工具条一行放得下 */
.ai-panel--float .ai-panel__mount-value { max-width: 5.5rem; }
.ai-panel--float .ai-panel__model-btn { max-width: 6.5rem; }
.ai-panel--float :is(.ai-panel__sessions-wrap, .ai-panel__model-wrap, .ai-panel__writing-wrap, .ai-panel__mount-wrap) {
  position: static;
}
.ai-panel--float :is(.ai-panel__sessions-menu, .ai-panel__model-menu, .ai-panel__writing-menu, .ai-panel__mount-menu) {
  left: 0.75rem;
  right: auto;
  top: calc(100% - 0.25rem);
  max-width: calc(100% - 1.5rem);
}
.ai-panel--hero .ai-panel__compact { max-width: 48rem; margin-inline: auto; }
@media (max-width: 640px) {
  .ai-panel__head { flex-basis: 100%; }
  .ai-panel :is(.ai-panel__sessions-wrap, .ai-panel__model-wrap, .ai-panel__writing-wrap, .ai-panel__mount-wrap) { position: static; }
  .ai-panel :is(.ai-panel__sessions-menu, .ai-panel__model-menu, .ai-panel__writing-menu, .ai-panel__mount-menu) {
    left: 0.75rem;
    right: auto;
    top: calc(100% - 0.25rem);
    max-width: calc(100% - 1.5rem);
  }
  .ai-panel__prompts .ai-panel__prompts-list { grid-template-columns: minmax(0, 1fr); }
  .ai-panel--float.ai-panel--chatting { height: calc(100dvh - 3rem); }
  .ai-panel--float .ai-panel__composer { padding-bottom: max(0.875rem, env(safe-area-inset-bottom)); }
  /* 手机：触摸目标放大到 34–38px、底部贴安全区、工具条留白收紧 */
  .ai-panel--page .ai-panel__composer { padding: 0.625rem 0.875rem max(1rem, env(safe-area-inset-bottom)); }
  .ai-panel--page .ai-panel__toolbar { padding: 0.5rem 0.75rem; }
  .ai-panel__attach { width: 2.125rem; height: 2.125rem; margin-inline: 0.125rem; }
  .ai-panel--page .ai-panel__send { width: 2.375rem; height: 2.375rem; }
  .ai-panel__picker { max-height: 46vh; }
  .ai-panel__attachment { max-width: 100%; }
  .ai-panel__attachments { gap: 0.3125rem; }
}
@media (prefers-reduced-motion: reduce) {
  .ai-panel--float,
  .ai-msg__cursor,
  .ai-msg__stage { animation: none; }
  .ai-panel *, .ai-float-trigger { transition: none; }
}

@media(hover:none) and (pointer:coarse){.ai-panel__attachment-x{opacity:1;width:44px;height:44px}.ai-panel__resize{display:none}}
</style>
