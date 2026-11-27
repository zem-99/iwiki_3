<script setup lang="ts">
import { useCourseResourceRoute } from '@/composables/course-resources/useCourseResourceRoute';
import { loadCourseContext, peekCourseContext } from '@/composables/course-resources/course-context-cache';
import { invalidateCourseLibrary } from '@/composables/course-resources/course-library-cache';
import { useCourseReadingPanels } from '@/composables/course-resources/useCourseReadingPanels';
import { computed, nextTick, onBeforeUnmount, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { onPageContentChange } from '@/services/websocket-client';
import { useRoute, useRouter } from 'vue-router';
import { applyGlossaryHighlight, clearGlossaryHighlight, type GlossaryHighlightTerm } from '@sse/ui';
import PermissionGate from '@/components/PermissionGate.vue';
import PageStaleBanner from '@/components/PageStaleBanner.vue';
import { usePageReader } from '@/composables/wiki/usePageReader';
import { isPersonalSpace } from '@/composables/wiki/permission';
import { usePagePresence } from '@/composables/wiki/usePagePresence';
import { usePageEditor } from '@/composables/wiki/usePageEditor';
import OnlineAvatars from '@/components/OnlineAvatars.vue';
import PageEditorSurface from '@/components/PageEditorSurface.vue';
import UserMultiSelect from '@/components/UserMultiSelect.vue';
import TeamAccessSelect from '@/components/TeamAccessSelect.vue';
import { useGlossary } from '@/composables/wiki/useGlossary';
import { api } from '@/services/api';
import { applyWikilinks, type PageLinkItem } from '@/services/wikilink-render';
import { formatPageEditorsSummary, normalizePersonName } from '@/utils/page-editors';
import { normalizeAppRoute } from '@/config/app-base';
import { appPath } from '@/utils/app-path';
import ResourceNotFound from '@/components/ResourceNotFound.vue';
import EditRequestButton from '@/components/EditRequestButton.vue';
import DocMembersPanel from '@/components/DocMembersPanel.vue';
import ShareModal from '@/components/ShareModal.vue';
import SelectionCompanion from '@/components/SelectionCompanion.vue';
import PageHistoryModal from '@/components/PageHistoryModal.vue';
import { findPageByTitleToken, titleTokenFromHref } from '@/utils/wiki-link';
import { useFavoriteStore } from '@/stores/wiki/useFavoriteStore';
import { useWikiUiStore } from '@/stores/wiki-ui';
import CommentSidebar from '@/components/CommentSidebar.vue';
import { type OutlineItem } from '@/components/DocOutlinePanel.vue';
import { publishMobileOutline } from '@/composables/wiki/mobile-outline';
import AnnotationToolbar from '@/components/AnnotationToolbar.vue';
import { useAnnotationSelection } from '@/composables/wiki/useAnnotationSelection';
import { COMPANION_ACTIONS, type CompanionTask } from '@/composables/wiki/useSelectionCompanion';
import { removeQuoteFromSource } from '@/utils/annotation-dom';
import type { PageAnnotation, SelectionInfo } from '@/types/comment';
import CanvasViewer from '@/components/CanvasViewer.vue';
import DiagramViewer from '@/components/DiagramViewer.vue';
import TableViewer from '@/components/TableViewer.vue';
import SlidesViewer from '@/components/slides/SlidesViewer.vue';
import PageLevelComments from '@/components/slides/PageLevelComments.vue';
import ResumeViewer from '@/components/ResumeViewer.vue';
import { SlBlockEditor, SlDocViewer } from '@sse/ui';
import DiagramEmbedNodeView from '@/components/diagram/DiagramEmbedNodeView.vue';
import PageTypeBadge from '@/components/PageTypeBadge.vue';
import PageExportMenu from '@/components/PageExportMenu.vue';
import { useDiagramGrid } from '@/composables/wiki/useDiagramGrid';
import { PAGE_TYPE_OPTIONS } from '@/types/page-type';
import { parseEmbedPageAnchor, buildEmbedPageAnchorJson } from '@/utils/embed-page-anchor';
import type { Course, CourseContext, Grade, RegisterResult, Resource, Teacher } from '@/types/course-resources';
import { useCourseLibrary } from '@/composables/course-resources/useCourseLibrary';
import { createCourseDownloadController } from '@/services/course-resources-download';
import CourseScheduleContent from '@/components/course-resources/CourseScheduleContent.vue';
import CourseOriginalPreview from '@/components/course-resources/CourseOriginalPreview.vue';
import CourseContributionModal from '@/components/course-resources/CourseContributionModal.vue';
import CourseMaintenanceModal from '@/components/course-resources/CourseMaintenanceModal.vue';
import ResourceReportModal from '@/components/course-resources/ResourceReportModal.vue';
import {
  EXPERIENCE_FEATURED_CONFIG_KEY,
  EXPERIENCE_GUIDES,
  EXPERIENCE_SOURCE_AUTHOR_CONFIG_KEY,
  EXPERIENCE_SOURCE_URL_CONFIG_KEY,
  EXPERIENCE_SOURCE_YEAR_CONFIG_KEY,
  EXPERIENCE_TOPIC_CONFIG_KEY,
  isGrowthExperienceSpace,
  type ExperienceGuideKey,
} from '@/constants/growth-experience';

// 必须在任何 watch/函数之前初始化（setup 顺序执行，后面的 immediate watch 会立即读取 route）
const router = useRouter();
const route = useRoute();

const {
  wiki,
  space,
  page,
  canView,
  canEdit:nativeCanEdit,
  resolving,
  notFound,
  loadError,
  permissionDenied,
  staleUpdate,
  reloadForUpdate,
  retryLoad,
  goSpaces,
} = usePageReader();

const courseContext = shallowRef<CourseContext | null>(null);
const courseContextLoading = ref(true), courseContextError = ref(false);
const courseLibraryId = computed(() => courseContext.value?.library?.id ?? '');
const courseState = useCourseLibrary(courseLibraryId, api);
const isRegisteredCourse = computed(() => courseContext.value?.kind === 'course');
const registeredResource = computed(() => courseState.allResources.value.find(resource => resource.id === courseContext.value?.resourceId) ?? null);
const canEdit=computed(()=>courseContextLoading.value?false:courseContext.value?.kind==='course'?courseContext.value.canMaintain:courseContext.value?.kind==='resource'?Boolean(registeredResource.value&&courseState.manageableResourceIds.value.includes(registeredResource.value.id)):nativeCanEdit.value);
const courseSpaceId = computed(() => courseState.currentCourse.value ? courseContext.value?.library?.gradeSpaceIds[courseState.currentCourse.value.grade] : undefined);
const teacherSpaceIds = ref<Record<string,string>>({});
const uploadWeek=ref<number|undefined>(),uploadYear=ref<number|undefined>(),uploadSemester=ref<string|undefined>();
const courseNotice = ref(''), contributionOpen = ref(false), contributionLoading = ref(false), maintenanceOpen = ref(false), reportOpen = ref(false);
/**
 * 从课程卡点入时随路由 state 带过来的课程对象。课程页拿到它能立刻渲染页头与资料骨架，
 * 不必等 `getCourse` 返回后才结束“正在加载课程资料…”。只在 indexPageId 与当前 pageId
 * 一致时采用，避免历史 state 串到别的文档上。
 */
const seededCourse = ref<Course | null>(null);
function readSeededCourse(): Course | null {
  const carrier = (window.history.state as { course?: Course } | null)?.course;
  return carrier && carrier.indexPageId && String(carrier.indexPageId) === String(route.params.pageId) ? carrier : null;
}
/** 课程页真正渲染所用的课程：真实详情优先，未到时用带过来的快照兜底 */
const displayCourse = computed(() => courseState.currentCourse.value ?? seededCourse.value);
const contributionCourses = ref<Course[]>([]), contributionTeachers = ref<Teacher[]>([]), reportResource = shallowRef<Resource | null>(null);
const maintenanceSession = ref(0), downloadLoading = ref(false);
const maintenanceCourse = shallowRef<Course | null>(null), maintenanceResource = shallowRef<Resource | null>(null);
const maintenanceTeachers = ref<Teacher[]>([]);
const downloadController = createCourseDownloadController(api);
let downloadSignal = new AbortController(), courseContextGeneration = 0, teacherGeneration = 0, contributionGeneration = 0;
const courseResourceRoute = useCourseResourceRoute(route, router, () => {
  courseState.clearSelection(); reportOpen.value = false; reportResource.value = null;
  downloadSignal.abort(); downloadController.cancel(); downloadSignal = new AbortController();
  scheduleToc();
});
async function loadPageCourseContext() {
  const generation = ++courseContextGeneration, spaceId = String(route.params.spaceId), pageId = String(route.params.pageId);
  const cached = peekCourseContext(spaceId, pageId);
  courseContext.value = cached; courseContextLoading.value = !cached; courseContextError.value = false;
  try { const context = await loadCourseContext(spaceId, pageId); if (generation === courseContextGeneration) courseContext.value = context; }
  catch { if (generation === courseContextGeneration) courseContextError.value = true; }
  finally { if (generation === courseContextGeneration) courseContextLoading.value = false; }
}
watch([() => route.params.spaceId, () => route.params.pageId], () => {
  downloadSignal.abort(); downloadController.cancel(); downloadSignal = new AbortController();
  contributionGeneration++; contributionOpen.value = false; contributionLoading.value = false; maintenanceOpen.value = false; reportOpen.value = false;
  reportResource.value = null; courseNotice.value = ''; contributionCourses.value = []; contributionTeachers.value = []; teacherSpaceIds.value = {};
  maintenanceCourse.value = null; maintenanceResource.value = null; maintenanceTeachers.value = [];
  seededCourse.value = readSeededCourse();
  void loadPageCourseContext();
}, { immediate: true });
/**
 * 课程详情与库配置并行取。
 *
 * 旧写法要等 `courseState.library.value`（3 个请求的库快照）到位才发 `getCourse`，
 * 而 `getCourse` 只需要 courseId，libraryId 仅用于一致性校验——它在 `/context`
 * 回来时就已知。改成一等 context 到达就发，省掉一整个串行往返。
 * 代价：库快照未到前 `downloadableIds` 为空，多选框会有约一个往返的禁用态。
 *
 * `immediate: true` 必须有：悬停预取命中时 `courseContext` 在 setup 期间就被同步
 * 赋值（peekCourseContext 命中），等 watch 注册时两个数据源已经是终值——没有
 * `immediate` 就再也不会触发，`getCourse` 永远发不出去，页面永挂
 * 「正在加载课程资料…」（2026-10-09 线上事故根因）。loadLibrary 的内部 watch
 * 一直带着 immediate，因此库快照从未受此影响；那才是正确范式。
 */
watch([() => courseContext.value?.courseId, courseLibraryId], ([id, libraryId]) => {
  if (id && libraryId) void courseState.loadCourse(id);
}, { immediate: true });
watch(() => courseState.teachers.value, async teachers => {
  const generation = ++teacherGeneration, context = courseLibraryId.value;
  const mappings: Record<string,string> = {};
  await Promise.all(teachers.map(async teacher => {
    if (!teacher.pageId) return;
    try { await wiki.ensurePage(teacher.pageId); const target = wiki.getPage(teacher.pageId); if (target && wiki.canViewPage(target)) mappings[teacher.id] = target.spaceId; } catch { /* An optional document has no admitted link. */ }
  }));
  if (generation === teacherGeneration && context === courseLibraryId.value) teacherSpaceIds.value = mappings;
});
watch(() => [courseState.currentCourse.value?.id, courseState.filters.value.teacherId, courseState.filters.value.year, courseState.filters.value.semester], () => { reportOpen.value = false; reportResource.value = null; });
watch(() => courseState.allResources.value, resources => { if (reportResource.value && !resources.some(resource => resource.id === reportResource.value?.id)) { reportOpen.value = false; reportResource.value = null; } });
async function refreshCourse() {
  // 课程/资料被改动过：先作废库快照，避免下次回到年级空间时播种出改动前的列表。
  invalidateCourseLibrary(courseLibraryId.value);
  const id = courseContext.value?.courseId;
  if (id) await courseState.loadCourse(id);
  await retryLoad();
}
async function openCourseContribution(context?:{week:number;year:number;semester:string}) {
  if(!courseState.canUpload.value)return;
  uploadWeek.value=context?.week;uploadYear.value=context?.year;uploadSemester.value=context?.semester;
  const id = courseLibraryId.value, generation = ++contributionGeneration;
  if (!id) return;
  // 先开窗后取数：弹窗立即上屏并显示加载态，不再让用户等 6 连请求。
  contributionOpen.value = true;
  contributionLoading.value = true;
  try {
    // listCourses 不带 grade 即全量，弹窗自己按年级分组：一次全量 + 一次教师列表即可。
    const [courses, teachers] = await Promise.all([api.listCourses(id), api.listTeachers(id)]);
    if (generation !== contributionGeneration || id !== courseLibraryId.value) return;
    contributionCourses.value = courses;
    const current = courseState.currentCourse.value;
    if (current && !contributionCourses.value.some(course => course.id === current.id)) contributionCourses.value.push(current);
    contributionTeachers.value = teachers;
  } catch { if (generation === contributionGeneration) courseNotice.value = '贡献信息不可用，请重试。'; }
  finally { if (generation === contributionGeneration) contributionLoading.value = false; }
}
function openCourseResource(resource: Resource) { const course = contributionCourses.value.find(c => c.id === resource.courseId) ?? courseState.currentCourse.value; const id = course && courseContext.value?.library?.gradeSpaceIds[course.grade]; if (id) void router.push({ name: 'page', params: { spaceId: id, pageId: resource.pageId } }); }
function onCourseCreated(course: Course) { if (course.libraryId === courseLibraryId.value) contributionCourses.value = [...contributionCourses.value.filter(c => c.id !== course.id),course]; }
function onTeacherCreated(teacher: Teacher) { if (teacher.libraryId === courseLibraryId.value) contributionTeachers.value = [...contributionTeachers.value.filter(t => t.id !== teacher.id),teacher]; }
async function onCourseRegistered(result: RegisterResult) {
  if (!contributionCourses.value.some(course => course.id === result.resource.courseId)) return;
  courseNotice.value = result.indexSync === 'pending' ? '资料已登记，课程索引待同步。' : '资料已登记。';
  if (result.resource.courseId === courseContext.value?.courseId) await refreshCourse();
}
async function onCourseSaved(entity: (Course | Resource) & { indexSync: 'synced' | 'pending' }) {
  courseNotice.value = entity.indexSync === 'pending' ? '元数据已保存，课程索引待同步。' : '元数据已保存。';
  if ('grade' in entity) {
    const target = courseContext.value?.library?.gradeSpaceIds[entity.grade];
    if (target && target !== route.params.spaceId) { await router.replace({ name: 'page', params: { spaceId: target, pageId: entity.indexPageId } }); return; }
  }
  await refreshCourse();
}
function manageScheduleResource(r:Resource){if(!courseState.manageableResourceIds.value.includes(r.id))return;const id=courseSpaceId.value;if(id)void router.push({name:'page',params:{spaceId:id,pageId:r.pageId},query:{courseMaintain:'1'}});}
function beginReport(resource: Resource) { if (courseState.allResources.value.some(r => r.id === resource.id)) { reportResource.value = resource; reportOpen.value = true; } }
const canMaintainCurrent = computed(() => Boolean(registeredResource.value?courseState.manageableResourceIds.value.includes(registeredResource.value.id):courseState.canMaintain.value));
function openMaintenance(fresh = false) {
  if (!courseState.currentCourse.value || !canMaintainCurrent.value) return;
  if (fresh || !maintenanceCourse.value) {
    maintenanceCourse.value = courseState.currentCourse.value;
    maintenanceResource.value = registeredResource.value;
    maintenanceTeachers.value = [...courseState.libraryTeachers.value, ...courseState.teachers.value, ...contributionTeachers.value]
      .filter((teacher,index,all) => teacher.libraryId === courseLibraryId.value && all.findIndex(item => item.id === teacher.id) === index);
  }
  maintenanceOpen.value = true;
}
async function freshMaintenanceSession() { maintenanceOpen.value = false; await refreshCourse(); maintenanceSession.value++; openMaintenance(true); }
watch([() => route.query.courseMaintain, () => courseState.currentCourse.value?.id], ([request,id]) => {
  if (request === '1' && id && canMaintainCurrent.value) { openMaintenance(); void router.replace({ query: { ...route.query,courseMaintain: undefined } }); }
});
async function downloadCourseResources(ids: string[]) {
  if (downloadLoading.value) return;
  const selected = [...new Set(ids)];
  const admitted = courseState.allResources.value.filter(resource => selected.includes(resource.id));
  if (!selected.length) return;
  if (selected.length > 20) { courseNotice.value = '每批最多选择 20 项资料。'; return; }
  if (!courseState.library.value?.enabled || courseState.library.value.attachmentMode !== 'verified') { courseNotice.value = '附件平台授权尚未验证，暂不可下载原文件。'; return; }
  if (admitted.length !== selected.length) { courseNotice.value = '资料不可用或无权访问。'; return; }
  if (admitted.reduce((total,resource) => total+resource.sizeBytes,0) > 100*1024*1024) { courseNotice.value = '所选原文件总量超过 100 MiB，请减少选择。'; return; }
  downloadLoading.value = true; courseNotice.value = '';
  try { await downloadController.save(selected,downloadSignal.signal); void api.recordCourseDownload(selected).catch(()=>undefined); courseNotice.value = '完整文件已交给浏览器保存。'; }
  catch (error) { if ((error as Error).name !== 'AbortError') { courseNotice.value = (error as { status?:number }).status === 404 ? '资料不可用或无权访问，未保存文件。' : '下载失败，未保存文件，请重试。'; await courseState.loadCourse(courseContext.value?.courseId ?? ''); } }
  finally { downloadLoading.value = false; }
}
async function removeRegisteredResource() {
  const resource = registeredResource.value;
  if (!resource || !canMaintainCurrent.value) return;
  const generation = courseContextGeneration, originRoute = route.fullPath;
  const destination = { spaceId: courseSpaceId.value, pageId: courseState.currentCourse.value?.indexPageId };
  if (!destination.spaceId || !destination.pageId) return;
  const isCurrent = () => generation === courseContextGeneration && originRoute === route.fullPath;
  const reason = window.prompt('移除此登记资料的原因（保留原文件及登记历史）'); if (!reason?.trim()) return;
  try {
    await api.removeCourseResource(resource.id,{ expectedVersion:resource.version,reason:reason.trim() });
    if (!isCurrent()) return;
    courseNotice.value = '登记已移除，原文件和历史保留。';
    await router.replace({ name:'page',params:destination });
  } catch { if (isCurrent()) courseNotice.value = '移除失败，请刷新后重试。'; }
}
onBeforeUnmount(() => { courseContextGeneration++; teacherGeneration++; contributionGeneration++; downloadSignal.abort(); downloadController.cancel(); });

/* ---------- 编辑/查看合一：有权限时直接在当前页编辑（对标腾讯文档） ---------- */
const pageEditor = usePageEditor();
const {
  visibility: editVisibility,
  allowAllEdit: editAllowAllEdit,
  viewerMembers,
  editorMembers,
  pageTeams,
  creatorId,
  savingMembers,
  saveMembers,
  refreshMembers,
} = pageEditor;

const favoriteStore = useFavoriteStore();
const pageFavorited = computed(() => (page.value ? favoriteStore.isFavorited(page.value.id) : false));
const pagePinned = computed(() => (page.value ? favoriteStore.isPinned(page.value.id) : false));

/* ---------- 在线状态：谁在线看 / 谁在线编辑（viewer 只读 awareness） ---------- */
/** 共享文档（所有人可查看/可编辑）：仅这类文档显示「在线」头像栏并建立在线连接 */
const isSharedPage = computed(() => page.value?.visibility === 'public');
/** 共享在线文档（collab）：阅读页直接编辑；普通文档（normal）走独立编辑页 */
const isCollabDoc = computed(() => page.value?.collabMode !== 'normal');
/** 个人空间文档：只有我可编辑查看，不显示协作类入口 */
const isPersonalDoc = computed(() => (space.value ? isPersonalSpace(space.value) : false));
const pageIdForPresence = computed(() => page.value?.id ?? '');
const pagePresenceEnabled = computed(() => !courseContextLoading.value && !courseContextError.value && !isRegisteredCourse.value
  && Boolean(page.value?.id) && canView.value && isSharedPage.value && isCollabDoc.value);
const pagePresence = usePagePresence({
  pageId: pageIdForPresence,
  // 仅共享在线文档（collab）建立在线通道；普通（normal）文档/私密/指定人文档不暴露在线状态
  enabled: pagePresenceEnabled,
  user: () => ({
    id: wiki.currentUser.id,
    name: wiki.currentUser.name,
    avatarUrl: wiki.currentUser.avatarUrl,
  }),
});
watch(
  [pageIdForPresence, pagePresenceEnabled],
  ([id, enabled]) => {
    if (id && enabled) pagePresence.start();
    else pagePresence.stop();
  },
  { immediate: true }
);
/** 「他人正在编辑」提示条（阅读页）：有人编辑中 → 顶部提示 + 一键刷新 */
const someoneEditingBanner = computed(() => pagePresence.someoneEditing.value);
/** 成员面板实时在线数据：仅共享协同文档有 awareness 通道；其余文档传 undefined 隐藏实时分块 */
const peersForMembers = computed(() =>
  isSharedPage.value && isCollabDoc.value && canView.value ? pagePresence.peers.value : undefined
);

/* ---------- 阅读安全（pageConfig 开关）：水印 / 禁止复制 ---------- */
const watermarkOn = computed(() => Boolean(page.value?.pageConfig?.watermark));
const disableCopyOn = computed(() => Boolean(page.value?.pageConfig?.disableCopy));
const watermarkText = computed(() => wiki.currentUser.name || wiki.currentUser.id);
const experienceGuideKey = computed(() => {
  const value = page.value?.pageConfig?.experienceGuideKey;
  return typeof value === 'string' ? value : '';
});
const isExperienceContent = computed(
  () => Boolean(experienceGuideKey.value) || page.value?.pageConfig?.experienceFeatured === true
);
const growthExperienceRoot = computed(() => {
  let current = space.value;
  let guard = 0;
  while (current?.parentId && guard++ < 50) current = wiki.getSpace(current.parentId);
  return isGrowthExperienceSpace(current) ? current : undefined;
});
const canCurateExperience = computed(
  () => Boolean(canEdit.value && growthExperienceRoot.value && !experienceGuideKey.value)
);
const featuredModalOpen = ref(false);
const featuredSaving = ref(false);
const featuredTopic = ref<ExperienceGuideKey>('study');
const featuredSourceUrl = ref('');
const featuredAuthor = ref('');
const featuredYear = ref('');

function openFeaturedModal() {
  const config = page.value?.pageConfig ?? {};
  const topic = config[EXPERIENCE_TOPIC_CONFIG_KEY];
  featuredTopic.value = EXPERIENCE_GUIDES.some((guide) => guide.key === topic)
    ? (topic as ExperienceGuideKey)
    : 'study';
  featuredSourceUrl.value = String(config[EXPERIENCE_SOURCE_URL_CONFIG_KEY] ?? '');
  featuredAuthor.value = String(config[EXPERIENCE_SOURCE_AUTHOR_CONFIG_KEY] ?? page.value?.editor ?? '');
  const year = String(config[EXPERIENCE_SOURCE_YEAR_CONFIG_KEY] ?? '');
  featuredYear.value = /^\d{4}$/.test(year) ? year : String(new Date().getFullYear());
  featuredModalOpen.value = true;
}

async function saveFeatured() {
  const current = page.value;
  if (!current || !canCurateExperience.value) return;
  const url = featuredSourceUrl.value.trim();
  const year = featuredYear.value.trim();
  if (url && !/^https?:\/\//i.test(url)) {
    window.alert('原帖链接必须以 http:// 或 https:// 开头');
    return;
  }
  if (year && !/^\d{4}$/.test(year)) {
    window.alert('年份应为四位数字');
    return;
  }
  featuredSaving.value = true;
  try {
    const next = {
      ...(current.pageConfig ?? {}),
      [EXPERIENCE_FEATURED_CONFIG_KEY]: true,
      [EXPERIENCE_TOPIC_CONFIG_KEY]: featuredTopic.value,
      [EXPERIENCE_SOURCE_URL_CONFIG_KEY]: url,
      [EXPERIENCE_SOURCE_AUTHOR_CONFIG_KEY]: featuredAuthor.value.trim(),
      [EXPERIENCE_SOURCE_YEAR_CONFIG_KEY]: year,
    };
    await wiki.updatePageMeta(current.id, { pageConfig: next });
    featuredModalOpen.value = false;
  } catch (error) {
    window.alert(error instanceof Error ? error.message : '收录失败');
  } finally {
    featuredSaving.value = false;
  }
}

async function removeFeatured() {
  const current = page.value;
  if (!current || !canCurateExperience.value || current.pageConfig?.[EXPERIENCE_FEATURED_CONFIG_KEY] !== true) return;
  if (!window.confirm('确定将这篇页面移出精华帖子吗？正文不会被删除。')) return;
  featuredSaving.value = true;
  try {
    const next = { ...(current.pageConfig ?? {}) };
    delete next[EXPERIENCE_FEATURED_CONFIG_KEY];
    delete next[EXPERIENCE_TOPIC_CONFIG_KEY];
    delete next[EXPERIENCE_SOURCE_URL_CONFIG_KEY];
    delete next[EXPERIENCE_SOURCE_AUTHOR_CONFIG_KEY];
    delete next[EXPERIENCE_SOURCE_YEAR_CONFIG_KEY];
    await wiki.updatePageMeta(current.id, { pageConfig: next });
    featuredModalOpen.value = false;
  } catch (error) {
    window.alert(error instanceof Error ? error.message : '取消收录失败');
  } finally {
    featuredSaving.value = false;
  }
}

/* ---------- 正文评论锚点（红虚线）与选区气泡 ---------- */
const docBodyRef = ref<HTMLElement | null>(null);
const docAnnotations = ref<PageAnnotation[]>([]);

const pageLevelAnnotations = computed(() =>
  docAnnotations.value.filter((item) => !item.commentId)
);
/** 评论锚点批注（body 为空、挂在评论上）：正文里渲染红虚线，交互走评论栏。
 *  按页评论（embed-page）不在此列——它锚定 PDF 块本身，不走正文标记，见 embedPageAnnotations */
const anchorAnnotations = computed(() =>
  docAnnotations.value.filter((item) => item.commentId && !parseEmbedPageAnchor(item.anchorJson))
);
/** PDF 嵌入块的按页评论批注：以「块顶位置」参与评论栏浮层（updateSpy 单独取位） */
const embedPageAnnotations = computed(() =>
  docAnnotations.value.filter((item) => item.commentId && parseEmbedPageAnchor(item.anchorJson))
);
/** 协同块编辑器（Tiptap）用的锚点列表：Yjs 相对位置编码驱动红虚线 decoration；
 *  查看态创建的锚点没有 anchorJson，由编辑器用 quote 文本搜索兜底定位 */
const editorCommentAnchors = computed(() =>
  anchorAnnotations.value.map((item) => ({
    id: item.id,
    quote: item.quote,
    anchorJson: item.anchorJson,
  }))
);

/** 评论区（右栏）：已发布文档对读者开放；未发布文档作者/编辑者也可用（与后端口径一致） */
const commentsVisible = computed(() => {
  const p = page.value;
  if (!p || !canView.value) return false;
  return p.published !== false || wiki.canEditPage(p);
});

async function loadAnnotations() {
  const current = page.value;
  if (!current) return;
  try {
    const data = await api.getPageAnnotations(current.id);
    docAnnotations.value = data.annotations;
  } catch {
    /* 批注是附加能力，拉取失败不影响正文阅读 */
  }
}

/** 评论栏实例：公开文档的批注由它统一拉取，文档页直接复用，避免同一次进页请求两遍 */
const commentsSidebarRef = ref<InstanceType<typeof CommentSidebar> | null>(null);
/** 页面/文档级评论栏（演示文稿/流程图/协同表格）：收起把手上显示评论数用 */
const pageLevelCommentsRef = ref<{ count: number } | null>(null);

let focusedQaLink = '';
function focusQaLink() {
  const id = route.query.comment;
  if(typeof id !== 'string' || !/^cmt-[a-zA-Z0-9_-]+$/.test(id)) return;
  const key = `${page.value?.id}:${id}`;
  if(focusedQaLink === key || !commentsSidebarRef.value) return;
  focusedQaLink = key;
  ensureCommentsPanelOpen();
  const annotation = docAnnotations.value.find(item => item.commentId === id);
  if(annotation) focusAnchorComment(annotation);
  else commentsSidebarRef.value.focusComment(id);
}
function onCommentsAnnotationsLoaded(list: PageAnnotation[]) {
  docAnnotations.value = list;
  void nextTick(focusQaLink);
}
watch(() => route.query.comment, () => { void nextTick(focusQaLink); });

async function refreshAnnotations() {
  if (commentsVisible.value && commentsSidebarRef.value) {
    await commentsSidebarRef.value.reload();
    return;
  }
  await loadAnnotations();
}

watch(
  () => page.value?.id,
  () => {
    docAnnotations.value = [];
    // 公开文档交给评论区拉（它会回传），其余文档本页自己拉
    if (!commentsVisible.value) void loadAnnotations();
  },
  { immediate: true }
);

async function removeDocAnnotation(annotationId: string) {
  try {
    await api.deletePageAnnotation(annotationId);
    await refreshAnnotations();
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '取消批注失败');
  }
}

/** 读者划词时并入批注气泡的 AI 伴写动作（与 SelectionCompanion 共用同一份清单） */
const COMPANION_EXTRA_ACTIONS = COMPANION_ACTIONS.map(({ task, label }) => ({ id: task, label }));

const annotationLayer = useAnnotationSelection({
  container: docBodyRef,
  annotations: pageLevelAnnotations,
  // 评论锚点只负责「这里有条评论」的红虚线渲染
  extraAnnotations: anchorAnnotations,
  canCut: () => Boolean(page.value) && wiki.canEditPage(page.value!),
  onCut: cutDocSelection,
  // 「评论」按钮是否可用在每次选区时判断（页面异步加载后 commentsVisible 才为 true）
  onComment: (selection) => onToolbarComment(selection),
  canComment: () => commentsVisible.value,
  // 读者划词：AI 伴写动作并入本气泡，避免两条工具条叠加；编辑者不并入（伴写组件本就不挂载）
  extraActions: () => (canView.value && !canEdit.value ? COMPANION_EXTRA_ACTIONS : []),
});

/** 合并气泡里的伴写动作：收起气泡 → 交给伴写组件发起流式任务 */
const companionRef = ref<InstanceType<typeof SelectionCompanion> | null>(null);
function onToolbarExtraAction(id: string) {
  annotationLayer.hideToolbar();
  companionRef.value?.runTask(id as CompanionTask, { title: page.value?.title });
}

/** 由批注 mark 构造选区信息（用于在红虚线上冒气泡后发起评论/复制） */
function selectionInfoFromMark(mark: HTMLElement): SelectionInfo | null {
  const container = docBodyRef.value;
  if (!container) return null;
  const range = document.createRange();
  range.selectNodeContents(mark);
  const text = range.toString();
  if (!text.trim()) return null;
  const before = document.createRange();
  before.selectNodeContents(container);
  before.setEnd(range.startContainer, range.startOffset);
  const startOffset = before.toString().length;
  const endOffset = startOffset + text.length;
  const full = container.textContent ?? '';
  return {
    text,
    prefix: full.slice(Math.max(0, startOffset - 40), startOffset),
    suffix: full.slice(endOffset, endOffset + 40),
    startOffset,
    endOffset,
  };
}

function onClickDocBody(event: MouseEvent) {
  // 术语高亮：先看是否点在高亮术语上（划选文字时不跳转，避免和选区抢事件）
  const glossaryEl = (event.target as HTMLElement | null)?.closest?.('.iwiki-glossary') as
    | HTMLElement
    | null;
  if (glossaryEl) {
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) return;
    const term = glossaryTerms.value.find((item) => item.id === glossaryEl.dataset.glossaryId);
    if (term) openGlossaryDoc(term);
    return;
  }

  // 点击红虚线（或旧批注高亮）：在该段文字上冒气泡（评论/复制），不再直接跳评论栏
  const mark = (event.target as HTMLElement | null)?.closest?.('mark[data-anno-id]') as
    | HTMLElement
    | null;
  if (!mark) return;
  const range = document.createRange();
  range.selectNodeContents(mark);
  const info = selectionInfoFromMark(mark);
  if (info) annotationLayer.showAtRange(range, info);
}

/** 剪切正文：从文档源文里删除选中文字并保存（需要编辑权限） */
async function cutDocSelection(selection: SelectionInfo) {
  const current = page.value;
  if (!current || !wiki.canEditPage(current)) return;
  const next = removeQuoteFromSource(current.content, selection);
  if (next === null) {
    window.alert('剪切失败：选中文字与文档源文不完全一致（可能来自标题或自动生成的目录），请到编辑页处理。');
    return;
  }
  if (!window.confirm('剪切会直接修改并保存文档正文，确定继续？')) return;
  try {
    await api.updatePage(current.id, { content: next });
    await wiki.loadPageContent(current.id, { force: true });
    await refreshAnnotations();
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '剪切失败');
  }
}

async function onToggleFavorite() {
  const p = page.value;
  const s = space.value;
  if (!p || !s) return;
  try {
    await favoriteStore.toggleFavorite(p, s);
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '操作失败');
  }
}

/*
 * 手动重建这篇文档的 RAG 向量索引。写路径的异步索引是尽力而为（队列打满、
 * 进程重启、上游限流都可能漏掉），用户发现「AI 搜不到刚写的内容」时可以
 * 主动点一下，把当前文档重新排队索引，不用等每日校准任务。
 */
const reindexing = ref(false);
const reindexQueued = ref(false);
async function onReindexRag() {
  const p = page.value;
  if (!p || reindexing.value) return;
  reindexing.value = true;
  try {
    await api.reindexPageRag(p.id);
    reindexQueued.value = true;
    setTimeout(() => {
      reindexQueued.value = false;
    }, 2500);
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '更新检索索引失败');
  } finally {
    reindexing.value = false;
  }
}

/** 流程图：网格显示开关（放在操作栏里，和分享/收藏/导出一行） */
const { showGrid: showDiagramGrid, toggleGrid: toggleDiagramGrid } = useDiagramGrid();

/* ---------- 分享弹窗（复制链接 + 权限四档 + 指定成员） ---------- */
/** 文档成员面板（人人可见：所有者 / 可编辑 / 可查看成员） */
const membersPanelOpen = ref(false);
/** 分享弹窗 */
const shareModalOpen = ref(false);
/** 文档权限弹窗（完整：可见性四档 + 可查看/可编辑成员 + 用户组授权） */
const permModalOpen = ref(false);
const PERM_TIERS: { key: string; label: string }[] = [
  { key: 'private', label: '私密' },
  { key: 'public-view', label: '所有人可查看' },
  { key: 'public-edit', label: '所有人可编辑' },
  { key: 'restricted', label: '指定人可编辑' },
];
/**
 * 个人空间（个人私密文稿）只保留「私密 / 拿到链接的人可查看」两档：
 * - 空间本身对其他人不可见，没有「空间内成员」这个概念，编辑权也无从授予外人
 *   （陌生人即使被写进可编辑成员，后端 canEditPage 仍会因「进不了这个空间」拒绝）；
 * - 所以个人文档的分享 = 把白名单里的人加进来查看，或直接给出链接。
 */
const PERM_TIERS_PERSONAL: { key: string; label: string }[] = [
  { key: 'private', label: '私密（仅指定成员可见）' },
  { key: 'public-view', label: '拿到链接的人可查看' },
];
const permTiers = computed(() => (isPersonalDoc.value ? PERM_TIERS_PERSONAL : PERM_TIERS));
const permTier = computed(() => {
  if (editVisibility.value === 'public') return editAllowAllEdit.value ? 'public-edit' : 'public-view';
  return editVisibility.value;
});
function applyPermTier(key: string) {
  if (key === 'public-view') {
    editVisibility.value = 'public';
    editAllowAllEdit.value = false;
  } else if (key === 'public-edit') {
    editVisibility.value = 'public';
    editAllowAllEdit.value = true;
  } else {
    editVisibility.value = key as 'private' | 'restricted';
    editAllowAllEdit.value = false;
  }
}
async function openPermModal() {
  await refreshMembers();
  permModalOpen.value = true;
}
async function confirmPermModal() {
  const current = page.value;
  if (!current) {
    permModalOpen.value = false;
    return;
  }
  const vis: 'public' | 'private' | 'restricted' =
    editVisibility.value === 'public' || editVisibility.value === 'private' || editVisibility.value === 'restricted'
      ? editVisibility.value
      : 'private';
  savingMembers.value = true;
  try {
    /*
     * 一次写全：可见性 + 可查看成员 + 可编辑成员 + 用户组授权。
     * 之前这里只调「改可见性」+「存可编辑成员」，弹窗里辛苦加的「可查看成员」
     * 会被静默丢弃（刷新就没了）——个人空间文档的分享正是靠这份白名单。
     * 个人文档只提交白名单：可编辑成员对它无效（空间不可见 → canEditPage 一律拒绝），
     * 前端已把该分组隐藏，这里也不传，避免把无效授权写进库。
     */
    const payload: Parameters<typeof api.updatePagePermissions>[1] = {
      visibility: vis,
      allowAllEdit: vis === 'public' ? editAllowAllEdit.value : undefined,
      allowedUserIds: viewerMembers.value.map((u) => u.id),
    };
    if (!isPersonalDoc.value) {
      payload.editorUserIds = editorMembers.value.map((u) => u.id).filter((id) => id !== creatorId.value);
      payload.allowedTeams = pageTeams.value.map((t) => ({ teamId: t.teamId, role: t.role }));
    }
    const { page: updated } = await api.updatePagePermissions(current.id, payload);
    if (updated) wiki.upsertPage(updated);
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '保存权限失败');
  } finally {
    savingMembers.value = false;
  }
  permModalOpen.value = false;
}

/** 旧「分享 → 指定成员」深链（?perm=1）：文档载入且可编辑后自动打开权限弹窗 */
const permAutoOpened = ref(false);
watch(
  [() => route.query.perm, () => page.value, canEdit],
  async ([perm, hasPage, editable]) => {
    if (perm !== '1' || permAutoOpened.value || !hasPage || !editable) return;
    permAutoOpened.value = true;
    void router.replace({ query: { ...route.query, perm: undefined } });
    await openPermModal();
  },
  { immediate: true }
);
/** 分享弹窗里改了权限/成员后：刷新阅读页状态 */
function onShareChanged() {
  const p = page.value;
  if (!p) return;
  void wiki.loadPageContent(p.id, { force: true });
}

async function onTogglePinned() {
  const p = page.value;
  const s = space.value;
  if (!p || !s) return;
  try {
    await favoriteStore.togglePinned(p, s);
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '操作失败');
  }
}

const retrying = ref(false);
async function onRetryLoad() {
  if (retrying.value) return;
  retrying.value = true;
  try {
    await retryLoad();
  } finally {
    retrying.value = false;
  }
}

const staleDismissed = ref(false);
const showStaleBanner = computed(() => staleUpdate.value && !staleDismissed.value);

watch(
  () => page.value?.id,
  () => {
    staleDismissed.value = false;
    editorsDetail.value = null;
  }
);

const editorsModalOpen = ref(false);
const readersModalOpen = ref(false);
const historyModalOpen = ref(false);
const pageReaders = ref<{ userId: string; name: string; avatarUrl?: string; readAt: string }[]>([]);
const loadingReaders = ref(false);
const pageHistory = ref<{ revNo: number; editorId: string; editor: string; createdAt: string; isSnapshot: boolean }[]>([]);
const loadingHistory = ref(false);

/**
 * 目录懒加载来的页面对象只有元数据（editor 为空、editors 为空），
 * 正文命中缓存时不会回源详情接口，「编辑人」就会一直显示空。
 * 这里按需补一次详情元数据，且只在缺字段时请求。
 */
const editorsDetail = ref<{ id: string; name: string }[] | null>(null);

const pageEditors = computed(() => {
  const p = page.value;
  if (!p) return [];
  const list = editorsDetail.value?.length
    ? editorsDetail.value
    : p.editors?.length
      ? p.editors
      : [{ id: p.editorId, name: p.editor }];
  return list
    .filter((e) => Boolean(e.id) || Boolean(e.name))
    .map((e) => ({ id: e.id, name: normalizePersonName(e.name) }));
});

const editorsSummary = computed(() => formatPageEditorsSummary(pageEditors.value));

/** 当前页的直接子文档（已加载部分，可能需按需补拉） */
const childPages = computed(() => {
  const p = page.value;
  if (!p) return [];
  return wiki.getChildPages(p.spaceId, p.id);
});

/** 子文档总数（该层目录的服务端统计值） */
const childTotal = computed(() => {
  const p = page.value;
  if (!p) return childPages.value.length;
  return wiki.catalogTotalOf(p.spaceId, p.id);
});

const hasMoreChildren = computed(() => {
  const p = page.value;
  if (!p) return false;
  return wiki.catalogHasMoreEntries(p.spaceId, p.id);
});

const loadingChildren = ref(false);

async function ensureChildren() {
  const p = page.value;
  if (!p || wiki.isCatalogLoaded(p.spaceId, p.id)) return;
  loadingChildren.value = true;
  try {
    await wiki.ensureCatalog(p.spaceId, p.id);
  } catch {
    /* 子文档目录拿不到不影响正文：典型场景是别人分享的单篇私密文档——正文可见、
       但它所在的空间（对方的个人空间）对我不可见，目录接口会 403 */
  } finally {
    loadingChildren.value = false;
  }
}

async function loadMoreChildren() {
  const p = page.value;
  if (!p) return;
  loadingChildren.value = true;
  try {
    await wiki.loadMoreSpaceCatalog(p.spaceId, p.id);
  } finally {
    loadingChildren.value = false;
  }
}

watch(
  () => page.value?.id,
  () => void ensureChildren(),
  { immediate: true }
);

/** 用户未实质撰写：空正文 / 仅标题 / 占位文案 */
function isUnwrittenContent(content: string, title: string): boolean {
  const raw = (content || '').trim();
  if (!raw) return true;
  if (/生成中[，,].*稍候/.test(raw) && raw.length < 120) return true;

  const lines = raw
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) return true;

  // 去掉与页面标题相同的一级标题后，若无实质内容则视为未写
  const rest = lines.filter((line) => {
    const m = line.match(/^#\s+(.+)$/);
    if (!m) return true;
    return m[1].trim() !== title.trim();
  });
  if (!rest.length) return true;

  // 仅有「子文档」空壳标题也算未写
  if (rest.every((l) => /^##?\s*子文档\s*$/.test(l) || l === '---')) return true;

  return false;
}

/** 去掉与页面标题重复的文首一级标题（阅读页已有 h1） */
function stripRedundantLeadingH1(content: string, title: string): string {
  const raw = (content || '').replace(/^\uFEFF/, '');
  const m = raw.match(/^(\s*)#\s+(.+?)(\r?\n|$)/);
  if (!m) return content;
  if (m[2].trim() !== (title || '').trim()) return content;
  return raw.slice(m[0].length).replace(/^\s*\n/, '');
}

function buildChildIndexMarkdown(
  _title: string,
  spaceId: string,
  children: { id: string; title: string }[]
) {
  const links = children
    .map((c) => `- [${c.title}](${appPath(`/space/${spaceId}/page/${c.id}`)})`)
    .join('\n');
  return `## 子文档\n\n以下为本目录下的文档，点击即可打开：\n\n${links}\n`;
}

/** 「子文档」索引是拼进来的其他文档列表，不属于本文档大纲 */
const CHILD_INDEX_HEADING = '子文档';

/** 文档级字体（作者在编辑页选的）：挂在正文容器上，通过 [data-doc-font] 覆盖 --iwiki-font。
 * 只有文字型文档认这个设置；文档没选字体时**不挂**这个属性，
 * 正文与标题就跟随读者自己的字体偏好（个人设置里的那一档）。
 */
const docFont = computed(() => {
  const type = page.value?.pageType ?? '';
  if (type !== 'doc' && type !== 'md') return '';
  const value = page.value?.pageConfig?.font;
  // 文档没选字体就不挂属性：正文/标题跟随读者在「个人设置 → 字体」里的偏好。
  // （早先这里兜底成 default，等于把整篇钉死微软雅黑，读者的字体偏好就没了。）
  return typeof value === 'string' && value ? value : '';
});

/** 文档级对齐（作者在编辑页选的全文兜底）：挂在正文容器上，被 [data-align] 覆盖的段落不受它影响 */
const ui = useWikiUiStore();
/** 演示文稿：当前选中页（页面级评论按页过滤） */
const currentSlideId = ref('');
function onSlideChange(slideId: string) {
  if (slideId) currentSlideId.value = slideId;
}
/** 协同 PPT 编辑态：页面操作按钮传送到 PPT 工具栏右侧 */

/**
 * 演示文稿要整幅宽度：进入时自动收起左侧全局目录栏，离开时还原。
 * （对标 WPS / Google Slides 在阅读/放映态收起导航的做法）
 */
watch(
  () => page.value?.pageType,
  (type) => {
    if (type === 'slides') ui.collapseTreeForWideView();
    else ui.restoreTreeAfterWideView();
  },
  { immediate: true }
);

const docAlign = computed(() => {
  const type = page.value?.pageType ?? '';
  if (type !== 'doc' && type !== 'md') return '';
  const value = page.value?.pageConfig?.align;
  return typeof value === 'string' && value && value !== 'left' ? value : '';
});

/**
 * 字体等元信息实时同步已下沉到 usePageEditor（page_meta_change → 拉 meta → 并进 store 的 font），
 * PageView 与 PageEditView 共用同一条链路，这里不再重复订阅。
 */
let tocRaf = 0;

/* ---------- 三栏工作台：左大纲 / 中正文 / 右评论 ---------- */
const editorSurfaceRef = ref<InstanceType<typeof PageEditorSurface> | null>(null);
const editorHostRef = ref<HTMLElement | null>(null);
const commentsColRef = ref<HTMLElement | null>(null);

/** 共享在线文档的查看页 = 编辑态（Tiptap 协同编辑器） */
const isEditorHost = computed(() => Boolean(canEdit.value && isCollabDoc.value && !isRegisteredCourse.value && !courseContextLoading.value && !courseContextError.value));
const slidesEditorMode = computed(() => isEditorHost.value && page.value?.pageType === 'slides');
/** 全部幻灯片页 id（页面级评论的页码反查与兜底展示用） */
/**
 * 页面/文档级评论的归属：
 * - 演示文稿按页（slide:<页id>），切页即切换列表；
 * - 流程图/表格对整个文档生效（doc:<文档id>）。
 */
const pageCommentsTarget = computed(() => {
  const type = page.value?.pageType;
  if (type === 'slides') {
    return currentSlideId.value
      ? { marker: `slide:${currentSlideId.value}`, label: '幻灯片评论' }
      : { marker: '', label: '幻灯片评论' };
  }
  if (type === 'diagram') {
    return page.value ? { marker: `doc:${page.value.id}`, label: '流程图评论' } : { marker: '', label: '流程图评论' };
  }
  // 协同表格：查看页即编辑页，编辑器单元格是 textarea 无法划词，
  // 用整表级评论（对整个文档生效）；普通表格的查看页保留原有的划词评论不动
  if (type === 'table' && isEditorHost.value) {
    return page.value ? { marker: `doc:${page.value.id}`, label: '表格评论' } : { marker: '', label: '表格评论' };
  }
  return { marker: '', label: '评论' };
});

const slideIdList = computed<string[]>(() => {
  const raw = page.value?.pageConfig?.slides as { slides?: { id?: unknown }[] } | undefined;
  return Array.isArray(raw?.slides) ? raw.slides.map((item) => String(item.id ?? '')) : [];
});

/** 编辑器实例上的锚点 API（仅块编辑器模式可用） */
function blockEditorApi() {
  return editorSurfaceRef.value?.getBlockEditor?.() ?? null;
}

const tocItems = ref<OutlineItem[]>([]);
const activeTocKey = ref('');
/** 当前视口命中的锚点所属评论（评论栏高亮卡片） */
const activeAnchorCommentId = ref('');
/** 缓存「大纲 key → 标题元素」，scrollspy 与跳转共用 */
let headingEls: { key: string; el: HTMLElement }[] = [];

/** 是否显示大纲：富文档/Markdown 才有（阅读态与协同编辑态都显示在左栏） */
const hasToc = computed(() => {
  const type = page.value?.pageType ?? 'doc';
  return tocItems.value.length > 0 && (type === 'doc' || type === 'md' || type === 'universal');
});

/** 当前标题宿主：编辑态 = Tiptap / 分栏预览；阅读态 = 正文容器 */
function headingHost(): { root: HTMLElement | null; editorMode: boolean } {
  if (isEditorHost.value) {
    // 块编辑器（Tiptap）优先；Markdown 分栏协同则读右侧预览的标题 DOM
    const pm = editorHostRef.value?.querySelector<HTMLElement>('.ProseMirror');
    if (pm) return { root: pm, editorMode: true };
    return {
      root:
        editorHostRef.value?.querySelector<HTMLElement>(
          '.sl-md-split__pane--preview .sl-markdown'
        ) ?? null,
      editorMode: false,
    };
  }
  return { root: docBodyRef.value, editorMode: false };
}

/**
 * 大纲直接读渲染后的标题 DOM（阅读态 / Markdown 分栏预览）
 * 或 Tiptap 文档的标题节点（块编辑器协同态）。
 * 以真实 DOM 为准保证「目录里有的，正文里一定点得到」，并自动跟随渲染器规则。
 */
function refreshOutline() {
  const { root, editorMode } = headingHost();
  if (!root) {
    tocItems.value = [];
    headingEls = [];
    return;
  }
  const items: OutlineItem[] = [];
  headingEls = [];
  const keyOccurrences = new Map<string, number>();
  const selector = 'h1, h2, h3';
  const headings = root.querySelectorAll<HTMLElement>(selector);
  for (const heading of headings) {
    const text = heading.textContent?.trim() ?? '';
    if (!text) continue;
    if (!editorMode) {
      // 只列当前文档：跳过拼进来的「子文档」索引及其余文档链接
      if (text === CHILD_INDEX_HEADING || heading.querySelector('a[href*="/page/"]')) continue;
    }
    const level = Number(heading.tagName.slice(1));
    if (level > 3) continue;
    // 有 id（Markdown 渲染）用 id；无 id（SlDocViewer 结构化渲染）用序号 key
    const baseKey = heading.id || `idx:${items.length}`;
    const occurrence = keyOccurrences.get(baseKey) ?? 0;
    keyOccurrences.set(baseKey, occurrence + 1);
    const key = occurrence === 0 ? baseKey : `${baseKey}::${occurrence + 1}`;
    items.push({ key, level, text });
    headingEls.push({ key, el: heading });
  }
  tocItems.value = items;
}

function scheduleToc() {
  cancelAnimationFrame(tocRaf);
  tocRaf = requestAnimationFrame(() => {
    refreshOutline();
    updateSpy();
  });
}

/** 折叠评论栏：状态记在本浏览器，默认展开 */
const commentsCollapsed = ref(readCommentsCollapsed());
const coursePanels = useCourseReadingPanels(isRegisteredCourse, commentsCollapsed);
function readCommentsCollapsed(): boolean {
  try { return localStorage.getItem('iwiki-comments-collapsed') === '1'; } catch { return false; }
}
function onCommentsCollapse() {
  setCommentsCollapsed(true);
  mobileCommentsOpen.value = false;
}

/** 移动端评论抽屉（<=900px 评论栏改为覆盖式抽屉） */
const mobileCommentsOpen = ref(false);
const narrowViewport = ref(false);
let narrowMq: MediaQueryList | null = null;

function onNarrowChange(event: MediaQueryListEvent) {
  narrowViewport.value = event.matches;
  if (!event.matches) {
    mobileCommentsOpen.value = false;
  }
}

function onReduceMotionChange(event: MediaQueryListEvent) {
  reduceMotion.value = event.matches;
}

const commentsFabVisible = computed(
  () => commentsVisible.value && (narrowViewport.value || commentsCollapsedEffective.value)
);

/**
 * 窄屏（≤900px）两栏退化为「大纲横条 + 评论覆盖式抽屉」，收起状态没有意义，
 * 因此在窄屏下一律按展开处理，避免桌面端遗留的收起状态把内容藏掉。
 */
const commentsCollapsedEffective = computed(() => coursePanels.comments.value && !narrowViewport.value);

function setCommentsCollapsed(next: boolean) {
  coursePanels.comments.value = next;
  if (isRegisteredCourse.value) return;
  try { localStorage.setItem('iwiki-comments-collapsed', next ? '1' : '0'); } catch { /* ignore */ }
}

function onCommentsFab() {
  if (narrowViewport.value) {
    mobileCommentsOpen.value = !mobileCommentsOpen.value;
    return;
  }
  setCommentsCollapsed(false);
}

/** 三栏栅格：按左右栏是否在场（以及是否收起）切换列模板 */
const workbenchClass = computed(() => ({
  'doc-page__workbench--comments': canView.value && Boolean(space.value) && commentsVisible.value,
  'doc-page__workbench--comments-collapsed': commentsCollapsedEffective.value,
}));

/* ---------- 大纲跳转的滚动动画（自写缓动，可被用户滚动打断） ---------- */
/** 系统「减少动效」偏好：开启时直接落位，不做滚动/宽度动画 */
const reduceMotion = ref(false);
let reduceMotionMq: MediaQueryList | null = null;
let gotoRaf = 0;

const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

function stopGotoScroll() {
  if (gotoRaf) cancelAnimationFrame(gotoRaf);
  gotoRaf = 0;
}

/** 找元素真正的滚动容器（编辑态正文在编辑器内部滚，阅读态整页滚） */
function findScrollParent(el: HTMLElement): HTMLElement | null {
  let node: HTMLElement | null = el.parentElement;
  while (node && node !== document.body && node !== document.documentElement) {
    const overflowY = getComputedStyle(node).overflowY;
    if (
      (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') &&
      node.scrollHeight > node.clientHeight + 1
    ) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

/**
 * 跳转到正文标题。
 * 不用 href="#id"：页面存在 <base href="/">，片段链接会被解析成 `/#id`，
 * 触发路由把 `/` 重定向到 `/spaces`，直接把用户带离文档。
 *
 * 定位必须**实时重查**标题元素（正文 v-html 重渲染后缓存元素会脱离文档树，
 * 用缓存 scrollIntoView 会静默失败——「时好时坏」的根源）；滚动用 scrollTo
 * 精确落到「标题顶部 = 吸顶总高」，不用 scrollIntoView（平滑滚动易被打断、
 * 且会被 sticky 栏遮挡导致落点偏移）。
 */
function gotoHeading(key: string) {
  refreshOutline();
  const entry = headingEls.find((item) => item.key === key);
  if (!entry) return;
  outlinePinnedKey = key;
  // 滚动容器：编辑态正文在编辑器内部滚，阅读态整页滚（不能一律用 window.scrollTo，
  // 否则协同编辑态点大纲没有任何反应）
  const container = findScrollParent(entry.el);
  const rect = entry.el.getBoundingClientRect();
  const from = container ? container.scrollTop : window.scrollY;
  let delta: number;
  if (container) {
    delta = rect.top - container.getBoundingClientRect().top - 12;
  } else {
    // 吸顶总高：应用顶栏（取真实元素高度；CSS 变量是 rem，parseFloat 会解析错）
    const headerH = document.querySelector<HTMLElement>('.wiki-header')?.offsetHeight ?? 52;
    delta = rect.top - headerH - 12;
  }
  const to = Math.max(0, from + delta);
  const distance = Math.abs(to - from);

  if (reduceMotion.value || distance < 8) {
    stopGotoScroll();
    if (container) container.scrollTop = to;
    else window.scrollTo({ top: to, behavior: 'auto' });
    finishGoto(key);
    return;
  }

  // 距离越远时长越长，控制在 300–500ms；自写 rAF 缓动而不用 behavior:'smooth'：
  // 原生平滑滚动时长不可控、会被 sticky 吸顶与其它滚动打断，且中途无法同步右栏评论卡
  const duration = Math.min(500, Math.max(300, 300 + distance * 0.15));
  stopGotoScroll();
  const start = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / duration);
    const current = from + (to - from) * easeOutCubic(t);
    if (container) container.scrollTop = current;
    else window.scrollTo({ top: current, behavior: 'auto' });
    // 每帧刷新：大纲高亮走 pinned 不会跳，右栏评论卡跟着一起平滑移动
    scheduleSpy();
    if (t < 1) {
      gotoRaf = requestAnimationFrame(step);
      return;
    }
    gotoRaf = 0;
    finishGoto(key);
  };
  gotoRaf = requestAnimationFrame(step);
}

/** 跳转收尾：地址栏锚点 + 再刷一次定位 */
function finishGoto(key: string) {
  if (!isEditorHost.value) {
    // 更新地址栏但不触发路由；replaceState 不受 <base> 影响
    const next = `${location.pathname}${location.search}#${encodeURIComponent(key)}`;
    window.history.replaceState(window.history.state, '', next);
  }
  scheduleSpy();
}

/** 用户主动滚动（滚轮/触摸/键盘翻页）解除跳转高亮锁定，恢复中线判定 */
function unpinOutline() {
  outlinePinnedKey = '';
  // 用户自己滚了就立刻停掉跳转动画，别和它抢滚动条
  stopGotoScroll();
}

/* ---------- scrollspy：以屏幕中线为基准同步大纲与评论高亮 ---------- */
let spyRaf = 0;

function scheduleSpy() {
  cancelAnimationFrame(spyRaf);
  spyRaf = requestAnimationFrame(updateSpy);
}

/** 各锚点批注的视口 top（评论卡浮层定位数据源，每帧刷新） */
const anchorTopsMap = ref<Record<string, number>>({});
/** 锚点定位器是否就绪：阅读态正文已挂载 / 编辑态块编辑器实例可用。
 *  传给评论栏做「锚点失效」判定的门控——未就绪时 top 全空是常态，不能判失效。 */
const anchorSpyReady = ref(false);
/** 待提交输入卡（锚点评论）的视口 top */
const pendingTop = ref<number | null>(null);
/** 待提交锚点：阅读态持有选区 Range（跟踪位置），编辑态持 anchorJson（编辑器解析） */
const pendingAnchor = ref<{ draft: {
  text: string;
  prefix?: string;
  suffix?: string;
  startOffset?: number;
  endOffset?: number;
  anchorJson?: string;
}; range?: Range | null } | null>(null);

/* ---------- 万能文档 PDF 嵌入块的按页评论 ---------- */
/** 只读块编辑器实例：goEmbedPage（点页级评论卡自动翻页） */
const viewBlockEditorRef = ref<InstanceType<typeof SlBlockEditor> | null>(null);
/** 各 PDF 嵌入块当前显示页（翻页事件驱动）：页级评论卡的显隐与归属据此切换 */
const embedCurrentPage = ref<Record<string, number>>({});
function onEmbedPageChange(payload: { blockId: string; page: number }) {
  embedCurrentPage.value = { ...embedCurrentPage.value, [payload.blockId]: payload.page };
}
/** 「评论当页」按钮：构造按页锚点的待提交输入卡（复用选区评论的同一套提交流程） */
function onEmbedPageComment(payload: { blockId: string; blockName: string; page: number }) {
  if (!commentsVisible.value) return;
  pendingAnchor.value = {
    draft: {
      text: `《${payload.blockName}》第 ${payload.page} 页`,
      anchorJson: buildEmbedPageAnchorJson(payload.blockId, 'pdf', payload.page),
      startOffset: -1,
      endOffset: -1,
    },
  };
  ensureCommentsPanelOpen();
  scheduleSpy();
}
/** 按页锚点 → PDF 块的视口 top（浮层定位与 pending 卡共用；阅读态查 DOM 即可） */
function embedBlockTop(anchorJson: string): number | null {
  const parsed = parseEmbedPageAnchor(anchorJson);
  if (!parsed) return null;
  const host = docBodyRef.value ?? editorHostRef.value ?? document.querySelector('.doc-article');
  const block = host?.querySelector<HTMLElement>(
    `[data-embed-block="${CSS.escape(parsed.blockId)}"]`
  );
  if (!block) return null;
  // 页级评论锚定 viewer 的「当前可见区」而非块顶：块内是整个 PDF（连续滚动），
  // 用户往往停在后面的页，块顶远在视口上方——锚到块顶会把评论卡/输入卡甩出侧栏顶部被裁掉。
  return Math.max(block.getBoundingClientRect().top, 0);
}
/** 会话内再次跳转（RAG 引用二次点击）：直接让预览翻页 */
watch(() => route.query.page, (value) => {
  const page = Number(value);
  if (page > 0) originalPreviewRef.value?.go(page);
});

/* ---- 资源登记页的原文件预览：按页评论 + ?page=N 深链（RAG/AI 引用跳入） ---- */
const originalPreviewRef = ref<{ go: (page: number) => void } | null>(null);
const originalPreviewBlockId = computed(() =>
  registeredResource.value ? `resource-preview-${registeredResource.value.id}` : undefined,
);
const resourcePreviewInitialPage = computed(() => {
  const page = Number(route.query.page);
  return Number.isInteger(page) && page > 0 ? page : undefined;
});
/** 与万能文档嵌入块同一 pendingAnchor 流：整页作为一个锚点（一页=一张图） */
function onResourcePreviewCommentPage(page: number) {
  if (!commentsVisible.value || !registeredResource.value) return;
  const blockId = originalPreviewBlockId.value;
  if (!blockId) return;
  pendingAnchor.value = {
    draft: {
      text: `《${registeredResource.value.title}》第 ${page} 页`,
      anchorJson: buildEmbedPageAnchorJson(blockId, 'pdf', page),
      startOffset: -1,
      endOffset: -1,
    },
  };
  ensureCommentsPanelOpen();
  scheduleSpy();
}
/** 会话内再次跳转（RAG 引用二次点击）：直接让预览翻页 */
watch(() => route.query.page, (value) => {
  const page = Number(value);
  if (page > 0) originalPreviewRef.value?.go(page);
});

/** 点击大纲跳转后的高亮锁定：跳到的章节立即高亮，用户主动滚动后才恢复中线判定 */
let outlinePinnedKey = '';

function updateSpy() {
  // 跳转锁定：目标章节强制高亮（避免短章节时「中线以上最近」判到下一章）
  if (outlinePinnedKey) {
    activeTocKey.value = outlinePinnedKey;
  } else {
    const centerLine = window.innerHeight / 2;
    // 大纲：中线以上最近的标题即当前章节；页面顶部高亮第一个可见标题
    let active = '';
    let bestDist = Infinity;
    for (const { key, el } of headingEls) {
      const dist = centerLine - el.getBoundingClientRect().top;
      if (dist >= 0 && dist < bestDist) {
        bestDist = dist;
        active = key;
      }
    }
    if (!active && headingEls.length) {
      const first = headingEls[0]!.el.getBoundingClientRect();
      if (first.bottom > 0) active = headingEls[0]!.key;
    }
    activeTocKey.value = active;
  }
  // 评论：锚点视口位置 → 右栏卡片定位数据；离中线最近者高亮
  const centerLine = window.innerHeight / 2;
  const blockApi = isEditorHost.value ? blockEditorApi() : null;
  anchorSpyReady.value = blockApi ? true : !isEditorHost.value && Boolean(docBodyRef.value);
  const tops: Record<string, number> = {};
  let nearestId = '';
  let nearestDist = Infinity;
  const resolveAnchorTop = (annotation: PageAnnotation): number | null => {
    // 按页评论：锚定的是 PDF 嵌入块本身——阅读态查 data-embed-block DOM，编辑态问编辑器块锚点矩形
    if (parseEmbedPageAnchor(annotation.anchorJson)) {
      if (blockApi?.getAnchorRect) {
        return blockApi.getAnchorRect(annotation.anchorJson, annotation.quote)?.top ?? null;
      }
      return embedBlockTop(annotation.anchorJson);
    }
    if (blockApi) {
      // 编辑态：Yjs 锚点优先；查看态创建的锚点（无 anchorJson）由 quote 文本搜索兜底
      return blockApi.getAnchorRect?.(annotation.anchorJson, annotation.quote)?.top ?? null;
    }
    const mark = docBodyRef.value?.querySelector<HTMLElement>(
      `mark[data-anno-id="${annotation.id}"]`
    );
    return mark ? mark.getBoundingClientRect().top : null;
  };
  for (const annotation of [...anchorAnnotations.value, ...embedPageAnnotations.value]) {
    const top = resolveAnchorTop(annotation);
    if (top == null) continue;
    tops[annotation.id] = top;
    const dist = Math.abs(top - centerLine);
    if (dist < nearestDist) {
      nearestDist = dist;
      nearestId = annotation.commentId ?? '';
    }
  }
  anchorTopsMap.value = tops;
  activeAnchorCommentId.value = nearestId;
  // 待提交输入卡位置：阅读态跟选区 Range，编辑态跟 Yjs 锚点
  const pending = pendingAnchor.value;
  if (!pending) {
    pendingTop.value = null;
  } else if (pending.range) {
    pendingTop.value = pending.range.getBoundingClientRect().top;
  } else if (pending.draft.anchorJson) {
    // 锚定位置解析不出（如资源页预览块尚未布局）时固定在面板顶部：输入卡必须可见
    pendingTop.value =
      blockApi?.getAnchorRect?.(pending.draft.anchorJson, pending.draft.text)?.top ??
      embedBlockTop(pending.draft.anchorJson) ?? 0;
  } else {
    pendingTop.value = null;
  }
}

/** 忽略左右两栏内部的滚动，只响应正文（window / 编辑器内部容器）滚动 */
function onDocScrollCapture(event: Event) {
  const target = event.target;
  if (target instanceof Element) {
    if (commentsColRef.value?.contains(target)) return;
  }
  scheduleSpy();
}

/* ---------- 评论联动：选中文本 → 右栏等高输入卡（✅ 发表 / ❌ 取消） ---------- */

/** 阅读态浮条「评论」：记下选区与 Range，右栏在对应行高位置浮出输入卡 */
function onToolbarComment(selection: SelectionInfo) {
  if (!commentsVisible.value) return;
  const domSelection = window.getSelection();
  const range =
    domSelection && domSelection.rangeCount > 0 ? domSelection.getRangeAt(0).cloneRange() : null;
  pendingAnchor.value = {
    draft: {
      text: selection.text,
      prefix: selection.prefix,
      suffix: selection.suffix,
      startOffset: selection.startOffset,
      endOffset: selection.endOffset,
    },
    range,
  };
  ensureCommentsPanelOpen();
  scheduleSpy();
}

/** 协同块编辑器气泡「评论」：选区文本 + Yjs 锚点编码 */
function onEditorComment(payload: { text: string; anchorJson: string }) {
  if (!commentsVisible.value) return;
  pendingAnchor.value = {
    draft: { text: payload.text, anchorJson: payload.anchorJson, startOffset: -1, endOffset: -1 },
  };
  ensureCommentsPanelOpen();
  scheduleSpy();
}

/** 输入卡 ✅：创建评论 + 锚点批注（body 为空，只记位置） */
async function submitPendingAnchor(content: string, commentType: 'comment' | 'question' = 'comment') {
  const pending = pendingAnchor.value;
  const current = page.value;
  if (!pending || !current) return;
  try {
    const { comment } = await api.createPageComment(current.id, content, null, commentType);
    const draft = pending.draft;
    await api.createPageAnnotation(current.id, {
      quote: draft.text,
      prefix: draft.prefix ?? '',
      suffix: draft.suffix ?? '',
      startOffset: draft.startOffset ?? -1,
      endOffset: draft.endOffset ?? -1,
      body: '',
      commentId: comment.id,
      anchorJson: draft.anchorJson ?? '',
    });
    pendingAnchor.value = null;
    await commentsSidebarRef.value?.reload();
    await nextTick();
    commentsSidebarRef.value?.focusComment(comment.id);
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '发表评论失败');
  }
}

/** 评论栏收起/移动端抽屉关闭时，先展开再定位，保证用户看得到结果 */
function ensureCommentsPanelOpen() {
  if (narrowViewport.value) mobileCommentsOpen.value = true;
  else if (commentsCollapsedEffective.value) setCommentsCollapsed(false);
}

/** 点正文红虚线 / 评论卡引用：滚动正文到锚点 + 短暂强调 + 评论栏定位 */
function focusAnchorComment(annotation: PageAnnotation) {
  if (!annotation.commentId) return;
  ensureCommentsPanelOpen();
  commentsSidebarRef.value?.focusComment(annotation.commentId);
  // 按页评论：滚到 PDF 块 + 自动翻到评论所在页（阅读态走只读编辑器，编辑态走协同编辑器）
  const embedPage = parseEmbedPageAnchor(annotation.anchorJson);
  if (embedPage) {
    const flipped =
      viewBlockEditorRef.value?.goEmbedPage(embedPage.blockId, embedPage.page) ||
      blockEditorApi()?.goEmbedPage?.(embedPage.blockId, embedPage.page) ||
      false;
    const host = docBodyRef.value ?? editorHostRef.value;
    const block = host?.querySelector<HTMLElement>(
      `[data-embed-block="${CSS.escape(embedPage.blockId)}"]`
    );
    block?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (!flipped && !block) window.alert('该评论锚定的嵌入块已不在正文中');
    return;
  }
  const blockApi = isEditorHost.value ? blockEditorApi() : null;
  if (blockApi) {
    if (blockApi.scrollToAnchor?.(annotation.anchorJson, annotation.quote)) {
      blockApi.flashAnchor?.(annotation.id);
    }
    return;
  }
  const mark = docBodyRef.value?.querySelector<HTMLElement>(
    `mark[data-anno-id="${annotation.id}"]`
  );
  if (mark) {
    mark.scrollIntoView({ behavior: 'smooth', block: 'center' });
    mark.classList.add('anno-mark--flash');
    window.setTimeout(() => mark.classList.remove('anno-mark--flash'), 2200);
  }
}

/** 评论卡「引用原文」点击：按评论找锚点 */
function onLocateAnchor(commentId: string) {
  const annotation = anchorAnnotations.value.find((item) => item.commentId === commentId);
  if (annotation) focusAnchorComment(annotation);
}

/** 点击正文里的锚点标记（Tiptap decoration） */
function onEditorAnchorClick(annotationId: string) {
  const annotation = docAnnotations.value.find((item) => item.id === annotationId);
  if (annotation?.commentId) focusAnchorComment(annotation);
}

/** 富文档若保存了结构化正文，阅读端直接渲染它，不再走 Markdown 往返 */
const hasStructuredDoc = computed(() => {
  const type = page.value?.pageType ?? 'doc';
  // 富文档与万能文档都是块文档（pageConfig.doc），共用结构化渲染
  if (type !== 'doc' && type !== 'universal') return false;
  const doc = page.value?.pageConfig?.doc as { content?: unknown } | undefined;
  return Array.isArray(doc?.content);
});

/** 富文档/Markdown 才有 Markdown 源可直接导出；结构化类型走纯文本投影 */
const isMarkdownPage = computed(() => {
  const type = page.value?.pageType ?? 'doc';
  return type === 'doc' || type === 'md';
});
const pageTypeLabel = computed(() => {
  const type = page.value?.pageType ?? 'doc';
  return PAGE_TYPE_OPTIONS.find((option) => option.type === type)?.label ?? '富文档';
});
/**
 * 排版式 PDF 导出（不是浏览器打印）：简历与富文档 / Markdown 都在浏览器里
 * 直接排版出白底黑字的 A4 矢量 PDF——浏览器打印会带页眉页脚、受暗色模式
 * 影响整页变黑、版式还依赖用户的打印设置。其他类型保持原打印式导出。
 */
const pdfExporter = computed(() => {
  const type = page.value?.pageType ?? 'doc';
  if (type === 'resume') {
    // 按需加载排版库：pdf-lib + fontkit 有 1MB 左右，不该跟着每个页面一起进首屏
    return async () => {
      const { exportResumePdf } = await import('@/services/resume-pdf');
      await exportResumePdf(page.value?.pageConfig, page.value?.title ?? '简历');
    };
  }
  if (type === 'doc' || type === 'md') {
    return async () => {
      const { exportDocumentPdf } = await import('@/services/doc-pdf');
      await exportDocumentPdf(page.value?.title ?? '文档', page.value?.content ?? '');
    };
  }
  return undefined;
});

/** 结构化页面的纯文本导出：取阅读区可见文本，避免导出空文件 */
const plainTextExport = computed(() => {
  const body = docBodyRef.value?.innerText ?? '';
  return body.trim() || page.value?.title || '';
});

const displayContent = computed(() => {
  const p = page.value;
  if (!p) return '';
  const kids = childPages.value;
  if (kids.length && isUnwrittenContent(p.content, p.title)) {
    return buildChildIndexMarkdown(p.title, p.spaceId, kids);
  }
  // wikilink 预解析（FM 规范 §3.4）：[[…]] → 标准链接（复用 sl-md-wiki-link 内链渲染与 SPA 路由）。
  // 索引未含的链接保留原文（内容刚改、索引未收敛），下轮渲染自然恢复。
  return applyWikilinks(stripRedundantLeadingH1(p.content, p.title), pageLinkItems.value);
});

/* ---------- wikilink 预解析与反向链接（FM 规范 §3.4 / §6，总体计划 M1） ---------- */

const pageLinkItems = ref<PageLinkItem[]>([]);
const pageBacklinks = ref<
  { pageId: string; title: string; spaceId: string; spaceName: string; updatedAt: string }[]
>([]);

// 文档切换即拉取出链 + 反链；竞态守卫（旧响应晚到不得覆盖新文档）；失败静默（索引稍后收敛）
watch(
  () => page.value?.id,
  (id) => {
    pageLinkItems.value = [];
    pageBacklinks.value = [];
    if (!id) return;
    void api
      .getPageLinks(id)
      .then((r) => {
        if (page.value?.id === id) pageLinkItems.value = r.links;
      })
      .catch(() => {});
    void api
      .getPageBacklinks(id)
      .then((r) => {
        if (page.value?.id === id) pageBacklinks.value = r.backlinks;
      })
      .catch(() => {});
  },
  { immediate: true }
);

watch(
  () => page.value?.id,
  () => {
    if (wiki.allUsers.length === 0) {
      void wiki.loadUsers();
    }
  },
  { immediate: true }
);

/** 正文渲染完成后重建大纲：以真实标题 DOM/编辑器文档为准，保证目录项一定可跳转。
 *  协同编辑态还要跟随本地输入（Markdown 投影）与远端协同事务（collabTick）实时重建。 */
watch(
  [
    () => page.value?.id,
    displayContent,
    () => resolving.value,
    isEditorHost,
    () => pageEditor.content.value,
    pageEditor.collabTick,
  ],
  () => scheduleToc(),
  { immediate: true, flush: 'post' }
);
/**
 * 正文被外部改动（回档 / 他人发布 / 冲突处理 / 阅读页剪切）：重拉这篇文档的正文。
 * 普通文档不走协同通道，meta 广播又不含正文，没有这条链路时回档后阅读页会一直显示旧内容。
 */
const offPageContentSync = onPageContentChange((changedId) => {
  const p = page.value;
  if (!p || p.id !== changedId) return;
  void wiki.loadPageContent(p.id, { force: true });
  void refreshAnnotations();
});

/**
 * 大纲并入目录侧栏（目录/大纲双 Tab，桌面与移动一致）：
 * 把当前文档的大纲发布给 WikiTreeSidebar；无标题结构的文档侧栏不出现大纲 Tab。
 */
const mobileOutlinePublish = computed(() =>
  hasToc.value && tocItems.value.length
    ? { items: tocItems.value, activeKey: activeTocKey.value, jump: (item: OutlineItem) => gotoHeading(item.key) }
    : null,
);
watch(mobileOutlinePublish, value => publishMobileOutline(value));
onMounted(() => publishMobileOutline(mobileOutlinePublish.value));
onUnmounted(() => publishMobileOutline(null));

onMounted(() => {
  scheduleToc();
  document.addEventListener('scroll', onDocScrollCapture, { capture: true, passive: true });
  window.addEventListener('wheel', unpinOutline, { passive: true });
  window.addEventListener('touchmove', unpinOutline, { passive: true });
  window.addEventListener('keydown', onScrollKeydown);
  narrowMq = window.matchMedia('(max-width: 900px)');
  narrowViewport.value = narrowMq.matches;
  narrowMq.addEventListener('change', onNarrowChange);
  reduceMotionMq = window.matchMedia('(prefers-reduced-motion: reduce)');
  reduceMotion.value = reduceMotionMq.matches;
  reduceMotionMq.addEventListener('change', onReduceMotionChange);
  updateSpy();
});
onUnmounted(() => {
  offPageContentSync();
  cancelAnimationFrame(tocRaf);
  cancelAnimationFrame(spyRaf);
  stopGotoScroll();
  document.removeEventListener('scroll', onDocScrollCapture, { capture: true } as EventListenerOptions);
  window.removeEventListener('wheel', unpinOutline);
  window.removeEventListener('touchmove', unpinOutline);
  window.removeEventListener('keydown', onScrollKeydown);
  narrowMq?.removeEventListener('change', onNarrowChange);
  narrowMq = null;
  reduceMotionMq?.removeEventListener('change', onReduceMotionChange);
  reduceMotionMq = null;
});

/** 键盘翻页/方向键滚动也解除锁定（普通输入不打扰） */
function onScrollKeydown(event: KeyboardEvent) {
  const keys = ['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', ' ', 'Spacebar'];
  if (keys.includes(event.key)) unpinOutline();
}

/** 批注（含评论锚点）变化后重新渲染高亮并刷新右栏卡片定位 */
watch(
  () => docAnnotations.value,
  () => {
    scheduleToc();
    scheduleSpy();
  },
  { deep: true }
);

/** 正文渲染是异步的（SlDocViewer/Markdown 挂载晚于批注加载）：正文变化后补一次高亮重绘 */
watch(
  [displayContent, () => page.value?.pageConfig?.doc, isEditorHost],
  () => {
    void nextTick(() => annotationLayer.repaint());
  },
  { flush: 'post' }
);

/** 协同编辑态：编辑器重挂载/映射表就绪晚于批注加载，延迟再补一次度量 */
watch(editorCommentAnchors, () => {
  scheduleSpy();
  window.setTimeout(scheduleSpy, 900);
});

function openEditorsModal() {
  editorsModalOpen.value = true;
  void hydrateEditors();
}

/** 历史版本回滚成功：重新拉取正文，阅读页立即展示回滚后的内容 */
async function onRolledBack(restoredPage: import('@/stores/wiki').WikiPage) {
  // 使用事务返回的正文，避免二次请求失败后沿用旧缓存（包括恢复为空正文）。
  wiki.upsertPage(restoredPage);
  const { putCachedPageContent } = await import('@/services/page-content-cache');
  await putCachedPageContent({ id: restoredPage.id, content: restoredPage.content, updatedAt: restoredPage.updatedAt });
  if (page.value?.id !== restoredPage.id) return;
  pageHistory.value = [];
  await hydrateEditors();
}

/** 打开「文档编辑人」时总是刷新一次 meta：保证新出现的协同编辑者（编辑过的人）即时入列 */
async function hydrateEditors() {
  const p = page.value;
  if (!p) return;
  loadingHistory.value = true;
  try {
    const [metaResult, historyResult] = await Promise.all([
      api.getPageMeta(p.id),
      api.getPageHistory(p.id),
    ]);
    if (page.value?.id !== p.id) return;
    if (metaResult.page.editors?.length) editorsDetail.value = metaResult.page.editors;
    pageHistory.value = historyResult.revisions;
  } catch {
    /* 补全失败不阻塞弹窗，已有创建者兜底 */
  } finally {
    loadingHistory.value = false;
  }
}

async function openReadersModal() {
  if (!page.value || !wiki.canViewReaders(page.value)) return;

  loadingReaders.value = true;
  try {
    const readers = await wiki.getPageReaders(page.value.id);
    pageReaders.value = readers.map((r) => ({ ...r, name: normalizePersonName(r.name) }));
    readersModalOpen.value = true;
  } catch (error) {
    console.error('Failed to load readers:', error);
    // 可以在这里添加用户友好的错误提示，例如使用 toast notification
    // SlMessage.error('加载读者列表失败，请稍后重试');
  } finally {
    loadingReaders.value = false;
  }
}

function openChild(child: { spaceId: string; id: string }) {
  router.push({ name: 'page', params: { spaceId: child.spaceId, pageId: child.id } });
}

function onMarkdownNavigate(path: string) {
  const clean = path.split('?')[0].split('#')[0];
  const controlledFile = clean.match(/^\/(?:api|iwiki-api)\/course-resources\/resources\/([^/]+)\/file\/?$/);
  if (controlledFile && courseContext.value?.library) {
    try { void downloadCourseResources([decodeURIComponent(controlledFile[1])]); } catch { courseNotice.value = '文件链接无效。'; }
    return;
  }
  // 附件/上传文件下载链接：直接走浏览器下载，不走 SPA 路由
  // （生产环境路径带 /iwiki-api 前缀，故按 /uploads/files/ 片段识别）
  if (clean.startsWith('/api/uploads/') || clean.includes('/uploads/files/')) {
    window.location.href = clean;
    return;
  }
  // /space/:spaceId/page/:pageId（相对路径已在渲染层解析为绝对路径）
  const m = clean.match(/\/space\/([^/]+)\/page\/([^/]+)\/?$/);
  if (m) {
    let pageId = m[2];
    try { pageId = decodeURIComponent(m[2]); } catch { /* 保留原文 */ }
    // 页面 ID 真实存在 → 直接跳转（既有行为），空间用页面自身的真实 spaceId
    // （历史迁移可能只在链接里写了已废弃的父空间 space-code-wiki，用它会 404）
    const targetPage = wiki.getPage(pageId);
    if (targetPage) {
      router.push({ name: 'page', params: { spaceId: targetPage.spaceId, pageId } });
      return;
    }
    // ID 不存在 → 当作「标题/文件名」型站内链接（如 ./流式输出、./API参考.md），
    // 在可访问页面里按标题匹配真实页面
    const hit = findPageByTitleToken(wiki.getAccessiblePages(), pageId, m[1]);
    if (hit) {
      router.push({ name: 'page', params: { spaceId: hit.spaceId, pageId: hit.id } });
      return;
    }
  } else if (/\.(md|markdown|txt)$/i.test(clean)) {
    // 目录型/文件型相对链接（如 ../design-system/00-设计系统规范.md）→ 按 basename 匹配标题
    const token = titleTokenFromHref(clean);
    const hit = token ? findPageByTitleToken(wiki.getAccessiblePages(), token, space.value?.id) : undefined;
    if (hit) {
      router.push({ name: 'page', params: { spaceId: hit.spaceId, pageId: hit.id } });
      return;
    }
  }
  const routePath = normalizeAppRoute(path.startsWith('/') ? path : `/${path}`);
  router.push(routePath);
}

/* ---------- 公共词库 · 正文术语高亮 ---------- */
const {
  terms: glossaryTerms,
  version: glossaryVersion,
  ensureLoaded: ensureGlossaryLoaded,
} = useGlossary();

/** 悬停提示：展示解释 + 「查看关联文档」（无权/已删除文档只显示解释） */
const glossaryTip = ref<GlossaryHighlightTerm | null>(null);
const glossaryTipPos = ref({ top: 0, left: 0 });
/** 与 .doc-glossary-tip 的尺寸保持一致，用于视口边界收敛（右侧限宽 / 下方放不下时上翻） */
const GLOSSARY_TIP_WIDTH = 288;
const GLOSSARY_TIP_HEIGHT = 132;

/**
 * 把已加载的词条套用到正文：只处理文本节点，不改标签名/属性值。
 *
 * 逐个渲染器分别取根：
 * - .sl-markdown      Markdown / 富文档阅读渲染
 * - .sl-doc-viewer    结构化正文（表格 / 流程图 / 简历等的阅读渲染）
 * - .sl-live          共享在线文档的编辑器（阅读页即编辑器，这里只加标注 span，
 *                     序列化时会被当作普通文本，不污染正文）
 * 块编辑器（.sl-block，万能文档）不在这里处理：它由 ProseMirror 装饰负责，
 * 直接往编辑器 DOM 里塞 span 会被 ProseMirror 冲掉。
 */
const GLOSSARY_ROOTS = ['.sl-markdown', '.sl-doc-viewer', '.sl-live'] as const;

function applyGlossary() {
  if (!glossaryTerms.value.length) return;
  const hosts = [docBodyRef.value, editorHostRef.value].filter((el): el is HTMLElement => !!el);
  for (const host of hosts) {
    for (const sel of GLOSSARY_ROOTS) {
      host.querySelectorAll<HTMLElement>(sel).forEach((root) => {
        if (root.closest('[aria-hidden="true"]')) return;
        // 先清掉上一轮标注再重标：保证「块内只标一次 / 全篇上限」的计数从零开始，
        // 否则已标注的 span 会被跳过、名额不回收，同一段又冒出一个标注。
        clearGlossaryHighlight(root);
        applyGlossaryHighlight(root, glossaryTerms.value);
      });
    }
  }
}

/** 正文渲染完成后套用高亮；词库懒加载（首次进阅读页才拉），拉回来经 glossaryVersion 再套一次 */
function refreshGlossary() {
  void nextTick().then(() => {
    applyGlossary();
    if (!glossaryTerms.value.length) void ensureGlossaryLoaded();
  });
}

watch([() => page.value?.id, displayContent, glossaryVersion], refreshGlossary, {
  immediate: true,
  flush: 'post',
});

/**
 * 共享在线文档：正文就是编辑器，用户敲字后重渲染会把标注冲掉。
 * 监听编辑器 DOM 变化，停手 800ms 后重新套一遍（纯标注，不改内容）。
 */
let glossaryObserver: MutationObserver | null = null;
let glossaryReapplyTimer: number | null = null;
watch(editorHostRef, (host) => {
  glossaryObserver?.disconnect();
  glossaryObserver = null;
  if (!host || typeof MutationObserver === 'undefined') return;
  glossaryObserver = new MutationObserver(() => {
    if (glossaryReapplyTimer !== null) window.clearTimeout(glossaryReapplyTimer);
    glossaryReapplyTimer = window.setTimeout(() => {
      glossaryReapplyTimer = null;
      applyGlossary();
    }, 800);
  });
  glossaryObserver.observe(host, { childList: true, subtree: true, characterData: true });
  void nextTick().then(() => applyGlossary());
});
onBeforeUnmount(() => {
  cancelGlossaryHide();
  glossaryObserver?.disconnect();
  if (glossaryReapplyTimer !== null) window.clearTimeout(glossaryReapplyTimer);
});
// immediate 那次跑在 setup 阶段（正文 DOM 还没挂载），挂载后再补一次
onMounted(refreshGlossary);

function openGlossaryDoc(term: GlossaryHighlightTerm | null | undefined) {
  if (!term?.docReadable || !term.docId || !term.docSpaceId) return;
  glossaryTip.value = null;
  router.push({ name: 'page', params: { spaceId: term.docSpaceId, pageId: term.docId } });
}

/** 鼠标离开术语后延迟收起：给「从术语移到提示框」留出过桥时间 */
let glossaryHideTimer: number | null = null;
function cancelGlossaryHide() {
  if (glossaryHideTimer !== null) {
    window.clearTimeout(glossaryHideTimer);
    glossaryHideTimer = null;
  }
}
function scheduleGlossaryHide() {
  cancelGlossaryHide();
  glossaryHideTimer = window.setTimeout(() => {
    glossaryHideTimer = null;
    glossaryTip.value = null;
  }, 140);
}

/**
 * 指针移出术语即收起。
 * 只靠容器的 mouseleave 是不够的：在正文里随便挪一下并不算离开容器，
 * 提示会一直挂在那里（提示框 Teleport 到 body 之后更是连容器都管不到它了）。
 * 例外：指针移进「同一个术语」内部，或移进提示框上，都不收。
 */
function onDocBodyMouseOut(event: MouseEvent) {
  const from = (event.target as HTMLElement | null)?.closest?.('.iwiki-glossary') as
    | HTMLElement
    | null;
  if (!from) return;
  const to = event.relatedTarget as HTMLElement | null;
  if (to && (from.contains(to) || to.closest?.('.doc-glossary-tip'))) return;
  scheduleGlossaryHide();
}

function onDocTouchGlossary(event: PointerEvent) {
  if (event.pointerType !== 'touch') return;
  const term = (event.target as HTMLElement | null)?.closest('.iwiki-glossary');
  if (!term) { glossaryTip.value = null; return; }
  onDocBodyMouseOver(event);
}
function closeTouchGlossary(event: Event) {
  if (event.type === 'pointerdown' && (event.target as HTMLElement | null)?.closest('.iwiki-glossary,.doc-glossary-tip')) return;
  glossaryTip.value = null;
}
onMounted(() => { window.addEventListener('scroll', closeTouchGlossary, true); document.addEventListener('pointerdown', closeTouchGlossary); });
onBeforeUnmount(() => { window.removeEventListener('scroll', closeTouchGlossary, true); document.removeEventListener('pointerdown', closeTouchGlossary); });
function onDocBodyMouseOver(event: MouseEvent) {
  const el = (event.target as HTMLElement | null)?.closest?.('.iwiki-glossary') as
    | HTMLElement
    | null;
  if (!el) return;
  cancelGlossaryHide();
  const term = glossaryTerms.value.find((item) => item.id === el.dataset.glossaryId);
  if (!term) return;
  const rect = el.getBoundingClientRect();
  // 视口下方放不下时翻到术语上方，避免提示被裁掉
  const below = rect.bottom + GLOSSARY_TIP_HEIGHT + 8 <= window.innerHeight;
  glossaryTipPos.value = {
    top: below ? rect.bottom + 8 : Math.max(8, rect.top - GLOSSARY_TIP_HEIGHT - 8),
    left: Math.max(8, Math.min(rect.left, window.innerWidth - GLOSSARY_TIP_WIDTH - 8)),
  };
  glossaryTip.value = term;
}

function formatReadTime(readAt: string): string {
  const date = new Date(readAt);
  const now = new Date();
  const diff = now.getTime() - date.getTime();
  
  // 1小时内显示"刚刚"
  if (diff < 60 * 60 * 1000) {
    return '刚刚';
  }
  
  // 24小时内显示"X小时前"
  if (diff < 24 * 60 * 60 * 1000) {
    const hours = Math.floor(diff / (60 * 60 * 1000));
    return `${hours}小时前`;
  }
  
  // 30天内显示"X天前"
  if (diff < 30 * 24 * 60 * 60 * 1000) {
    const days = Math.floor(diff / (24 * 60 * 60 * 1000));
    return `${days}天前`;
  }
  
  // 超过30天显示具体日期
  return date.toLocaleDateString('zh-CN');
}
</script>

<template>
  <PageStaleBanner
    :visible="showStaleBanner"
    @reload="reloadForUpdate"
    @dismiss="staleDismissed = true"
  />
  <div v-if="notFound" class="doc-page__empty">
    <ResourceNotFound
      title="页面不存在"
      description="该文档不存在、已被删除，或链接中的空间与文档不匹配。"
    >
      <SlButton @click="goSpaces">返回文档首页</SlButton>
    </ResourceNotFound>
  </div>
  <!-- 加载失败优先于 page 分支：侧栏目录树会把文档骨架写进 store（有标题、无正文），
       若先命中 page 分支，正文会静默渲染成空白，且用户看不到任何错误与重试入口。 -->
  <!-- 403：文档存在但没权限。重试没有任何意义，所以要单独给出口 -->
  <div v-else-if="permissionDenied" class="doc-page__empty">
    <ResourceNotFound
      title="无权查看此文档"
      description="这篇文档对你不可见。可以联系文档负责人开通权限，或请对方把文档设为公开后重新打开链接。"
      :code="null"
    >
      <SlButton variant="secondary" @click="goSpaces">返回文档首页</SlButton>
    </ResourceNotFound>
  </div>
  <div v-else-if="loadError" class="doc-page__empty">
    <ResourceNotFound
      title="文档加载失败"
      :description="loadError"
      :code="null"
    >
      <SlButton :disabled="retrying" @click="onRetryLoad">
        {{ retrying ? '重试中…' : '重试' }}
      </SlButton>
      <SlButton variant="secondary" @click="goSpaces">返回文档首页</SlButton>
    </ResourceNotFound>
  </div>
  <div v-else-if="page" class="doc-page">
    <!-- 位置面包屑由全局顶栏（WikiHeader）承载，正文区不再单独放一行 -->
    <div class="doc-page__workbench" :class="workbenchClass">
      <!-- 大纲已并入左侧目录侧栏（目录/大纲双 Tab，见 WikiTreeSidebar），不再单独成列 -->
      <!-- 中栏：正文（阅读渲染 / 协同编辑器） -->
      <div class="doc-page__main" :class="{ 'doc-page__main--wide': page.pageType === 'slides', 'doc-page__main--course': isRegisteredCourse }">
        <PermissionGate v-if="!canView" :page="page" />
        <article
          v-else-if="space"
          class="doc-article iwiki-animate-in"
          :class="{ 'doc-article--nocopy': disableCopyOn, 'doc-article--wide': page.pageType === 'slides', 'doc-article--course': isRegisteredCourse }"
        >
        <!-- 演示文稿编辑态：整行隐藏（标题以首页为准，操作按钮传送到 PPT 工具栏右侧） -->
        <header
          v-show="!slidesEditorMode"
          class="doc-article__header"
        >
          <div class="doc-article__header-main">
            <RouterLink
              v-if="isExperienceContent"
              class="doc-article__experience-back"
              :to="{
                name: 'growth',
                query: { space: growthExperienceRoot?.id, ...(experienceGuideKey ? {} : { tab: 'featured' }) },
              }"
            >
              ← 返回{{ experienceGuideKey ? '专题指南' : '精华帖子' }}
            </RouterLink>
            <!-- 标题：协同文档编辑态由编辑器区统一展示；阅读态显示 h1。
                 普通（normal）文档没有内嵌编辑器，即使可编辑也始终显示 h1，避免标题凭空消失。
                 标题与正文同用文档字体（含 default 档）：标题是文档内容，两端呈现必须一致 -->
            <h1 v-if="!isRegisteredCourse && (!canEdit || !isCollabDoc)" class="doc-article__title" :data-doc-font="docFont || undefined">{{ page.title }}</h1>
            <!-- 演示文稿：标题以首页标题为准，且要把标题区空间让给画布 -->
            <div v-if="!(isEditorHost && page.pageType === 'slides')" class="doc-article__meta">
              <PageTypeBadge :type="page.pageType" />
              <button
                type="button"
                class="doc-article__editors"
                :class="{ 'doc-article__editors--link': pageEditors.length > 0 }"
                @click="openEditorsModal"
              >
                编辑人：{{ editorsSummary.label }}
              </button>
              <span class="doc-article__dot" />
              <time>{{ page.updatedAt }}</time>
              <span class="doc-article__dot" />
              <span>{{ page.viewCount }} 次阅读</span>
              <button
                v-if="page && !isPersonalDoc && wiki.canViewReaders(page)"
                type="button"
                class="doc-article__readers"
                @click="openReadersModal"
              >
                查看读者
              </button>
              <SlTag>{{ wiki.visibilityLabel(page.visibility) }}</SlTag>
            </div>
          </div>
          </header>
        <!-- 同一条操作工具栏：左侧课程板块动作（贡献/维护），右侧全站文档动作（成员/分享/权限/收藏/检索/导出） -->
        <div class="doc-article__actions-row">
        <div v-if="courseContext?.library && courseState.currentCourse.value" class="course-host-actions">
          <button v-if="courseState.canUpload.value" type="button" class="course-host-actions__btn course-host-actions__btn--primary" @click="openCourseContribution()">上传资料</button>
          <template v-if="isRegisteredCourse && (courseState.selectedCount.value > 0 || downloadLoading)"><button type="button" class="course-host-actions__btn" :disabled="!courseState.selectedCount.value || downloadLoading" @click="downloadCourseResources([...courseState.selection.value.selectedIds])">{{ downloadLoading ? '正在生成完整文件…' : `下载所选（${courseState.selectedCount.value}）` }}</button><button v-if="downloadLoading" type="button" class="course-host-actions__btn" @click="downloadController.cancel">取消下载</button></template>
          <details v-if="canMaintainCurrent||registeredResource" class="course-host-menu">
            <summary class="course-host-actions__btn">{{canMaintainCurrent?'维护':'资料反馈'}}</summary>
            <div class="course-host-menu__list">
              <button v-if="canMaintainCurrent" type="button" @click="openMaintenance()">{{ registeredResource ? '维护资料信息' : '维护课程信息' }}</button>
              <button v-if="canMaintainCurrent" type="button" @click="freshMaintenanceSession">刷新后新建编辑会话</button>
              <button v-if="registeredResource" type="button" @click="beginReport(registeredResource)">举报资料</button>
              <button v-if="registeredResource && canMaintainCurrent" type="button" @click="removeRegisteredResource">移除登记</button>
            </div>
          </details>
          <span v-if="isRegisteredCourse" class="course-host-actions__hint">每批最多 20 项，原文件及 ZIP 各不超过 100 MiB</span>
        </div>
        <div v-if="page" class="doc-article__fav" :class="{ 'doc-article__fav--toolbar': slidesEditorMode }">
            <!-- 编辑入口已收敛到全局顶栏（搜索右侧），正文操作行不再重复；
                 无编辑权限时保留「申请编辑」 -->
            <EditRequestButton v-if="!canEdit && page && !courseContext?.library" :page="page" />
            <!-- 在线状态：仅共享在线文档显示谁在看 / 谁在编辑；点击打开成员面板 -->
            <OnlineAvatars
              v-if="page && isSharedPage && isCollabDoc && !isPersonalDoc"
              :peers="pagePresence.peers.value"
              :connected="pagePresence.connected.value"
              @open-members="membersPanelOpen = true"
            />
            <!-- 文档成员：非个人空间文档可见 -->
            <button
              v-if="page && !isPersonalDoc"
              type="button"
              class="doc-article__fav-btn"
              :class="{ 'doc-article__fav-btn--on': membersPanelOpen }"
              :title="'查看文档成员'"
              :aria-pressed="membersPanelOpen"
              @click="membersPanelOpen = !membersPanelOpen"
            >
              成员
            </button>
            <DocMembersPanel
              v-if="!isPersonalDoc"
              :page-id="page?.id ?? ''"
              :peers="peersForMembers"
              :open="membersPanelOpen"
              @update:open="membersPanelOpen = $event"
              @close="membersPanelOpen = false"
            />
            <!-- 分享：弹窗（复制链接 + 权限档位 + 指定成员）。
                 个人空间文档同样开放：把对方加进「可查看成员」，或直接给对方链接。 -->
            <button
              v-if="page"
              type="button"
              class="doc-article__fav-btn"
              :class="{ 'doc-article__fav-btn--on': shareModalOpen }"
              :title="'分享文档'"
              :aria-pressed="shareModalOpen"
              @click="shareModalOpen = true"
            >
              分享
            </button>
            <ShareModal
              v-if="page"
              :open="shareModalOpen"
              :page-id="page.id"
              @update:open="shareModalOpen = $event"
              @changed="onShareChanged"
            />
            <button
              v-if="canEdit"
              type="button"
              class="doc-article__fav-btn"
              :class="{ 'doc-article__fav-btn--on': permModalOpen }"
              :title="'文档权限'"
              :aria-pressed="permModalOpen"
              @click="permModalOpen ? (permModalOpen = false) : openPermModal()"
            >
              权限 · {{ wiki.visibilityLabel(editVisibility) }}
            </button>
            <button
              v-if="canCurateExperience"
              type="button"
              class="doc-article__fav-btn"
              :class="{ 'doc-article__fav-btn--on': page.pageConfig?.[EXPERIENCE_FEATURED_CONFIG_KEY] === true }"
              @click="openFeaturedModal"
            >
              {{ page.pageConfig?.[EXPERIENCE_FEATURED_CONFIG_KEY] === true ? '已收录精华' : '收录为精华' }}
            </button>
            <button
              type="button"
              class="doc-article__fav-btn"
              :class="{ 'doc-article__fav-btn--on': pageFavorited }"
              :aria-pressed="pageFavorited"
              @click="onToggleFavorite"
            >
              {{ pageFavorited ? '已收藏' : '收藏' }}
            </button>
            <button
              v-if="pageFavorited"
              type="button"
              class="doc-article__fav-btn"
              :class="{ 'doc-article__fav-btn--on': pagePinned }"
              :aria-pressed="pagePinned"
              @click="onTogglePinned"
            >
              {{ pagePinned ? '取消置顶' : '置顶' }}
            </button>
            <button
              v-if="page.pageType === 'diagram'"
              type="button"
              class="doc-article__fav-btn"
              :class="{ 'doc-article__fav-btn--on': showDiagramGrid }"
              :aria-pressed="showDiagramGrid"
              :title="showDiagramGrid ? '隐藏画布背景网格' : '显示画布背景网格'"
              @click="toggleDiagramGrid"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
                <path d="M4 4h16v16H4z" />
                <path d="M4 10h16M4 16h16M10 4v16M16 4v16" />
              </svg>
              {{ showDiagramGrid ? '隐藏网格' : '显示网格' }}
            </button>
            <!-- 更新检索：手动重建这篇文档的向量索引（异步索引是尽力而为，AI 问答要能搜到最新内容） -->
            <button
              v-if="canEdit"
              type="button"
              class="doc-article__fav-btn"
              :class="{ 'doc-article__fav-btn--on': reindexQueued }"
              :disabled="reindexing"
              title="重建这篇文档的 AI 检索索引；适用于「刚写的内容 AI 搜不到」的情况"
              @click="onReindexRag"
            >
              {{ reindexQueued ? '已排队重建' : reindexing ? '排队中…' : '更新检索' }}
            </button>
            <!-- 导出：Markdown 源文件 / A4 PDF（结构化成文类型导出纯文本投影） -->
            <button v-if="registeredResource && (!disableCopyOn || canEdit)" type="button" class="course-host-actions__btn" :disabled="downloadLoading" @click="downloadCourseResources([registeredResource.id])">{{ downloadLoading ? '正在下载…' : '下载原文件' }}</button>
            <PageExportMenu
              v-else-if="!disableCopyOn || canEdit"
              :title="page.title"
              :markdown="isMarkdownPage ? page.content : undefined"
              :plain-text="plainTextExport"
              :page-type-label="pageTypeLabel"
              :pdf-exporter="pdfExporter"
            />
          </div>
        </div>

        <div v-if="someoneEditingBanner && !canEdit" class="doc-article__editing-banner" role="status">
          <span class="doc-article__editing-dot" />
          <span>有人正在编辑此文档，内容可能已更新</span>
          <button type="button" class="doc-article__editing-refresh" @click="reloadForUpdate">刷新</button>
        </div>

        <!-- 阅读水印：观看者姓名平铺正文（仅阅读态启用） -->
        <div v-if="watermarkOn && !canEdit" class="doc-article__watermark" aria-hidden="true">
          <span v-for="n in 24" :key="n" class="doc-article__watermark-line">{{ watermarkText }}</span>
        </div>

        <p v-if="courseContext?.library && courseNotice" class="course-host-notice" role="status">{{ courseNotice }}</p>
        <p v-if="courseContext?.kind === 'resource' && courseState.downloadNotice.value" class="course-host-notice" role="status">{{ courseState.downloadNotice.value }}</p>
        <CourseOriginalPreview v-if="registeredResource && !courseContextLoading && !courseContextError && !isEditorHost" ref="originalPreviewRef" :key="registeredResource.id + ':' + registeredResource.version" :resource="registeredResource" :client="api" :enabled="Boolean(courseState.library.value?.enabled && courseState.library.value.attachmentMode === 'verified')" :embed-block-id="originalPreviewBlockId" :comments-enabled="commentsVisible" :initial-page="resourcePreviewInitialPage" @download="downloadCourseResources([$event])" @comment-page="onResourcePreviewCommentPage" />
        <!-- 共享在线文档（collab）：有权限时正文即编辑器；普通文档走独立编辑页 -->
        <div
          v-if="isEditorHost"
          ref="editorHostRef"
          class="doc-article__editor-host"
          @pointerup="onDocTouchGlossary"
          @mouseover="onDocBodyMouseOver"
          @mouseout="onDocBodyMouseOut"
          @mouseleave="scheduleGlossaryHide()"
        >
          <PageEditorSurface
            ref="editorSurfaceRef"
            :editor="pageEditor"
            :comment-anchors="editorCommentAnchors"
            :comments-enabled="commentsVisible"
            :insert-flow="true"
            @editor-comment="onEditorComment"
            @anchor-click="onEditorAnchorClick"
            @slide-change="onSlideChange"
          />
        </div>

        <div v-else class="doc-article__body-wrap">
          <div
            ref="docBodyRef"
            class="doc-article__body iwiki-prose anno-host"
            :data-doc-font="docFont || undefined"
            :data-doc-align="docAlign || undefined"
            @click="onClickDocBody"
            @pointerup="onDocTouchGlossary"
          @mouseover="onDocBodyMouseOver"
            @mouseout="onDocBodyMouseOut"
            @mouseleave="scheduleGlossaryHide()"
          >
          <p v-if="courseContextLoading" class="doc-article__loading" role="status">正在确认文档内容…</p>
          <p v-else-if="courseContextError" class="doc-article__loading" role="alert">文档内容加载失败，请刷新重试。</p>
          <CourseScheduleContent v-else-if="isRegisteredCourse && displayCourse" :course="displayCourse" :client="api" :teachers="courseState.teachers.value" :resources="courseState.allResources.value" :focused-kind="courseResourceRoute.focusedKind.value" @set-focused-kind="courseResourceRoute.setFocusedKind" :can-manage="courseState.canUpload.value" :manageable-ids="courseState.manageableResourceIds.value" :selected-ids="courseState.selection.value.selectedIds" :downloadable-ids="courseState.downloadableIds.value" :root-space-id="courseContext?.library?.rootSpaceId" :notice="courseNotice||courseState.downloadNotice.value||courseState.error.value||undefined" :selection-notice="courseState.selection.value.notice||undefined" :pending="!courseState.currentCourse.value&&!courseState.error.value" @toggle-resource="courseState.toggleResource" @clear-selection="courseState.clearSelection" @download="downloadCourseResources" @open-document="openCourseResource" @upload="openCourseContribution" @manage-resource="manageScheduleResource" @view-changed="scheduleToc" />
          <p v-else-if="isRegisteredCourse" class="doc-article__loading" :role="!courseContext?.library || courseState.error.value ? 'alert' : 'status'">{{ !courseContext?.library ? '课程资源库不可用，课程索引保持只读。' : courseState.error.value || '正在加载课程资料…' }}</p>
          <p v-else-if="resolving && !page.content" class="doc-article__loading">正在加载文档…</p>
          <CanvasViewer v-else-if="page.pageType === 'canvas'" :config="page.pageConfig" />
          <DiagramViewer v-else-if="page.pageType === 'diagram'" :config="page.pageConfig" />
          <TableViewer v-else-if="page.pageType === 'table'" :config="page.pageConfig" :content="page.content" />
          <SlidesViewer
            v-else-if="page.pageType === 'slides'"
            :config="page.pageConfig"
            @slide-change="onSlideChange"
          />
          <ResumeViewer v-else-if="page.pageType === 'resume'" :config="page.pageConfig" />
          <div v-else-if="page.pageType && !['doc', 'md', 'canvas', 'diagram', 'table', 'slides', 'resume', 'universal'].includes(page.pageType)" class="doc-article__type-placeholder">
            <strong>PPT 文档</strong>
            <p>该文档使用独立结构化编辑器，阅读投影将在对应编辑器完成后启用。</p>
          </div>
          <!-- 万能文档：复用块编辑器的只读模式渲染 —— 与编辑页同一套 schema/nodeView，
               嵌入块（PDF 翻页/放映、HTML 内嵌、附件卡）在查看页照常可交互；
               embed-page-comments：PDF 嵌入块开启「评论当页」（按页评论） -->
          <SlBlockEditor
            v-else-if="page.pageType === 'universal' && page.pageConfig?.doc"
            ref="viewBlockEditorRef"
            :doc-json="page.pageConfig.doc as Record<string, unknown>"
            :glossary-terms="glossaryTerms"
            readonly
            :diagram-node-view="DiagramEmbedNodeView"
            :embed-page-comments="commentsVisible"
            @embed-page-comment="onEmbedPageComment"
            @embed-page-change="onEmbedPageChange"
          />
          <!-- 有结构化正文时用编辑器同一份 JSON 渲染，保证「发布所见 = 编辑所见」 -->
          <SlDocViewer v-else-if="hasStructuredDoc" :doc="page.pageConfig!.doc as Record<string, unknown>" />
          <SlMarkdownView v-else :content="displayContent" @navigate="onMarkdownNavigate" />

          <!-- 术语提示：Teleport 到 body。
               挂在正文容器里时，一旦祖先带 transform / filter（页面入场动画、编辑器布局都有），
               position: fixed 就会以那个祖先为基准，提示框会飘到离术语很远的地方 -->
          <Teleport to="body">
          <div
            v-if="glossaryTip"
            class="doc-glossary-tip"
            :style="{ top: `${glossaryTipPos.top}px`, left: `${glossaryTipPos.left}px` }"
            @mouseenter="cancelGlossaryHide()"
            @mouseleave="scheduleGlossaryHide()"
            @click.stop
          >
            <p class="doc-glossary-tip__term">{{ glossaryTip.term }}</p>
            <p class="doc-glossary-tip__def">{{ glossaryTip.definition || '暂无解释' }}</p>
            <button
              v-if="glossaryTip.docReadable && glossaryTip.docId"
              type="button"
              class="doc-glossary-tip__link"
              @click.stop="openGlossaryDoc(glossaryTip)"
            >
              查看关联文档{{ glossaryTip.docTitle ? `：${glossaryTip.docTitle}` : '' }}
            </button>
            <p v-else-if="glossaryTip.docId" class="doc-glossary-tip__muted">关联文档无权访问或已删除</p>
          </div>
          </Teleport>
          </div>
        </div>

        <!-- 子文档：飞书式「本页目录」，按需加载、可续拉，不整屏罗列 -->
        <section
          v-if="!isRegisteredCourse && (childPages.length || loadingChildren || hasMoreChildren)"
          class="doc-children"
        >
          <header class="doc-children__head">
            <h2 class="doc-children__title">子文档</h2>
            <span class="doc-children__count">
              {{ childPages.length }}<template v-if="childTotal > childPages.length"> / {{ childTotal }}</template> 篇
            </span>
        </header>
          <ul v-if="childPages.length" class="doc-children__list">
            <li v-for="child in childPages" :key="child.id">
              <button
                type="button"
                class="doc-children__item"
                :title="child.title"
                @click="openChild(child)"
              >
                <span class="doc-children__icon" aria-hidden="true">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <path d="M14 2v6h6" />
                  </svg>
                </span>
                <span class="doc-children__label">{{ child.title }}</span>
                <span class="doc-children__time">{{ child.updatedAt }}</span>
              </button>
            </li>
          </ul>
          <button
            v-if="hasMoreChildren || loadingChildren"
            type="button"
            class="doc-children__more"
            :disabled="loadingChildren"
            @click="loadMoreChildren"
          >
                {{ loadingChildren ? '加载中…' : '加载更多' }}
          </button>
        </section>

        <!-- 反向链接（FM 规范 §6）：谁链接到本文档，按查看者权限过滤；
             Obsidian 默认的文末位置，无反链时不渲染（保持安静） -->
        <section v-if="!isRegisteredCourse && pageBacklinks.length" class="doc-backlinks">
          <header class="doc-children__head">
            <h2 class="doc-children__title">链接到此文档</h2>
            <span class="doc-children__count">{{ pageBacklinks.length }} 篇</span>
          </header>
          <ul class="doc-children__list">
            <li v-for="b in pageBacklinks" :key="b.pageId">
              <button
                type="button"
                class="doc-children__item"
                :title="b.title"
                @click="openChild({ spaceId: b.spaceId, id: b.pageId })"
              >
                <span class="doc-children__icon" aria-hidden="true">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
                    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                  </svg>
                </span>
                <span class="doc-children__label">{{ b.title }}</span>
                <span class="doc-children__time">{{ b.spaceName }}</span>
              </button>
            </li>
          </ul>
        </section>

      </article>
      <!-- 页面已取回但空间信息缺失（极端竞态兜底）：给出可重试提示，避免整屏空白 -->
      <div v-else class="doc-page__empty">
        <ResourceNotFound
          title="未能打开文档"
          description="文档信息不完整，可能是网络波动导致。请重试；若反复失败，请返回文档首页。"
          :code="null"
        >
          <SlButton :disabled="retrying" @click="onRetryLoad">
            {{ retrying ? '重试中…' : '重试' }}
          </SlButton>
          <SlButton variant="secondary" @click="goSpaces">返回文档首页</SlButton>
        </ResourceNotFound>
      </div>
      </div>

      <!-- 右栏：评论（飞书式；含选中文本锚定评论）。
           收起时列宽收窄成一条（组件保持挂载，滚动位置与展开状态都保留），
           只留竖向把手，点击向左拉出 -->
      <aside
        v-if="canView && space && commentsVisible"
        ref="commentsColRef"
        class="doc-page__col doc-page__col--comments"
        :class="{
          'doc-page__col--collapsed': commentsCollapsedEffective,
          'doc-page__col--comments--open': mobileCommentsOpen,
        }"
      >
        <button
          type="button"
          class="doc-page__drawer-handle"
          :class="{ 'doc-page__drawer-handle--hidden': !commentsCollapsedEffective }"
          :aria-hidden="!commentsCollapsedEffective"
          :tabindex="commentsCollapsedEffective ? 0 : -1"
          title="展开评论栏"
          aria-label="展开评论栏"
          @click="setCommentsCollapsed(false)"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M15 18l-6-6 6-6" />
          </svg>
          <span class="doc-page__drawer-handle-label">
            评论<template v-if="commentsSidebarRef?.count || pageLevelCommentsRef?.count"> {{ commentsSidebarRef?.count ?? pageLevelCommentsRef?.count }}</template>
          </span>
        </button>
        <div
          class="doc-page__col-body"
          :class="{ 'doc-page__col-body--hidden': commentsCollapsedEffective }"
          :aria-hidden="commentsCollapsedEffective"
        >
          <!-- 演示文稿按页、流程图/协同表格对整个文档生效；底部直接发送 -->
          <PageLevelComments
            v-if="pageCommentsTarget.marker"
            ref="pageLevelCommentsRef"
            :page-id="page.id"
            :marker="pageCommentsTarget.marker"
            :label="pageCommentsTarget.label"
            :viewer-id="wiki.currentUser.id"
            :can-moderate="wiki.isPlatformAdmin"
            @collapse="onCommentsCollapse"
          />
          <CommentSidebar
            v-else
            ref="commentsSidebarRef"
            :page-id="page.id"
            :publisher-id="page.editorId"
            :active-comment-id="activeAnchorCommentId"
            :anchor-tops="anchorTopsMap"
            :anchor-spy-ready="anchorSpyReady"
            :pending-top="pendingTop"
            :pending-quote="pendingAnchor?.draft.text ?? ''"
            :embed-current-page="embedCurrentPage"
            @annotations-loaded="onCommentsAnnotationsLoaded"
            @collapse="onCommentsCollapse"
            @locate-anchor="onLocateAnchor"
            @pending-submit="submitPendingAnchor"
            @pending-cancel="pendingAnchor = null"
          />
        </div>
      </aside>
    </div>

    <!-- 评论悬浮按钮：移动端常驻（评论栏为抽屉式） -->
    <button
      v-if="canView && space && commentsVisible"
      v-show="commentsFabVisible && narrowViewport"
      type="button"
      class="doc-page__comments-fab"
      :class="{ 'doc-page__comments-fab--active': mobileCommentsOpen }"
      @click="onCommentsFab"
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      </svg>
      评论
    </button>


    <!-- 选中文本伴写（仅阅读页读者，§6）：工具条并入上方批注气泡，本组件保留流式结果小窗（组件内部 Teleport 到 body） -->
    <SelectionCompanion
      ref="companionRef"
      v-if="canView && !canEdit"
      hide-toolbar
      :title="page.title"
      :page-id="page.id"
    />

    <SlModal v-model="featuredModalOpen" title="精华帖子收录" width="480px">
      <div class="featured-curation">
        <label class="featured-curation__field">
          <span>所属主题</span>
          <select v-model="featuredTopic">
            <option v-for="guide in EXPERIENCE_GUIDES" :key="guide.key" :value="guide.key">
              {{ guide.title }}
            </option>
          </select>
        </label>
        <label class="featured-curation__field">
          <span>集市原帖链接（可选）</span>
          <input v-model="featuredSourceUrl" type="url" placeholder="https://ssemarket.cn/..." />
          <small>填写后，精华列表将优先跳转到完整原帖。</small>
        </label>
        <div class="featured-curation__row">
          <label class="featured-curation__field">
            <span>原作者</span>
            <input v-model="featuredAuthor" type="text" placeholder="作者昵称" />
          </label>
          <label class="featured-curation__field featured-curation__field--year">
            <span>年份</span>
            <input v-model="featuredYear" type="text" inputmode="numeric" maxlength="4" placeholder="2026" />
          </label>
        </div>
        <p class="featured-curation__hint">收录只添加分类和来源信息，不会修改这篇页面的正文。</p>
      </div>
      <template #footer>
        <SlButton
          v-if="page?.pageConfig?.[EXPERIENCE_FEATURED_CONFIG_KEY] === true"
          variant="secondary"
          :disabled="featuredSaving"
          @click="removeFeatured"
        >
          取消收录
        </SlButton>
        <SlButton variant="secondary" :disabled="featuredSaving" @click="featuredModalOpen = false">关闭</SlButton>
        <SlButton :disabled="featuredSaving" @click="saveFeatured">
          {{ featuredSaving ? '保存中…' : '保存收录' }}
        </SlButton>
      </template>
    </SlModal>

    <SlModal v-model="editorsModalOpen" title="协作者与编辑历史" width="520px">
      <div v-if="loadingHistory" class="doc-readers-loading">加载中…</div>
      <template v-else>
        <h3 class="doc-history__heading">协作者</h3>
        <ul class="doc-editors-list">
          <li v-for="editor in pageEditors" :key="editor.id" class="doc-editors-list__item">
            <span class="doc-editors-list__name">{{ editor.name }}</span>
            <span v-if="editor.id === page?.editorId" class="doc-editors-list__tag">创建者</span>
          </li>
        </ul>
        <h3 class="doc-history__heading">
          编辑历史
          <button type="button" class="doc-history__more" @click="historyModalOpen = true">
            查看完整历史 · 预览 / 对比 / 回滚
          </button>
        </h3>
        <p v-if="!pageHistory.length" class="doc-readers-empty">暂无版本记录</p>
        <ul v-else class="doc-history__list">
          <li v-for="revision in pageHistory.slice(0, 5)" :key="revision.revNo" class="doc-history__item">
            <span>版本 {{ revision.revNo }} · {{ revision.editor }}</span>
            <time>{{ revision.createdAt }}</time>
          </li>
        </ul>
      </template>
    </SlModal>

    <PageHistoryModal
      v-model="historyModalOpen"
      :page-id="page?.id ?? ''"
      :can-edit="page ? wiki.canEditPage(page) : false"
      @rolled-back="onRolledBack"
    />

    <!-- 文档权限弹窗（编辑态）：可见性四档 + 可查看/可编辑成员 + 用户组授权 -->
    <SlModal v-model="permModalOpen" title="文档权限" width="480px">
      <div class="doc-edit__perm-body">
        <div class="doc-edit__perm-group">
          <h3 class="doc-edit__perm-label">可见性</h3>
          <div class="doc-edit__perm-row">
            <label v-for="opt in permTiers" :key="opt.key" class="doc-edit__radio">
              <input type="radio" name="edit-perm" :checked="permTier === opt.key" @change="applyPermTier(opt.key)" />
              <span>{{ opt.label }}</span>
            </label>
          </div>
          <UserMultiSelect
            v-if="editVisibility !== 'public'"
            v-model="viewerMembers"
            label="可查看成员"
            placeholder="搜索用户名，添加可查看的成员…"
          />
        </div>
        <!-- 个人空间文档：编辑权无法授予空间外的人（后端 canEditPage 要求能进空间），
             这两个分组一并隐藏，避免「设置了却无效」 -->
        <div v-if="!isPersonalDoc" class="doc-edit__perm-group">
          <h3 class="doc-edit__perm-label">可编辑成员</h3>
          <p class="doc-edit__perm-hint">当前 {{ editorMembers.length }} 人可编辑</p>
          <UserMultiSelect
            v-model="editorMembers"
            :locked-ids="[creatorId]"
            placeholder="搜索用户名，添加可编辑的成员…"
          />
        </div>
        <div v-if="!isPersonalDoc" class="doc-edit__perm-group">
          <h3 class="doc-edit__perm-label">用户组批量授权</h3>
          <p class="doc-edit__perm-hint">
            整组授权：组成员动态生效，后续新入组成员也会自动获得对应权限
          </p>
          <TeamAccessSelect v-model="pageTeams" />
        </div>
      </div>
      <template #footer>
        <SlButton size="sm" :loading="savingMembers" @click="confirmPermModal">完成</SlButton>
      </template>
    </SlModal>

    <SlModal v-model="readersModalOpen" title="文档读者" width="520px">
      <div v-if="loadingReaders" class="doc-readers-loading">加载中...</div>
      <div v-else-if="pageReaders.length === 0" class="doc-readers-empty">
        暂无读者记录
      </div>
      <div v-else class="doc-readers-list">
        <div class="doc-readers-list__header">
          <div class="doc-readers-list__count">
            {{ pageReaders.length }} 人阅读过
            <span v-if="pageReaders.length >= 50" class="doc-readers-list__note">（仅显示最近50位）</span>
          </div>
          <div class="doc-readers-list__subtitle">按最近阅读时间排序</div>
        </div>
        <ul class="doc-readers-list__items">
          <li v-for="reader in pageReaders" :key="reader.userId" class="doc-readers-list__item">
            <div class="doc-readers-list__avatar">
              <img v-if="reader.avatarUrl" :src="reader.avatarUrl" :alt="reader.name" />
              <div v-else class="doc-readers-list__avatar-placeholder">{{ reader.name.charAt(0) }}</div>
            </div>
            <div class="doc-readers-list__info">
              <div class="doc-readers-list__name">{{ reader.name }}</div>
              <div class="doc-readers-list__time">{{ formatReadTime(reader.readAt) }}</div>
            </div>
          </li>
        </ul>
      </div>
    </SlModal>
  </div>
  <div v-else-if="resolving" class="doc-page__empty">
    <p class="doc-page__loading">正在加载文档…</p>
  </div>
  <div v-else class="doc-page__empty">
    <ResourceNotFound title="页面不存在">
      <SlButton @click="goSpaces">返回文档首页</SlButton>
    </ResourceNotFound>
  </div>

  <!-- 查看页选区气泡：普通文档的编辑者阅读自己的文档时同样需要（协同编辑态用编辑器内气泡）；读者场景右侧并入 AI 伴写动作 -->
  <AnnotationToolbar
    v-if="page && canView && !(canEdit && isCollabDoc)"
    :state="annotationLayer.toolbar"
    @comment="annotationLayer.commentSelection"
    @copy="annotationLayer.copySelection"
    @cut="annotationLayer.cutSelection"
    @extra="onToolbarExtraAction"
  />
  <CourseContributionModal v-model:open="contributionOpen" :client="api" :library="courseContext?.library ?? null"
    :courses="contributionCourses" :teachers="contributionTeachers" :initial-course-id="courseContext?.courseId ?? undefined" :initial-week="uploadWeek" :initial-year="uploadYear" :initial-semester="uploadSemester" :allow-catalog-creation="courseState.canMaintain.value"
    :options-loading="contributionLoading"
    @course-created="onCourseCreated" @teacher-created="onTeacherCreated" @registered="onCourseRegistered" @open-resource="openCourseResource" />
  <CourseMaintenanceModal v-if="maintenanceCourse && canView" :key="maintenanceSession" v-model:open="maintenanceOpen" :client="api"
    :library="courseContext?.library ?? null" :course="maintenanceCourse" :resource="maintenanceResource" :teachers="maintenanceTeachers" @saved="onCourseSaved" />
  <ResourceReportModal v-model:open="reportOpen" :client="api" :resource="reportResource" @reported="courseNotice = '举报已提交，资料不会因此自动隐藏。'" />
</template>

<style scoped>
.doc-page__main.doc-page__main--course { padding: 1rem 1.5rem 3rem; }
.doc-article.doc-article--course, .doc-article--course .doc-article__body { max-width: 100%; }
.doc-article--course .doc-article__header { margin-bottom: .75rem; padding-bottom: .5rem; }
.doc-article--course .doc-article__fav { margin: 0; }
/* 同一条操作工具栏：课程动作居左、全站文档动作居右，一条线不再上下锯齿 */
.doc-article__actions-row {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px 10px;
  margin: 0 0 10.5px;
}
.doc-article__actions-row .doc-article__fav,
.doc-article__actions-row .course-host-actions { margin: 0; }
.course-host-actions { display:flex; flex-wrap:wrap; align-items:center; gap:8px; }
.course-host-actions__btn { padding:0.3rem 0.7rem; border:1px solid var(--iwiki-border-subtle); border-radius:999px; background:var(--iwiki-card); color:var(--iwiki-muted-fg); font:inherit; font-size:0.75rem; cursor:pointer; transition:background var(--iwiki-duration) var(--iwiki-ease), color var(--iwiki-duration) var(--iwiki-ease), border-color var(--iwiki-duration) var(--iwiki-ease); }
.course-host-actions__btn:hover:not(:disabled) { background:var(--iwiki-muted-hover); color:var(--iwiki-fg); }
.course-host-actions__btn--primary { background:var(--iwiki-primary-soft); border-color:transparent; color:var(--iwiki-primary); }
.course-host-actions__btn--primary:hover:not(:disabled) { background:var(--iwiki-primary-soft-hover, #e1eaff); color:var(--iwiki-primary); }
.course-host-actions__btn:disabled { opacity:.5; cursor:default; }
.course-host-actions__btn:focus-visible { outline:2px solid var(--iwiki-primary); outline-offset:2px; }
.course-host-actions__hint { color:var(--iwiki-muted-fg); font-size:12px; }
.course-host-menu { position:relative; }
.course-host-menu > summary { list-style:none; user-select:none; }
.course-host-menu > summary::-webkit-details-marker { display:none; }
.course-host-menu > summary::after { content:'⌄'; margin-left:5px; color:var(--iwiki-muted-fg); }
.course-host-menu[open] > summary { background:var(--iwiki-muted); color:var(--iwiki-fg); }
.course-host-menu__list { position:absolute; top:calc(100% + 4px); left:0; z-index:30; min-width:11rem; padding:0.375rem; background:var(--iwiki-card); border:1px solid var(--iwiki-border-subtle); border-radius:var(--iwiki-radius); box-shadow:0 8px 24px rgba(15,23,42,.12); }
.course-host-menu__list button { display:block; width:100%; padding:0.4375rem 0.625rem; border:0; background:transparent; border-radius:var(--iwiki-radius-sm); color:var(--iwiki-fg); text-align:left; font:inherit; font-size:13px; cursor:pointer; }
.course-host-menu__list button:hover { background:var(--iwiki-muted); }
.course-host-notice { color:#526f9b; padding:12px; background:#eff7fd; overflow-wrap:anywhere; }
.doc-page {
  position: relative;
  min-height: calc(100vh - var(--iwiki-header-h));
  min-height: calc(100dvh - var(--iwiki-header-h));
  background: var(--iwiki-card);
  /* 历史预留的返回栏高度：返回栏已删除（面包屑由全局顶栏承载），归零保底 */
  --doc-topbar-h: 0px;
}
/* 三栏工作台：左大纲 / 中正文 / 右评论（按在场栏位切换列模板） */
.doc-page__workbench {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  /* 收放动画：与左侧文档目录栏同一组时长/曲线（--iwiki-duration / --iwiki-ease） */
  transition: grid-template-columns var(--iwiki-duration, 0.16s) var(--iwiki-ease, ease);
  /* 收起态列宽与左侧文档目录栏一致（2.75rem 的把手条） */
  --outline-col-w: 12rem;
  --comments-col-w: 21rem;
}
.doc-page__workbench--comments { grid-template-columns: minmax(0, 1fr) var(--comments-col-w); }
.doc-page__workbench--outline.doc-page__workbench--comments {
  grid-template-columns: var(--outline-col-w) minmax(0, 1fr) var(--comments-col-w);
}
.doc-page__workbench--comments-collapsed { --comments-col-w: 2.75rem; }
.doc-page__col {
  position: sticky;
  top: calc(var(--iwiki-header-h, 3.25rem) + var(--doc-topbar-h));
  height: calc(100vh - var(--iwiki-header-h, 3.25rem) - var(--doc-topbar-h));
  height: calc(100dvh - var(--iwiki-header-h, 3.25rem) - var(--doc-topbar-h));
  align-self: start;
  min-height: 0;
}
.doc-page__col--comments {
  background: var(--iwiki-card);
  border-left: 1px solid var(--iwiki-border-subtle);
}
/* 演示文稿：把页面留白压到最小，宽度全给画布 */
.doc-page__main--wide {
  padding: 0.75rem 0.75rem 2rem;
}
.doc-page__main {
  min-height: calc(100vh - var(--iwiki-header-h) - var(--doc-topbar-h));
  min-width: 0;
  padding: 2rem 2rem 6rem;
  display: flex;
  justify-content: center;
}
/* 收起态：整列只剩一条把手；内容用 opacity/visibility 过渡（组件保持挂载），
   visibility 延后到淡出结束再切，避免收起瞬间还能点到（点击穿透） */
.doc-page__col--collapsed { overflow: hidden; }
.doc-page__col-body {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  /* 列内滚到底不把手势甩给页面正文（滚动链），避免「滚着滚着整页突然动」 */
  overscroll-behavior: contain;
  opacity: 1;
  visibility: visible;
  transition: opacity var(--iwiki-duration, 0.16s) var(--iwiki-ease, ease), visibility 0s;
}
.doc-page__col-body--hidden {
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transition: opacity var(--iwiki-duration, 0.16s) var(--iwiki-ease, ease),
    visibility 0s linear var(--iwiki-duration, 0.16s);
}
/* 抽屉把手：竖向「评论 N」，点击把栏拉回来（仿文档目录栏的展开把手）。
   d783742 把大纲独立列并进左侧目录栏时，顺手删掉了这组共用基础样式，
   但评论列的把手 mark-up 仍在用同一个 class，于是退化成浏览器原生按钮
   （灰底 / 细边框 / 文字逐字竖排）。这里按被删的版本原样恢复。 */
.doc-page__drawer-handle {
  /* 绝对定位：隐藏时（visibility:hidden）不占布局，否则展开态列顶会留出把手高度 */
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.45rem;
  padding: 0.85rem 0 0;
  border: 0;
  background: transparent;
  color: var(--iwiki-fg-secondary);
  font: inherit;
  cursor: pointer;
  opacity: 1;
  visibility: visible;
  transition: opacity var(--iwiki-duration, 0.16s) var(--iwiki-ease, ease), visibility 0s;
}
.doc-page__drawer-handle:hover { color: var(--iwiki-primary); }
.doc-page__drawer-handle-label {
  writing-mode: vertical-rl;
  font-size: 0.72rem;
  letter-spacing: 0.14em;
}
.doc-page__drawer-handle--hidden {
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transition: opacity var(--iwiki-duration, 0.16s) var(--iwiki-ease, ease),
    visibility 0s linear var(--iwiki-duration, 0.16s);
}

.doc-page__comments-fab {
  position: fixed;
  right: 1rem;
  /* 避让右下角的「AI 助手」悬浮入口，两者同屏时不再叠放 */
  bottom: 5.5rem;
  z-index: 70;
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.45rem 0.85rem;
  border: 1px solid var(--iwiki-border);
  border-radius: 999px;
  background: var(--iwiki-card);
  color: var(--iwiki-fg);
  font: inherit;
  font-size: 0.78rem;
  cursor: pointer;
  box-shadow: var(--iwiki-shadow-md);
}
.doc-page__comments-fab:hover {
  border-color: var(--iwiki-primary-border);
  color: var(--iwiki-primary);
}
.doc-page__comments-fab--active { border-color: var(--iwiki-primary-border); color: var(--iwiki-primary); }
.doc-page__empty {
  padding: 4rem 1.25rem;
  display: flex;
  justify-content: center;
}
.doc-page__loading {
  margin: 0;
  font-size: 0.875rem;
  color: var(--iwiki-muted-fg);
}
.doc-article {
  width: 100%;
  max-width: var(--iwiki-prose-width);
}
/* 演示文稿要整幅舞台：正文栏 60rem 会把画布压小 */
.doc-article--wide {
  max-width: 100%;
}
/* 正文容器还挂着 iwiki-prose（自带 60rem 上限），PPT 下一并放开 */
.doc-article--wide .doc-article__body {
  max-width: 100%;
}
/* 演示文稿：标题与元信息让位给画布，只留右上角一行操作按钮 */
.doc-article__header--compact {
  margin-bottom: 0.4rem;
  padding-bottom: 0.4rem;
}
/* 编辑/查看合一：正文区即编辑器（大纲/评论已上移到页面左右两栏） */
.doc-article__editor-host {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-height: 60vh;
}
.doc-article__editor-host .page-editor {
  /* 在线文档的正文直接铺在页面上，不再套一层卡片边框——
     边框是「编辑器感」的主要来源，普通文档阅读时没有这层壳 */
  border: 0;
  border-radius: 0;
  background: transparent;
  overflow: visible;
  min-width: 0;
}
.doc-article__breadcrumb {
  display: none;
}
/*
 * 操作按钮组：排进文档流、放在标题区下方并右对齐。
 * 之前是绝对定位钉在右上角，标题一长就从按钮底下穿过去（手机上整行被盖住），
 * 而且它的定位包含块比正文列宽，预留多少空间都不对——索性不浮。
 */
.doc-article__fav {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 0.4rem;
  margin: -0.75rem 0 1rem;
}
/* PPT 编辑态：按钮组对齐到工具栏标签行右侧（编辑器顶部） */
.doc-article__fav--toolbar {
  top: 0.45rem;
  right: 0.9rem;
}
.doc-article__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.75rem;
  margin-bottom: 1.5rem;
  padding-bottom: 1.25rem;
  border-bottom: 1px solid var(--iwiki-border-subtle);
}
.doc-article__header-main { min-width: 0; }
.doc-article__experience-back {
  display: inline-flex;
  margin-bottom: 0.65rem;
  color: var(--iwiki-primary);
  font-size: 0.78rem;
  font-weight: 600;
  text-decoration: none;
}
.doc-article__experience-back:hover { text-decoration: underline; }
.doc-article__fav-btn {
  padding: 0.3rem 0.7rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 999px;
  background: var(--iwiki-card);
  color: var(--iwiki-muted-fg);
  font: inherit;
  font-size: 0.72rem;
  cursor: pointer;
}
.doc-article__fav-btn:hover {
  border-color: var(--iwiki-primary-border);
  color: var(--iwiki-primary);
}
.doc-article__fav-btn--on {
  border-color: var(--iwiki-primary-border);
  background: var(--iwiki-primary-soft);
  color: var(--iwiki-primary);
}
/* 需求7：分享（复制链接）+ 可见性下拉 */
.doc-article__share {
  position: relative;
  display: inline-flex;
  gap: 0.4rem;
}
.doc-article__share .doc-article__fav-btn:disabled {
  opacity: 0.7;
  cursor: default;
}
.doc-article__share-menu {
  position: absolute;
  top: calc(100% + 0.35rem);
  right: 0;
  z-index: 20;
  width: 13.5rem;
  padding: 0.3rem;
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  background: var(--iwiki-card);
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius);
  box-shadow: var(--iwiki-shadow-md);
}
.doc-article__share-item {
  display: block;
  width: 100%;
  padding: 0.4rem 0.5rem;
  border: none;
  border-radius: var(--iwiki-radius);
  background: transparent;
  font: inherit;
  text-align: left;
  color: var(--iwiki-fg);
  cursor: pointer;
}
.doc-article__share-item:hover:not(:disabled) {
  background: var(--iwiki-muted);
}
.doc-article__share-item:disabled {
  opacity: 0.6;
  cursor: default;
}
.doc-article__share-item--on {
  background: var(--iwiki-primary-soft);
}
.doc-article__share-item-label {
  display: block;
  font-size: 0.8125rem;
  color: var(--iwiki-fg);
}
.doc-article__share-item--on .doc-article__share-item-label {
  color: var(--iwiki-primary);
  font-weight: 600;
}
.doc-article__share-item-hint {
  display: block;
  margin-top: 0.05rem;
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg);
}
.doc-article__title {
  font-family: var(--iwiki-font-display);
  font-size: 1.75rem;
  font-weight: 700;
  font-style: italic;
  font-synthesis: style;
  letter-spacing: -0.022em;
  line-height: 1.35;
  margin: 0 0 0.75rem;
  color: var(--iwiki-fg);
}
/* 标题跟随文档字体：标题是文档内容，与正文同字族。
 * 这里不要再写 font-style: normal——那会把标题的轻微斜体一并抹掉。 */
.doc-article__title[data-doc-font] {
  font-family: var(--iwiki-font);
}
.doc-article__meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem;
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
}
.doc-article__editors {
  border: none;
  background: none;
  padding: 0;
  font: inherit;
  color: inherit;
}
.doc-article__editors--link {
  color: var(--iwiki-primary);
  cursor: pointer;
}
.doc-article__editors--link:hover {
  text-decoration: underline;
}
.doc-article__readers {
  border: none;
  background: none;
  padding: 0;
  font: inherit;
  color: var(--iwiki-primary);
  cursor: pointer;
  font-size: 0.75rem;
}
.doc-article__readers:hover {
  text-decoration: underline;
}
.doc-article__dot {
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.4;
}
.doc-article__type-placeholder {
  display: grid;
  place-content: center;
  min-height: 20rem;
  gap: .5rem;
  text-align: center;
  color: var(--iwiki-muted-fg);
}
.doc-article__type-placeholder strong { color: var(--iwiki-fg); }
.doc-article__type-placeholder p { margin: 0; font-size: .8125rem; }
/* 大纲/评论已迁到页面左右两栏，正文永远是单列居中 */
.doc-article__body-wrap { display: block; }

/* 他人正在编辑提示条 */
.doc-article__editing-banner {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin: 0.25rem 0 0;
  padding: 0.4rem 0.75rem;
  border-radius: 8px;
  background: #fffbeb;
  border: 1px solid #fde68a;
  color: #92400e;
  font-size: 0.75rem;
}
.doc-article__editing-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: #f59e0b;
  flex: none;
}
.doc-article__editing-refresh {
  margin-left: auto;
  padding: 0.15rem 0.5rem;
  border: 1px solid #d97706;
  border-radius: 6px;
  background: #fff;
  color: #92400e;
  font: inherit;
  font-size: 0.75rem;
  cursor: pointer;
}
.doc-article__editing-refresh:hover { background: #fef3c7; }

/* 阅读水印：铺满整个正文区，不拦截点击 */
.doc-article { position: relative; }
.doc-article__watermark {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: flex;
  flex-direction: column;
  gap: 3rem;
  padding: 6rem 2rem;
  pointer-events: none;
  overflow: hidden;
  opacity: 0.05;
  transform: rotate(-18deg);
}
.doc-article__watermark-line {
  flex: none;
  white-space: nowrap;
  font-size: 1.25rem;
  font-weight: 600;
  color: #000;
  letter-spacing: 0.05em;
  text-align: center;
}

/* 禁止复制/导出：查看者不可选中文本、右键菜单 */
.doc-article--nocopy { user-select: none; -webkit-user-select: none; }
.doc-article--nocopy .doc-article__title,
.doc-article--nocopy .doc-article__fav,
.doc-article--nocopy .doc-article__header { user-select: auto; -webkit-user-select: auto; }
.doc-article__body { min-width: 0; padding: 0; }

/* ---- 公共词库：正文术语高亮 + 悬停提示 ----
 * 颜色全部走主题变量：换肤/暗色（若后续接入）时只需覆盖变量，无需改这里。 */
.doc-article__body :deep(.iwiki-glossary) {
  color: var(--iwiki-primary);
  background: var(--iwiki-primary-soft);
  border-bottom: 1px dashed var(--iwiki-primary-border);
  border-radius: 2px;
  padding: 0 1px;
  cursor: pointer;
  transition: background var(--iwiki-duration) var(--iwiki-ease);
}
.doc-article__body :deep(.iwiki-glossary:hover) {
  background: var(--iwiki-primary-soft-hover);
}
.doc-glossary-tip {
  position: fixed;
  z-index: 80;
  width: 18rem;
  max-width: calc(100vw - 2rem);
  padding: 0.6rem 0.75rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius);
  background: var(--iwiki-card);
  box-shadow: var(--iwiki-shadow-sm);
  font-size: 0.8125rem;
  line-height: 1.6;
}
.doc-glossary-tip__term {
  margin: 0 0 0.25rem;
  font-weight: 600;
  color: var(--iwiki-primary);
}
.doc-glossary-tip__def {
  margin: 0;
  color: var(--iwiki-fg-secondary);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 12rem;
  overflow-y: auto;
}
.doc-glossary-tip__link {
  margin-top: 0.5rem;
  padding: 0;
  border: none;
  background: none;
  font-family: inherit;
  font-size: 0.8125rem;
  color: var(--iwiki-primary);
  text-align: left;
  text-decoration: underline;
  cursor: pointer;
}
.doc-glossary-tip__link:hover { color: var(--iwiki-primary-hover); }
.doc-glossary-tip__muted {
  margin: 0.5rem 0 0;
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
}
/* 打印 / 导出 PDF：悬停提示不参与输出（高亮本身保留，术语仍是主题色） */
@media print {
  .doc-glossary-tip { display: none !important; }
}
.doc-article__loading {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin: 2rem 0;
  font-size: 0.875rem;
  color: var(--iwiki-muted-fg);
}
.doc-article__loading::before {
  content: '';
  width: 1rem;
  height: 1rem;
  flex-shrink: 0;
  border: 2px solid var(--iwiki-border-subtle);
  border-top-color: var(--iwiki-primary);
  border-radius: 50%;
  animation: doc-spin 0.8s linear infinite;
}
@keyframes doc-spin {
  to { transform: rotate(360deg); }
}
/* 子文档区块（飞书式「本页目录」，默认只渲染已加载的一层） */
.doc-children {
  margin-top: 3rem;
  padding-top: 1.5rem;
  border-top: 1px solid var(--iwiki-border-subtle);
}
.doc-children__head {
  display: flex;
  align-items: baseline;
  gap: 0.5rem;
  margin-bottom: 0.75rem;
}
.doc-children__title {
  margin: 0;
  font-size: 0.9375rem;
  font-weight: 600;
  color: var(--iwiki-fg);
}
.doc-children__count {
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
}
.doc-children__list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.doc-children__item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.5rem 0.625rem;
  border: none;
  border-radius: var(--iwiki-radius);
  background: transparent;
  font: inherit;
  text-align: left;
  cursor: pointer;
  color: var(--iwiki-fg-secondary);
  transition: background var(--iwiki-duration) var(--iwiki-ease),
              color var(--iwiki-duration) var(--iwiki-ease);
}
.doc-children__item:hover {
  background: var(--iwiki-muted);
  color: var(--iwiki-fg);
}
.doc-children__icon {
  display: inline-flex;
  flex-shrink: 0;
  color: var(--iwiki-muted-fg);
}
.doc-children__label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.875rem;
}
.doc-children__time {
  flex-shrink: 0;
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
}
.doc-children__more {
  margin-top: 0.5rem;
  padding: 0.375rem 0.625rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius);
  background: transparent;
  font: inherit;
  font-size: 0.8125rem;
  color: var(--iwiki-fg-secondary);
  cursor: pointer;
  transition: background var(--iwiki-duration) var(--iwiki-ease),
              border-color var(--iwiki-duration) var(--iwiki-ease);
}
.doc-children__more:hover:not(:disabled) {
  background: var(--iwiki-muted);
  border-color: var(--iwiki-border);
}
.doc-children__more:disabled { opacity: 0.6; cursor: default; }

/* 反向链接区：复用子文档区的条目样式，仅区隔容器间距 */
.doc-backlinks {
  margin-top: 2rem;
  padding-top: 1.25rem;
  border-top: 1px solid var(--iwiki-border-subtle);
}

.doc-history__heading {
  margin: 0.85rem 0 0.5rem;
  font-size: 0.8125rem;
  color: var(--iwiki-fg-secondary);
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.75rem;
}
.doc-history__more {
  border: none;
  background: none;
  padding: 0;
  font: inherit;
  font-size: 0.75rem;
  color: var(--iwiki-primary);
  cursor: pointer;
}
.doc-history__more:hover {
  text-decoration: underline;
}
.doc-history__list {
  list-style: none;
  margin: 0;
  padding: 0;
  max-height: 220px;
  overflow-y: auto;
}
.doc-history__item {
  display: flex;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.45rem 0;
  border-bottom: 1px solid var(--iwiki-border-subtle);
  font-size: 0.8125rem;
}
.doc-history__item time {
  flex-shrink: 0;
  color: var(--iwiki-muted-fg);
}

.doc-editors-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
  /* 编辑人过多时不再把弹窗撑爆，列表自身滚动 */
  max-height: min(52vh, 420px);
  overflow-y: auto;
  overscroll-behavior: contain;
}
.doc-editors-list__item {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.doc-editors-list__name {
  font-size: 0.9375rem;
  color: var(--iwiki-fg);
}
.doc-editors-list__tag {
  font-size: 0.6875rem;
  color: var(--iwiki-primary);
  background: var(--iwiki-primary-soft);
  padding: 0.125rem 0.375rem;
  border-radius: 999px;
}
.doc-readers-loading {
  padding: 2rem 0;
  text-align: center;
  color: var(--iwiki-muted-fg);
}
.doc-readers-empty {
  padding: 2rem 0;
  text-align: center;
  color: var(--iwiki-muted-fg);
}
.doc-readers-list {
  padding: 0.5rem 0;
}
.doc-readers-list__header {
  margin-bottom: 1rem;
  padding-bottom: 0.5rem;
  border-bottom: 1px solid var(--iwiki-border-subtle);
}
.doc-readers-list__count {
  font-size: 1rem;
  font-weight: 500;
  color: var(--iwiki-fg);
}
.doc-readers-list__count .doc-readers-list__note {
  font-size: 0.75rem;
  font-weight: 400;
  color: var(--iwiki-muted-fg);
  margin-left: 0.25rem;
}
.doc-readers-list__subtitle {
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
  margin-top: 0.25rem;
}
.doc-readers-list__items {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  /* 读者过多时限制显示高度，改为内部滚动（头部计数保持可见） */
  max-height: min(52vh, 420px);
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-right: 0.25rem;
}
.doc-readers-list__item {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.5rem;
  border-radius: var(--iwiki-radius);
  transition: background-color var(--iwiki-duration) var(--iwiki-ease);
}
.doc-readers-list__item:hover {
  background: var(--iwiki-muted);
}
.doc-readers-list__avatar {
  flex-shrink: 0;
  width: 2rem;
  height: 2rem;
  border-radius: 50%;
  overflow: hidden;
  background: var(--iwiki-primary-soft);
  display: flex;
  align-items: center;
  justify-content: center;
}
.doc-readers-list__avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.doc-readers-list__avatar-placeholder {
  color: var(--iwiki-primary);
  font-size: 0.75rem;
  font-weight: 500;
}
.doc-readers-list__info {
  flex: 1;
  min-width: 0;
}
.doc-readers-list__name {
  font-size: 0.875rem;
  color: var(--iwiki-fg);
  margin-bottom: 0.125rem;
}
.doc-readers-list__time {
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
}
@media (max-width: 900px) {
  .doc-page__main { padding: 1.5rem 1.125rem 5rem; }
  .doc-article__title { font-size: 1.5rem; }
  .doc-article { min-width: 0; }
  /* 窄屏退化为单列：评论改覆盖式抽屉（大纲已并入侧栏「大纲」Tab） */
  .doc-page__workbench,
  .doc-page__workbench--comments { display: block; }
    .doc-page__col--comments {
    position: fixed;
    top: var(--iwiki-header-h, 3.25rem);
    right: 0;
    bottom: 0;
    width: min(85vw, 21rem);
    z-index: 80;
    border-left: 0;
    box-shadow: -12px 0 28px rgba(15, 23, 42, 0.16);
    transform: translateX(105%);
    transition: transform var(--iwiki-duration, 0.16s) var(--iwiki-ease, ease);
  }
  .doc-page__col--comments--open { transform: none; }
  .doc-page__comments-fab { display: inline-flex; }
  /* 编辑模式也收成单列 */
  .doc-article__editor-host { grid-template-columns: minmax(0, 1fr); gap: 0; }
  /* 不要把整篇正文变成横向滚动容器：否则手机上一横向滑动，
     整篇文档跟着位移（表格/代码块已在各自容器内横滚）。
     之前这里是 overflow-x: auto，是"滑动不了/滑错方向"的直接原因。 */
  .doc-article__body-wrap { display: block; }
  /*
  .doc-article__body { overflow-x: visible; }
  /* 六个操作按钮（分享/可见性/收藏/置顶/网格/导出）放不下时换行，
     而不是把整页拖出横向滚动条 */
  .doc-article__fav { flex-wrap: wrap; }
}
@media (max-width: 640px) {
  .doc-page__main { padding: 1.25rem 0.875rem 4rem; }
  .doc-article__title { font-size: 1.375rem; }
  .doc-article__header { margin-bottom: 1.25rem; padding-bottom: 1rem; }
  /* 元信息在窄屏过长时换行更自然 */
  .doc-article__meta { gap: 0.375rem 0.5rem; }
}

/* 文档权限弹窗（编辑态） */
.featured-curation { display: flex; flex-direction: column; gap: 1rem; }
.featured-curation__row { display: grid; grid-template-columns: minmax(0, 1fr) 7rem; gap: .75rem; }
.featured-curation__field { display: flex; min-width: 0; flex-direction: column; gap: .4rem; }
.featured-curation__field > span { color: var(--iwiki-fg); font-size: .8rem; font-weight: 600; }
.featured-curation__field input,
.featured-curation__field select {
  width: 100%;
  min-height: 2.4rem;
  box-sizing: border-box;
  padding: .5rem .65rem;
  border: 1px solid var(--iwiki-border);
  border-radius: var(--iwiki-radius-sm);
  outline: none;
  background: var(--iwiki-card);
  color: var(--iwiki-fg);
  font: inherit;
  font-size: .82rem;
}
.featured-curation__field input:focus,
.featured-curation__field select:focus { border-color: var(--iwiki-primary); box-shadow: 0 0 0 2px var(--iwiki-primary-shadow); }
.featured-curation__field small,
.featured-curation__hint { margin: 0; color: var(--iwiki-muted-fg); font-size: .72rem; line-height: 1.55; }
@media (max-width: 520px) {
  .featured-curation__row { grid-template-columns: 1fr; }
}

.doc-edit__perm-body {
  display: flex;
  flex-direction: column;
  gap: 24px;
}
.doc-edit__perm-group {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.doc-edit__perm-label {
  font-size: 14px;
  font-weight: 500;
  color: var(--sl-color-text);
}
.doc-edit__perm-row {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.doc-edit__radio {
  display: flex;
  align-items: center;
  padding: 8px 12px;
  border: 1px solid var(--sl-color-gray-300);
  border-radius: 4px;
  cursor: pointer;
  transition: all 0.2s;
}
.doc-edit__radio:hover {
  background: var(--sl-color-gray-100);
}
.doc-edit__radio input {
  margin-right: 8px;
}
.doc-edit__perm-hint {
  font-size: 12px;
  color: var(--sl-color-text-secondary);
}

/* 打印：只保留正文（大纲/评论两栏与悬浮按钮不参与输出） */
@media print {
  .doc-page__col,
  .doc-page__comments-fab { display: none !important; }
  .doc-page__workbench { display: block !important; }
}

/* 系统「减少动效」：收放与抽屉一律瞬时完成，不做宽度/位移过渡 */
@media (prefers-reduced-motion: reduce) {
  .doc-page__workbench,
  .doc-page__col-body,
  .doc-page__col-body--hidden,
  .doc-page__drawer-handle,
  .doc-page__drawer-handle--hidden,
  .doc-page__col--comments {
    transition-duration: 0.01ms !important;
  }
}

@media(max-width:640px){.doc-glossary-tip{max-width:calc(100vw - 16px);box-sizing:border-box}.doc-glossary-tip__link{min-height:44px}}
</style>
