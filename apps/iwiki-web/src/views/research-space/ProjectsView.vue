<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import ResearchState from '@/components/research-space/ResearchState.vue';
import { ResearchApiError, researchSpaceApi } from '@/services/research-space-api';
import { useWikiStore } from '@/stores/wiki';
import type { ActivityDto, CatalogCompetition, CompetitionDto, CompetitionTimelineItem, ProfessorDto, ProjectDto, RecruitmentDto, TeamPostDto } from '@/types/research-space';
import { canShowEditAction, projectsDetailPath, projectsStatusLabel as statusLabel, projectsHubEntries } from './projects-view-model';
import { goBackWithinResearch, researchRouteFallback } from '@/composables/research-space/useResearchRouteBack';

type Resource = 'recruitment' | 'project' | 'competition' | 'activity';
type Section = 'catalog' | 'activities' | 'teams' | 'professor-projects';
const props = defineProps<{ resource?: Resource; section?: Section }>();
const route = useRoute();
const router = useRouter();
const wiki = useWikiStore();
const isAdmin = ref(false);
const capabilities = ref({ isResearchAdmin: false, canManageProfessors: false, canPublishMeeting: false, canPublishActivity: false, canPublishMentorProject: false, canPublishTeamPost: false });
const loading = ref(true);
const loadError = ref<unknown>(null);
const competitions = ref<CompetitionDto[]>([]);
const activities = ref<ActivityDto[]>([]);
const projects = ref<ProjectDto[]>([]);
const recruitments = ref<RecruitmentDto[]>([]);
const teamPosts = ref<TeamPostDto[]>([]);
const catalog = ref<{ technology: CatalogCompetition[]; nonTechnology: CatalogCompetition[]; notices: { '科技类': string[]; '非科技类': string[] } }>({ technology: [], nonTechnology: [], notices: { '科技类': [], '非科技类': [] } });
const timeline = ref<CompetitionTimelineItem[]>([]);
const detail = ref<CompetitionDto | ActivityDto | ProjectDto | RecruitmentDto | null>(null);
const query = ref('');
const search = ref('');
const showComposer = ref(false);
const editing = ref(false);
const editingTeamPostId = ref('');
const editingTeamPostVersion = ref(0);
const copiedTeamContactId = ref('');
const projectsRoot = ref<HTMLElement | null>(null);
const saving = ref(false);
const actionError = ref('');
const composerKind = ref<'team-post' | 'competition' | 'activity' | 'project' | 'recruitment'>('team-post');
const form = ref({ title: '', summary: '', details: '', category: '', sourceName: '', activityType: '', professorId: '', contact: '', neededRoles: '', deadlineAt: '', targetType: 'other', targetId: '', initiatorGrade: '', pageId: '', startsAt: '', endsAt: '', startsOn: '', endsOn: '', status: 'planned' });
const documentSearch = ref('');
const documentMatches = ref<Array<{ id: string; title: string; spaceId: string; pageType?: string; visibility?: string }>>([]);
const documentSearchError = ref('');
const selectedDocumentTitle = ref('');
const professorSearch = ref('');
const professorOptions = ref<ProfessorDto[]>([]);
const professorLoading = ref(false);
const professorSearchError = ref('');
let searchTimer: ReturnType<typeof setTimeout> | undefined;

const currentResource = computed(() => props.resource);
const currentSection = computed(() => props.section);
const currentId = computed(() => String(route.params.id || ''));
const catalogView = computed(() => ['timeline', 'technology', 'nonTechnology'].includes(String(route.query.view)) ? String(route.query.view) : 'timeline');
const isNotFound = computed(() => loadError.value instanceof ResearchApiError && loadError.value.status === 404);
const cards = projectsHubEntries;
const filteredCompetitions = computed(() => filterRows(competitions.value, (item) => `${item.name} ${item.category} ${item.summary}`));
const filteredActivities = computed(() => filterRows(activities.value, (item) => `${item.title} ${item.sourceName} ${item.summary}`));
const activitySections = computed(() => [
  { id: 'competitions', label: '竞赛', items: filteredActivities.value.filter((item) => item.activityType === 'competition') },
  { id: 'events', label: '活动', items: filteredActivities.value.filter((item) => item.activityType !== 'competition') },
]);
const filteredProjects = computed(() => filterRows(projects.value, (item) => `${item.title} ${item.summary} ${item.professors.map((p) => p.name).join(' ')}`));
// 「项目招聘」直接展示现有项目实体；项目状态决定当前/历史标识，详情始终进入项目 Universal Document。
const recruitmentProjects = computed(() => filteredProjects.value);
const recruitmentByProjectId = computed(() => new Map(
  recruitments.value
    .filter((item) => item.project)
    .map((item) => [item.project!.id, item] as const),
));
const filteredRecruitments = computed(() => filterRows(recruitments.value, (item) => `${item.title} ${item.summary} ${item.professor.name} ${item.requirements}`)
  .filter((item) => !item.project || !projects.value.some((project) => project.id === item.project?.id)));
const visibleProfessorOptions = computed(() => {
  const term = professorSearch.value.trim().toLocaleLowerCase();
  return professorOptions.value.filter((item) => !term || `${item.name} ${item.title} ${item.organization}`.toLocaleLowerCase().includes(term)).slice(0, 30);
});
const selectedProfessor = computed(() => professorOptions.value.find((item) => item.id === form.value.professorId));
const filteredTeamPosts = computed(() => filterRows(teamPosts.value, (item) => `${item.title} ${item.summary} ${item.neededRoles.map((r) => r.label).join(' ')}`));
const excludedTimelineEntries = new Set([
  '中国计算机学会（CCF）各专业委员会主办的学科竞赛',
  '“创青春” 全国大学生创业大赛',
]);
const filteredTimeline = computed(() => filterRows(
  timeline.value.filter((item) => !excludedTimelineEntries.has(item.competitionName)),
  (item) => `${item.competitionName} ${item.category} ${item.organizer} ${item.classLevel}`,
));
const timelineGroupsRaw = computed(() => {
  const groups = new Map<string, CompetitionTimelineItem[]>();
  for (const item of filteredTimeline.value) {
    const month = item.previousEventDate ? item.previousEventDate.slice(0, 7) : '时间暂缺';
    groups.set(month, [...(groups.get(month) ?? []), item]);
  }
  return [...groups.entries()].sort(([a], [b]) => a === '时间暂缺' ? 1 : b === '时间暂缺' ? -1 : a.localeCompare(b));
});
const detailTitle = computed(() => detail.value ? ('name' in detail.value ? detail.value.name : detail.value.title) : '');
const academicMonthOrder = [9, 10, 11, 12, 1, 2, 3, 4, 5, 6, 7, 8];
const timelineGroups = computed(() => [...timelineGroupsRaw.value].sort(([a], [b]) => {
  const aMonth = Number(/^\d{4}-(\d{2})$/.exec(a)?.[1] ?? 0);
  const bMonth = Number(/^\d{4}-(\d{2})$/.exec(b)?.[1] ?? 0);
  const aOrder = aMonth ? academicMonthOrder.indexOf(aMonth) : Number.MAX_SAFE_INTEGER;
  const bOrder = bMonth ? academicMonthOrder.indexOf(bMonth) : Number.MAX_SAFE_INTEGER;
  return aOrder - bOrder || a.localeCompare(b, 'zh-CN');
}));
const canEditDetail = computed(() => {
  if (!detail.value) return false;
  if ('professor' in detail.value) return canShowEditAction('recruitment', isAdmin.value, detail.value.canEdit);
  if ('professors' in detail.value) return canShowEditAction('project', isAdmin.value, detail.value.canEdit);
  if ('name' in detail.value) return canShowEditAction('competition', isAdmin.value);
  return canShowEditAction('activity', isAdmin.value, detail.value.canEdit);
});

function filterRows<T>(rows: T[], getText: (row: T) => string) {
  const term = search.value.trim().toLocaleLowerCase();
  return term ? rows.filter((row) => getText(row).toLocaleLowerCase().includes(term)) : rows;
}
async function copyTeamContact(item: TeamPostDto) {
  if (!item.contact || !navigator.clipboard) return;
  try {
    await navigator.clipboard.writeText(item.contact);
    copiedTeamContactId.value = item.id;
    window.setTimeout(() => {
      if (copiedTeamContactId.value === item.id) copiedTeamContactId.value = '';
    }, 1800);
  } catch {
    actionError.value = '复制联系方式失败，请手动复制。';
  }
}
async function handleTeamContactCopy(event: MouseEvent) {
  const contactRow = (event.target as HTMLElement | null)?.closest<HTMLElement>('.team-card .contact-row');
  if (!contactRow) return;
  const card = contactRow.closest<HTMLElement>('.team-card[id^="team-"]');
  const item = card ? teamPosts.value.find((entry) => `team-${entry.id}` === card.id) : undefined;
  if (!item?.contact) return;
  await copyTeamContact(item);
  contactRow.dataset.copyLabel = copiedTeamContactId.value === item.id ? '已复制' : '复制';
  window.setTimeout(() => {
    if (contactRow.dataset.copyLabel === '已复制') delete contactRow.dataset.copyLabel;
  }, 1800);
}
watch(query, (value) => {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { search.value = value; }, 250);
});

async function discoverAdmin() {
  try { capabilities.value = await researchSpaceApi.getCapabilities(); isAdmin.value = capabilities.value.isResearchAdmin; }
  catch { capabilities.value = { isResearchAdmin:false,canManageProfessors:false,canPublishMeeting:false,canPublishActivity:false,canPublishMentorProject:false,canPublishTeamPost:false }; isAdmin.value = false; }
  if (!currentResource.value) await loadDashboard();
}

async function loadDashboard() {
  loading.value = true; loadError.value = null;
  try {
    const results = await Promise.all([
      researchSpaceApi.getCompetitions({ page: 1, pageSize: 100 }),
      Promise.all([researchSpaceApi.getActivities({ upcoming: true, page: 1, pageSize: 100 }), researchSpaceApi.getActivities({ status: 'ended', page: 1, pageSize: 100 }), capabilities.value.canPublishActivity ? researchSpaceApi.getActivities({ status: 'cancelled', page: 1, pageSize: 100 }) : Promise.resolve({items:[]})]).then(([upcoming,ended,cancelled])=>({items:[...new Map([...upcoming.items,...ended.items,...cancelled.items].map((item)=>[item.id,item])).values()]})),
      Promise.all([researchSpaceApi.getProjects({ page: 1, pageSize: 100 }), capabilities.value.canPublishMentorProject ? researchSpaceApi.getProjects({ status: 'planned', page: 1, pageSize: 100 }) : Promise.resolve({items:[]})]).then(([publicProjects,owned])=>({items:[...publicProjects.items,...owned.items.filter(item=>!publicProjects.items.some(entry=>entry.id===item.id))]})),
      researchSpaceApi.getRecruitments({ page: 1, pageSize: 100 }),
      researchSpaceApi.getTeamPosts({ page: 1, pageSize: 100 }),
    ]);
    competitions.value = results[0].items; activities.value = results[1].items;
    projects.value = results[2].items; recruitments.value = results[3].items; teamPosts.value = results[4].items;
    if (currentSection.value === 'catalog') {
      const [catalogData, timelineData] = await Promise.all([researchSpaceApi.getCompetitionCatalog(), researchSpaceApi.getCompetitionTimeline()]);
      catalog.value = catalogData;
      timeline.value = timelineData.map((item) => ({ ...item,
        previousEventDate: item.competitionName === '中山大学人工智能新手赛' ? '2026-04-18' : item.competitionName.includes('创青春') ? '' : item.previousEventDate,
      }));
    }
  } catch (error) { loadError.value = error; }
  finally { loading.value = false; }
}

async function loadDetail() {
  if (!currentResource.value || !currentId.value) { detail.value = null; return; }
  loading.value = true; loadError.value = null; detail.value = null;
  try {
    const id = currentId.value;
    if (currentResource.value === 'recruitment') detail.value = await researchSpaceApi.getRecruitment(id);
    else if (currentResource.value === 'project') detail.value = await researchSpaceApi.getProject(id);
    else if (currentResource.value === 'competition') detail.value = await researchSpaceApi.getCompetition(id);
    else detail.value = await researchSpaceApi.getActivity(id);
  } catch (error) { loadError.value = error; }
  finally { loading.value = false; }
}
watch([currentResource, currentId, currentSection], () => currentResource.value ? void loadDetail() : void loadDashboard(), { immediate: true });
onMounted(() => {
  void discoverAdmin();
  projectsRoot.value?.addEventListener('click', handleTeamContactCopy);
});
onBeforeUnmount(() => projectsRoot.value?.removeEventListener('click', handleTeamContactCopy));

function openCreate(kind: typeof composerKind.value) {
  editing.value = false; editingTeamPostId.value = '';
  composerKind.value = kind; actionError.value = '';
  form.value = { title: '', summary: '', details: '', category: '', sourceName: '', activityType: '', professorId: '', contact: '', neededRoles: '', deadlineAt: '', targetType: 'other', targetId: '', initiatorGrade: '', pageId: '', startsAt: '', endsAt: '', startsOn: '', endsOn: '', status: composerKind.value === 'project' ? 'planned' : 'published' };
  documentSearch.value = ''; documentMatches.value = []; selectedDocumentTitle.value = ''; documentSearchError.value = '';
  professorSearch.value = ''; professorSearchError.value = '';
  if (kind === 'recruitment') void loadProfessorOptions();
  showComposer.value = true;
}
function openEditTeamPost(item: TeamPostDto) {
  editing.value = true; editingTeamPostId.value = item.id; editingTeamPostVersion.value = item.version; composerKind.value = 'team-post'; actionError.value = '';
  form.value = { ...form.value, title: item.title, summary: item.summary, targetType: 'other', targetId: '', initiatorGrade: item.initiatorGrade, contact: item.contact, neededRoles: item.neededRoles.map((role) => role.label).join(', ') };
  showComposer.value = true;
}
function openEditActivity(item: ActivityDto) {
  detail.value = item;
  editing.value = true; composerKind.value = 'activity'; actionError.value = '';
  form.value = { ...form.value, title: item.title, summary: item.summary, details: item.details, sourceName: item.sourceName, activityType: item.activityType, pageId: item.pageId, startsAt: item.startsAt?.slice(0,16) || '', endsAt: item.endsAt?.slice(0,16) || '', status: item.status };
  selectedDocumentTitle.value = item.pageId ? '已关联的万能文档' : '';
  showComposer.value = true;
}
function openEditProject(item: ProjectDto) {
  detail.value = item;
  editing.value = true; composerKind.value = 'project'; actionError.value = '';
  form.value = { ...form.value, title: item.title, summary: item.summary, details: item.details, pageId: item.pageId || '', startsOn: item.startsOn || '', endsOn: item.endsOn || '', status: item.status };
  showComposer.value = true;
}
function openEdit() {
  if (!detail.value) return;
  editing.value = true; actionError.value = '';
  if ('professor' in detail.value) {
    composerKind.value = 'recruitment';
    form.value = { ...form.value, title: detail.value.title, summary: detail.value.summary, details: detail.value.details, professorId: detail.value.professor.id, contact: detail.value.contact, neededRoles: detail.value.requirements, deadlineAt: detail.value.deadlineAt?.slice(0, 10) || '', category: '', sourceName: '', activityType: 'activity', targetType: 'competition', initiatorGrade: '', pageId: '', startsOn: '' };
    selectedDocumentTitle.value = '';
    professorSearch.value = detail.value.professor.name;
    void loadProfessorOptions();
    if (detail.value.project) void researchSpaceApi.getProject(detail.value.project.id).then((project) => {
      form.value.pageId = project.pageId || '';
      form.value.startsOn = project.startsOn || '';
      selectedDocumentTitle.value = project.pageId ? '已关联的万能文档' : '';
    }).catch(() => undefined);
  } else if ('professors' in detail.value) {
    composerKind.value = 'project';
    form.value = { ...form.value, title: detail.value.title, summary: detail.value.summary, details: detail.value.details };
  } else if ('name' in detail.value) {
    composerKind.value = 'competition';
    form.value = { ...form.value, title: detail.value.name, summary: detail.value.summary, details: detail.value.details, category: detail.value.category };
  } else {
    composerKind.value = 'activity';
    form.value = { ...form.value, title: detail.value.title, summary: detail.value.summary, details: detail.value.details, sourceName: detail.value.sourceName, activityType: detail.value.activityType };
  }
  showComposer.value = true;
}
async function withdrawTeamPost(item: TeamPostDto) {
  if (!item.canEdit || !window.confirm('撤销这条组队帖？撤销后将不再对外展示。')) return;
  actionError.value = '';
  try {
    await researchSpaceApi.updateTeamPost(item.id, { status: 'withdrawn', expectedVersion: item.version });
    await loadDashboard();
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : '撤销失败，请稍后重试。';
  }
}
function linkedRecruitment(projectId: string): RecruitmentDto | undefined {
  return recruitmentByProjectId.value.get(projectId);
}
function openEditRecruitment(item: RecruitmentDto | undefined) {
  if (!item?.canEdit) return;
  detail.value = item;
  documentSearch.value = '';
  documentMatches.value = [];
  documentSearchError.value = '';
  openEdit();
}
function splitTags(value: string) { return value.split(',').map((item) => item.trim()).filter(Boolean); }
async function findUniversalDocuments() {
  documentSearchError.value = '';
  try {
    const pages = await wiki.searchPages(documentSearch.value.trim());
    documentMatches.value = pages.filter((page) => page.pageType === 'universal' && page.visibility === 'public').slice(0, 12);
  } catch (error) { documentSearchError.value = error instanceof Error ? error.message : '文档搜索失败'; }
}
function selectUniversalDocument(page: { id: string; title: string }) {
  form.value.pageId = page.id;
  selectedDocumentTitle.value = page.title;
}
function clearUniversalDocument() {
  form.value.pageId = '';
  selectedDocumentTitle.value = '';
}
async function createUniversalDocument() {
  const space = wiki.getSharedSpaces().find((item) => wiki.canCreatePageInSpace(item));
  if (!space) { documentSearchError.value = '没有可创建公开文档的共享空间，请先在知识库中选择或申请空间权限。'; return; }
  try {
    const title = form.value.title.trim() || documentSearch.value.trim() || (composerKind.value === 'recruitment' ? '项目详情' : '活动详情');
    const pageId = await wiki.createPage(space.id, title, null, 'public', [], '', [], undefined, undefined, 'universal');
    form.value.pageId = pageId;
    selectedDocumentTitle.value = title;
    documentSearchError.value = '';
  } catch (error) { documentSearchError.value = error instanceof Error ? error.message : '创建万能文档失败'; }
}
async function loadProfessorOptions() {
  professorLoading.value = true; professorSearchError.value = '';
  try { professorOptions.value = (await researchSpaceApi.getProfessors({ page: 1, pageSize: 100 })).items; }
  catch (error) { professorSearchError.value = error instanceof Error ? error.message : '导师列表加载失败'; }
  finally { professorLoading.value = false; }
}
async function submitCreate() {
  if (saving.value || !form.value.title.trim()) return;
  if (composerKind.value === 'activity' && !form.value.activityType) { actionError.value = '请选择发布类型：竞赛或活动。'; return; }
  saving.value = true; actionError.value = '';
  const data = form.value;
  try {
    if (editing.value && editingTeamPostId.value) {
      await researchSpaceApi.updateTeamPost(editingTeamPostId.value, { title: data.title, summary: data.summary, targetType: 'other', initiatorGrade: data.initiatorGrade, contact: data.contact, neededRoles: splitTags(data.neededRoles).map((label) => ({ key: label.toLocaleLowerCase().replace(/\s+/g, '-'), label })), expectedVersion: editingTeamPostVersion.value });
      showComposer.value = false; editing.value = false; editingTeamPostId.value = ''; await loadDashboard();
      return;
    }
    if (editing.value && detail.value) {
      const version = detail.value.version;
      if ('professor' in detail.value) {
        if (detail.value.project) {
          const updated = await researchSpaceApi.updatePublishedProjectRecruitment(detail.value.id, { title: data.title, summary: data.summary, details: data.details, requirements: data.neededRoles, contact: data.contact, pageId: data.pageId || null, startsOn: data.startsOn || null, deadlineAt: data.deadlineAt || null, expectedVersion: version });
          detail.value = updated.recruitment;
        } else detail.value = await researchSpaceApi.updateRecruitment(detail.value.id, { title: data.title, summary: data.summary, details: data.details, requirements: data.neededRoles, contact: data.contact, deadlineAt: data.deadlineAt || null, expectedVersion: version });
      }
      else if ('professors' in detail.value) detail.value = await researchSpaceApi.updateProject(detail.value.id, { title: data.title, summary: data.summary, details: data.details, pageId: data.pageId || null, startsOn: data.startsOn || null, endsOn: data.endsOn || null, status: data.status, expectedVersion: version });
      else if ('name' in detail.value) detail.value = await researchSpaceApi.updateCompetition(detail.value.id, { name: data.title, category: data.category, summary: data.summary, details: data.details, expectedVersion: version });
      else detail.value = await researchSpaceApi.updateActivity(detail.value.id, { title: data.title, activityType: data.activityType, sourceName: data.sourceName, summary: data.summary, details: data.details, pageId: data.pageId, startsAt: data.startsAt || null, endsAt: data.endsAt || null, status: data.status, expectedVersion: version });
      showComposer.value = false; editing.value = false;
      if (currentSection.value) await loadDashboard();
      return;
    }
    if (composerKind.value === 'team-post') {
      const post = await researchSpaceApi.createTeamPost({ title: data.title, summary: data.summary, targetType: 'other', initiatorGrade: data.initiatorGrade, contact: data.contact, neededRoles: splitTags(data.neededRoles).map((label) => ({ key: label.toLocaleLowerCase().replace(/\s+/g, '-'), label })) });
      showComposer.value = false; await loadDashboard(); await router.push(`/research/projects#team-${encodeURIComponent(post.id)}`);
    } else if (composerKind.value === 'competition') {
      await researchSpaceApi.createCompetition({ name: data.title, category: data.category, summary: data.summary, details: data.details, isFeatured: true });
      showComposer.value = false; await loadDashboard();
    } else if (composerKind.value === 'activity') {
      await researchSpaceApi.createActivity({ title: data.title, activityType: data.activityType, sourceName: data.sourceName, summary: data.summary, details: data.details, pageId: data.pageId, startsAt: data.startsAt || null, endsAt: data.endsAt || null, status: 'published' });
      showComposer.value = false; await loadDashboard();
    } else if (composerKind.value === 'project') {
      await researchSpaceApi.createProject({ title: data.title, summary: data.summary, details: data.details, professorId: data.professorId, pageId: data.pageId || null, startsOn: data.startsOn || null, endsOn: data.endsOn || null, status: 'planned' });
      showComposer.value = false; await loadDashboard();
    } else {
      if (!data.professorId) { actionError.value = '请选择负责导师。'; return; }
      const created = await researchSpaceApi.createPublishedProjectRecruitment({ title: data.title, summary: data.summary, details: data.details, requirements: data.neededRoles, contact: data.contact, professorId: data.professorId, pageId: data.pageId || null, startsOn: data.startsOn || null, deadlineAt: data.deadlineAt || null });
      showComposer.value = false;
      await loadDashboard();
      await router.push(created.project.documentUrl || created.project.href);
    }
  } catch (error) { actionError.value = error instanceof Error ? error.message : '保存失败，请稍后重试。'; }
  finally { saving.value = false; }
}

async function withdrawActivityFromCard(item: ActivityDto) {
  if (!canShowEditAction('activity', isAdmin.value, item.canEdit) || !['published', 'ended'].includes(item.status) || !window.confirm('撤销这条活动？撤销后将不再对外展示。')) return;
  actionError.value = '';
  try {
    await researchSpaceApi.withdrawActivity(item.id, item.version);
    await loadDashboard();
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : '撤销活动失败，请稍后重试。';
  }
}
async function restoreActivityFromCard(item: ActivityDto) {
  if (!canShowEditAction('activity', isAdmin.value, item.canEdit) || item.status !== 'cancelled' || !window.confirm('恢复这条活动？恢复后将重新出现在正常活动列表。')) return;
  actionError.value = '';
  try {
    await researchSpaceApi.restoreActivity(item.id, item.version);
    await loadDashboard();
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : '恢复活动失败，请稍后重试。';
  }
}

async function transitionRecruitment(action: 'publish' | 'end' | 'withdraw') {
  if (!detail.value || !('professor' in detail.value)) return;
  actionError.value = '';
  try { detail.value = await researchSpaceApi.transitionRecruitment(detail.value.id, action); }
  catch (error) { actionError.value = error instanceof Error ? error.message : '状态更新失败。'; }
}
function dateLabel(value: string | null | undefined) {
  if (!value) return '时间待定';
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: value.includes('T') ? 'short' : undefined }).format(date);
}
function goBack() {
  void goBackWithinResearch(router, researchRouteFallback(String(route.name)));
}
async function transitionRecruitmentFromCard(item: RecruitmentDto | undefined, action: 'end' | 'withdraw') {
  if (!item?.canEdit || item.status !== 'published') return;
  actionError.value = '';
  try {
    await researchSpaceApi.transitionRecruitment(item.id, action);
    await loadDashboard();
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : '项目招聘状态更新失败。';
  }
}
async function withdrawProjectFromCard(item: ProjectDto) {
  if (!item.canEdit || (item.status !== 'active' && item.status !== 'planned')) return;
  actionError.value = '';
  try {
    const recruitment = linkedRecruitment(item.id);
    if (recruitment?.status === 'published') await researchSpaceApi.transitionRecruitment(recruitment.id, 'withdraw');
    else await researchSpaceApi.updateProject(item.id, { status: 'cancelled', expectedVersion: item.version });
    await loadDashboard();
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : '导师项目撤销失败。';
  }
}
function goCatalogView(view: 'timeline' | 'technology' | 'nonTechnology') { void router.push({ path: '/research/projects/catalog', query: { ...route.query, view } }); }
function categoryView(category: string) { return category === '科技类' ? 'technology' : 'nonTechnology'; }
function catalogRows(view: string) { return view === 'technology' ? catalog.value.technology : catalog.value.nonTechnology; }
function competitionAnchor(name: string) { return `catalog-${encodeURIComponent(name)}`; }
</script>

<template>
  <div ref="projectsRoot" class="research-page projects-page">
    <template v-if="currentResource">
      <button class="back-button" type="button" @click="goBack">← <span>返回竞赛与项目</span></button>
      <ResearchState v-if="loading" kind="loading" title="正在加载详情…" />
      <ResearchState v-else-if="loadError" :kind="isNotFound ? 'empty' : loadError instanceof ResearchApiError && loadError.status === 403 ? 'forbidden' : 'error'" :title="isNotFound ? '这条信息已不存在' : '详情暂时无法加载'" description="请返回列表，或稍后重试。" @retry="loadDetail" />
      <article v-else-if="detail" class="detail-card">
        <div class="detail-card__eyebrow">{{ currentResource === 'recruitment' ? '教师项目招募' : currentResource === 'project' ? '教师项目' : currentResource === 'competition' ? '固定竞赛' : '近期活动' }}</div>
        <h1>{{ detailTitle }}</h1>
        <template v-if="'professor' in detail">
          <p class="detail-card__lead">{{ detail.summary }}</p>
          <div class="meta-row"><span>{{ detail.professor.name }} · {{ detail.professor.title }}</span><span>{{ statusLabel(detail.status) }}</span><span>截止：{{ dateLabel(detail.deadlineAt) }}</span></div>
          <div v-if="detail.project || detail.competition" class="linked-record">{{ detail.project?.title || detail.competition?.name }}</div>
          <section v-if="detail.requirements" class="detail-section"><h2>所需能力</h2><p>{{ detail.requirements }}</p></section>
          <section v-if="detail.neededRoles.length" class="tag-list"><span v-for="role in detail.neededRoles" :key="role" class="tag">{{ role }}</span></section>
          <section v-if="detail.details" class="detail-section"><h2>详细介绍</h2><p class="prewrap">{{ detail.details }}</p></section>
          <section v-if="detail.contact" class="detail-section"><h2>联系方式</h2><p>{{ detail.contact }}</p></section>
          <div v-if="canEditDetail" class="action-row"><button v-if="detail.status === 'draft'" class="primary-button" type="button" @click="transitionRecruitment('publish')">发布招募</button><button v-if="detail.status === 'published'" class="secondary-button" type="button" @click="transitionRecruitment('end')">结束招募</button><button v-if="detail.status === 'draft' || detail.status === 'published'" class="quiet-button" type="button" @click="transitionRecruitment('withdraw')">撤回</button></div>
        </template>
        <template v-else-if="'professors' in detail">
          <p class="detail-card__lead">{{ detail.summary }}</p><div class="meta-row"><span>{{ detail.professors.map((p) => `${p.name}（${p.role === 'lead' ? '负责人' : '成员'}）`).join('、') }}</span><span>{{ statusLabel(detail.status) }}</span><span>{{ dateLabel(detail.startsOn) }}<template v-if="detail.endsOn"> — {{ dateLabel(detail.endsOn) }}</template></span></div>
          <section v-if="detail.details" class="detail-section"><h2>项目介绍</h2><p class="prewrap">{{ detail.details }}</p></section>
        </template>
        <template v-else-if="'name' in detail">
          <p class="detail-card__lead">{{ detail.summary }}</p><div class="meta-row"><span>{{ detail.category || '竞赛' }}</span><span>{{ detail.typicalSchedule || '时间以官方通知为准' }}</span><span>{{ statusLabel(detail.status) }}</span></div>
          <section v-if="detail.bonusInfo" class="detail-section"><h2>综测 / 加分信息</h2><p>{{ detail.bonusInfo }}</p></section>
          <section v-if="detail.details" class="detail-section"><h2>赛事说明</h2><p class="prewrap">{{ detail.details }}</p></section>
          <a v-if="detail.officialUrl" class="primary-button as-link" :href="detail.officialUrl" target="_blank" rel="noopener noreferrer">官方信息 ↗</a>
        </template>
        <template v-else>
          <p class="detail-card__lead">{{ detail.summary }}</p><div class="meta-row"><span v-if="detail.sourceName">{{ detail.sourceName }}</span><span>{{ dateLabel(detail.startsAt) }}<template v-if="detail.endsAt"> — {{ dateLabel(detail.endsAt) }}</template></span><span>{{ statusLabel(detail.status) }}</span></div>
          <section v-if="detail.details" class="detail-section"><h2>活动介绍</h2><p class="prewrap">{{ detail.details }}</p></section><a v-if="detail.detailUrl" class="primary-button as-link" :href="detail.detailUrl" target="_blank" rel="noopener noreferrer">查看活动信息 ↗</a>
        </template>
        <p v-if="actionError" class="form-error" role="alert">{{ actionError }}</p>
        <button v-if="canEditDetail" class="quiet-button detail-edit" type="button" @click="openEdit">编辑信息</button>
      </article>
    </template>

    <template v-else>
      <header class="research-page__header"><div><h1>{{ currentSection ? ({ catalog: '竞赛列表', activities: '近期动态', teams: '组队广场', 'professor-projects': '导师项目' } as const)[currentSection] : '竞赛与项目' }}</h1><p>{{ currentSection ? '浏览和发布科研项目空间的信息。' : '选择一个板块，查看竞赛目录、活动、组队或导师项目。' }}</p></div></header>
      <nav v-if="!currentSection" class="hub-grid" aria-label="竞赛与项目入口"><RouterLink v-for="card in cards" :key="card.id" :to="card.path" class="hub-card"><span class="hub-card__icon" aria-hidden="true">{{ card.icon }}</span><span class="hub-card__content"><strong>{{ card.title }}</strong><small>{{ card.description }}</small></span><span class="hub-card__arrow" aria-hidden="true">→</span></RouterLink></nav>
      <div v-else class="toolbar"><label class="search-box"><span aria-hidden="true">⌕</span><input v-model="query" type="search" placeholder="搜索当前列表" /></label>
        <button v-if="capabilities.canPublishTeamPost && currentSection === 'teams'" class="primary-button" type="button" @click="openCreate('team-post')">＋ 发布组队帖</button>
        <details v-if="(currentSection === 'activities' && capabilities.canPublishActivity) || (currentSection === 'professor-projects' && capabilities.canPublishMentorProject)" class="admin-create"><summary>发布内容</summary><div class="admin-create__menu"><button v-if="currentSection === 'activities' && capabilities.canPublishActivity" type="button" @click="openCreate('activity')">发布竞赛 / 活动</button><button v-if="currentSection === 'professor-projects' && capabilities.canPublishMentorProject" type="button" @click="openCreate('recruitment')">发布课题招募</button></div></details>
      </div>
      <ResearchState v-if="loading" kind="loading" title="正在加载竞赛与项目…" />
      <ResearchState v-else-if="loadError" :kind="loadError instanceof ResearchApiError && loadError.status === 403 ? 'forbidden' : 'error'" title="竞赛与项目暂时无法加载" description="请稍后重试；如果问题持续，请联系科研空间管理员。" @retry="loadDashboard" />
      <template v-else>
        <p v-if="actionError" class="form-error" role="alert">{{ actionError }}</p>
        <section v-if="currentSection === 'catalog'" class="content-section catalog-section">
          <nav class="catalog-tabs" aria-label="竞赛列表视图">
            <button v-for="tab in [{id:'timeline',label:'时间轴'},{id:'technology',label:'科技类'},{id:'nonTechnology',label:'非科技类'}]" :key="tab.id" type="button" :aria-current="catalogView === tab.id ? 'page' : undefined" @click="goCatalogView(tab.id as 'timeline' | 'technology' | 'nonTechnology')">{{ tab.label }}</button>
          </nav>
          <template v-if="catalogView === 'timeline'">
            <p class="catalog-notice timeline-notice">以下时间根据上一届公开举办时间整理，仅供年度规划参考，本届实际时间以官方通知为准。</p>
            <section v-for="([month, items]) in timelineGroups" :key="month" class="timeline-month"><h2>{{ month === '时间暂缺' ? month : `${month.replace('-', '年')}月` }}</h2><div class="timeline-list"><article v-for="item in items" :key="`${item.category}-${item.competitionName}`" class="timeline-card"><div class="timeline-card__date">{{ item.previousEventDate || '时间暂缺' }}</div><div class="timeline-card__main"><h3>{{ item.competitionName }}</h3><div class="timeline-card__meta"><span class="tag" :class="item.category === '科技类' ? 'tag--blue' : 'tag--amber'">{{ item.category }}</span><span v-if="item.classLevel">{{ item.classLevel }}</span><span v-if="item.organizer">{{ item.organizer }}</span></div><p v-if="item.note">{{ item.note }}</p></div><RouterLink v-if="item.documentUrl" class="card-link" :to="item.documentUrl">查看竞赛文档 →</RouterLink><RouterLink v-else class="card-link" :to="{ path: '/research/projects/catalog', query: { view: categoryView(item.category) }, hash: `#${competitionAnchor(item.competitionName)}` }">查看类别列表 →</RouterLink></article></div></section>
          </template>
          <template v-else>
            <div class="catalog-table-wrap"><table class="catalog-table"><caption>{{ catalogView === 'technology' ? '科技类竞赛' : '非科技类竞赛' }}</caption><thead><tr><th>竞赛名称</th><th>主办单位</th><th>类级</th><th v-if="catalogView === 'technology'">加分等级</th><th>奖项</th><th>上一届举办时间</th><th>备注</th></tr></thead><tbody><template v-for="group in filterRows(catalogRows(catalogView), item => `${item.competitionName} ${item.organizer} ${item.classLevel}`)" :key="group.competitionName"><tr v-for="(award,index) in group.awards" :id="index === 0 ? competitionAnchor(group.competitionName) : undefined" :key="`${group.competitionName}-${index}`"><template v-if="index === 0"><th scope="rowgroup" :rowspan="group.awards.length">{{ group.competitionName }}</th><td :rowspan="group.awards.length">{{ group.organizer }}</td><td :rowspan="group.awards.length">{{ group.classLevel }}</td></template><td v-if="catalogView === 'technology'">{{ award.bonusLevel }}</td><td>{{ award.award }}</td><td v-if="index === 0" :rowspan="group.awards.length">{{ group.previousEventDate }}</td><td v-if="index === 0" :rowspan="group.awards.length">{{ group.note }}</td></tr></template></tbody></table></div>
            <p v-for="note in catalog.notices[catalogView === 'technology' ? '科技类' : '非科技类']" :key="note" class="catalog-notice">{{ note }}</p>
          </template>
        </section>
        <section v-if="currentSection === 'activities'" id="activities" class="activity-feed">
          <section v-for="section in activitySections" :id="section.id" :key="section.id" class="content-section activity-section"><div class="section-heading"><div><span class="section-kicker">近期动态</span><h2>{{ section.label }}</h2></div><span class="section-count">{{ section.items.length }}</span></div>
            <div v-if="section.items.length" class="card-grid"><article v-for="item in section.items" :key="item.id" class="content-card activity-card">
              <div class="card-topline"><span class="tag tag--blue">{{ section.label }}</span><span v-if="item.sourceName" class="source-label">{{ item.sourceName }}</span></div>
              <div><h3><RouterLink :to="item.documentUrl">{{ item.title }}</RouterLink></h3><div v-if="item.subtitle" class="activity-card__subtitle">{{ item.subtitle }}</div></div>
              <p>{{ item.summary || '打开万能文档查看完整信息。' }}</p>
              <div v-if="item.organizer" class="activity-card__organizer"><strong>主办</strong><span>{{ item.organizer }}</span></div>
              <div v-if="item.facts.length" class="activity-card__facts"><span v-for="fact in item.facts" :key="fact">{{ fact }}</span></div>
              <div v-if="item.tags.length" class="project-tags activity-card__tags"><span v-for="tag in item.tags.slice(0, 5)" :key="tag">{{ tag }}</span></div>
              <div class="card-meta"><span v-if="item.deadline">截止：{{ item.deadline }}</span><span v-else>{{ dateLabel(item.startsAt) }}<template v-if="item.endsAt"> — {{ dateLabel(item.endsAt) }}</template></span><span>{{ item.statusLabel || statusLabel(item.status) }}</span></div>
              <div class="activity-card__actions"><RouterLink class="card-link" :to="item.documentUrl">查看{{ section.label }}文档 →</RouterLink><a v-if="item.officialUrl" :href="item.officialUrl" target="_blank" rel="noopener noreferrer">官方网站 ↗</a></div>
              <div v-if="canShowEditAction('activity', isAdmin, item.canEdit)" class="action-row activity-card__manage"><button class="secondary-button" type="button" @click="openEditActivity(item)">{{ section.id === 'competitions' ? '编辑' : '编辑活动' }}</button><button v-if="item.status === 'published' || item.status === 'ended'" class="quiet-button danger-button" type="button" @click="withdrawActivityFromCard(item)">{{ section.id === 'competitions' ? '撤销' : '撤销活动' }}</button><button v-else-if="item.status === 'cancelled'" class="quiet-button" type="button" @click="restoreActivityFromCard(item)">{{ section.id === 'competitions' ? '恢复' : '恢复活动' }}</button></div>
            </article></div>
            <p v-else class="section-empty">暂无近期{{ section.label }}。</p>
          </section>
        </section>
        <section v-if="currentSection === 'professor-projects'" id="opportunities" class="content-section">
          <section class="content-section"><div class="section-heading"><div><span class="section-kicker">导师项目</span><h2>项目招聘</h2></div><span class="section-count">{{ filteredRecruitments.length + recruitmentProjects.length }}</span></div>
          <div v-if="filteredRecruitments.length || recruitmentProjects.length" class="card-grid">
            <article v-for="item in recruitmentProjects" :key="`recruitment-project-${item.id}`" class="content-card project-recruitment-card"><div class="card-topline"><span class="tag tag--amber">{{ item.status === 'active' ? '正在招聘' : item.status === 'planned' ? '筹备中' : '历史 / 已结束' }}</span><span class="status-pill">{{ statusLabel(item.status) }}</span></div><h3><RouterLink :to="item.documentUrl || projectsDetailPath('project', item.id)">{{ item.title }}</RouterLink></h3><p>{{ item.summary }}</p><div v-if="item.tags.length" class="project-tags"><span v-for="tag in item.tags" :key="tag">{{ tag }}</span></div><div v-if="item.roles.length" class="project-roles"><strong>岗位</strong><span v-for="role in item.roles" :key="role.name">{{ role.name }} ×{{ role.count }}</span></div><div class="card-meta"><span>导师：{{ item.professors.map((p) => p.name).join('、') }}</span><span>周期：{{ dateLabel(item.startsOn) }} — {{ dateLabel(item.endsOn) }}</span></div><RouterLink class="card-link" :to="item.documentUrl || projectsDetailPath('project', item.id)">查看项目详情 →</RouterLink><div v-if="item.canEdit" class="action-row"><button class="secondary-button" type="button" @click="linkedRecruitment(item.id) ? openEditRecruitment(linkedRecruitment(item.id)) : openEditProject(item)">编辑项目</button><button v-if="item.status === 'active' || item.status === 'planned'" class="quiet-button danger-button" type="button" @click="withdrawProjectFromCard(item)">撤销项目</button></div></article>
            <article v-for="item in filteredRecruitments" :key="`recruitment-${item.id}`" class="content-card"><div class="card-topline"><span class="tag tag--amber">课题招募</span><span class="status-pill">{{ statusLabel(item.status) }}</span></div><h3><RouterLink :to="projectsDetailPath('recruitment', item.id)">{{ item.title }}</RouterLink></h3><p>{{ item.summary || item.requirements || '招募详情请打开查看。' }}</p><div class="card-meta"><span>{{ item.professor.name }}</span><span>截止：{{ dateLabel(item.deadlineAt) }}</span></div><RouterLink class="card-link" :to="projectsDetailPath('recruitment', item.id)">查看详情 →</RouterLink><div v-if="item.canEdit" class="action-row"><button class="secondary-button" type="button" @click="openEditRecruitment(item)">编辑招聘</button><button v-if="item.status === 'published'" class="quiet-button danger-button" type="button" @click="transitionRecruitmentFromCard(item, 'withdraw')">撤销招聘</button></div></article>
          </div><p v-else class="section-empty">暂无项目招聘。</p></section>
        </section>
        <section v-if="currentSection === 'teams'" id="team-posts" class="content-section"><div class="section-heading"><div><span class="section-kicker">寻找队友</span><h2>组队广场</h2></div><span class="section-count">{{ filteredTeamPosts.length }}</span></div>
          <div v-if="filteredTeamPosts.length" class="card-grid"><article v-for="item in filteredTeamPosts" :id="`team-${item.id}`" :key="item.id" class="content-card team-card"><div class="card-topline"><span class="status-pill">{{ statusLabel(item.status) }}</span></div><h3>{{ item.title }}</h3><p>{{ item.summary || '发起人尚未填写详细说明。' }}</p><div class="role-tags"><span v-for="role in item.neededRoles" :key="role.key" class="tag">需要 {{ role.label }}</span><span v-if="!item.neededRoles.length" class="muted">暂无角色缺口说明</span></div><div class="card-meta"><span>发起人：{{ item.initiatorName || '用户' }}</span><span>{{ item.initiatorGrade || '年级待补充' }}</span><span>截止：{{ dateLabel(item.expiresAt) }}</span></div><div class="contact-row"><span>联系方式</span><strong>{{ item.contact || '未提供' }}</strong></div><div v-if="canShowEditAction('team-post', isAdmin, item.canEdit)" class="action-row team-card__manage"><button class="secondary-button" type="button" @click="openEditTeamPost(item)">编辑组队帖</button><button v-if="item.status === 'open'" class="quiet-button danger-button" type="button" @click="withdrawTeamPost(item)">撤销组队帖</button></div></article></div>
          <p v-else class="section-empty">暂无开放组队帖，发布一条招募队友吧。</p>
        </section>
      </template>
    </template>

    <div v-if="showComposer" class="modal-backdrop" @click.self="showComposer = false"><form class="composer" @submit.prevent="submitCreate"><div class="composer__head"><div><span class="section-kicker">{{ composerKind === 'team-post' ? '组队广场' : editing ? '编辑内容' : '管理员录入' }}</span><h2>{{ editing ? '编辑' : composerKind === 'team-post' ? '发布组队帖' : composerKind === 'competition' ? '添加固定竞赛' : composerKind === 'activity' ? '发布竞赛 / 活动' : composerKind === 'project' ? '登记教师项目' : '发布课题招募' }}</h2></div><button type="button" class="close-button" aria-label="关闭" @click="showComposer = false">×</button></div>
      <label class="field-label">{{ composerKind === 'competition' ? '竞赛名称' : composerKind === 'activity' ? '活动标题' : composerKind === 'project' ? '项目名称' : composerKind === 'recruitment' ? '招募标题' : '组队帖标题' }}<input v-model="form.title" required maxlength="200" /></label>
      <label v-if="composerKind === 'competition'" class="field-label">竞赛类别<input v-model="form.category" placeholder="如：学科竞赛" /></label>
      <label v-if="composerKind === 'activity'" class="field-label">来源<input v-model="form.sourceName" placeholder="学院 / 学工 / Bluehub" /></label>
       <label v-if="composerKind === 'activity'" class="field-label">类型<select v-model="form.activityType" required><option value="" disabled>请选择发布类型</option><option value="activity">活动</option><option value="competition">竞赛</option></select></label>
      <section v-if="composerKind === 'activity' || composerKind === 'recruitment' || composerKind === 'project'" class="document-picker" :aria-label="composerKind === 'activity' ? '绑定活动详情文档' : '绑定项目详情文档'">
        <p class="form-hint">选择已有公开万能文档，或在你有权限的共享空间创建一篇；发布后可直接打开该文档。<template v-if="composerKind === 'recruitment'"> 此项可选。</template></p>
        <label class="field-label">搜索已有文档<input v-model="documentSearch" placeholder="输入文档标题关键词" @keyup.enter.prevent="findUniversalDocuments" /></label>
        <div class="action-row"><button class="secondary-button" type="button" @click="findUniversalDocuments">搜索文档</button><button class="secondary-button" type="button" @click="createUniversalDocument">创建公开万能文档</button></div>
        <ul v-if="documentMatches.length" class="document-matches"><li v-for="page in documentMatches" :key="page.id"><button type="button" @click="selectUniversalDocument(page)">{{ page.title }} <span>{{ page.id === form.pageId ? '（已绑定）' : '（选择）' }}</span></button></li></ul>
        <div v-if="form.pageId" class="selected-document" role="status"><span>已关联：{{ selectedDocumentTitle || '公开万能文档' }}</span><button type="button" @click="clearUniversalDocument">移除关联</button></div>
        <p v-if="documentSearchError" class="form-error" role="alert">{{ documentSearchError }}</p>
        <input v-model="form.pageId" type="hidden" :required="composerKind === 'activity'" />
      </section>
      <label v-if="composerKind === 'activity'" class="field-label">开始时间<input v-model="form.startsAt" type="datetime-local" /></label>
      <label v-if="composerKind === 'activity'" class="field-label">结束时间<input v-model="form.endsAt" type="datetime-local" /></label>
      <section v-if="!editing && composerKind === 'recruitment'" class="professor-picker" aria-label="选择负责导师">
        <label class="field-label">负责导师<input v-model="professorSearch" type="search" autocomplete="off" placeholder="搜索导师姓名、职称或单位" /></label>
        <p v-if="professorLoading" class="form-hint">正在加载导师…</p>
        <ul v-else-if="visibleProfessorOptions.length" class="professor-options"><li v-for="professor in visibleProfessorOptions" :key="professor.id"><button type="button" :aria-pressed="form.professorId === professor.id" @click="form.professorId = professor.id; professorSearch = professor.name"><strong>{{ professor.name }}</strong><span>{{ [professor.title, professor.organization].filter(Boolean).join(' · ') }}</span><em>{{ form.professorId === professor.id ? '已选择' : '选择' }}</em></button></li></ul>
        <p v-else-if="!professorLoading" class="form-hint">没有匹配的导师。</p>
        <p v-if="selectedProfessor" class="selected-professor" role="status">负责导师：{{ selectedProfessor.name }}<span v-if="selectedProfessor.title || selectedProfessor.organization"> · {{ [selectedProfessor.title, selectedProfessor.organization].filter(Boolean).join(' · ') }}</span></p>
        <p v-if="professorSearchError" class="form-error" role="alert">{{ professorSearchError }}</p>
      </section>
      <label v-if="composerKind === 'project'" class="field-label">开始日期<input v-model="form.startsOn" type="date" /></label>
      <label v-if="composerKind === 'project'" class="field-label">结束日期<input v-model="form.endsOn" type="date" /></label>
      <label v-if="editing && composerKind === 'project'" class="field-label">项目状态<select v-model="form.status"><option value="planned">筹备中</option><option value="active">进行中</option><option value="completed">已完成</option><option value="cancelled">已取消</option></select></label>
      <label v-if="composerKind === 'team-post'" class="field-label">年级<input v-model="form.initiatorGrade" placeholder="例如：大二" /></label>
      <label class="field-label">简介<textarea v-model="form.summary" rows="3" maxlength="4000" /></label>
      <label v-if="composerKind !== 'team-post'" class="field-label">详细说明<textarea v-model="form.details" rows="4" /></label>
      <label v-if="composerKind === 'team-post' || composerKind === 'recruitment'" class="field-label">{{ composerKind === 'team-post' ? '缺口角色（逗号分隔）' : '所需能力' }}<input v-model="form.neededRoles" placeholder="前端, 算法, 产品" /></label>
      <label v-if="composerKind === 'team-post' || composerKind === 'recruitment'" class="field-label">联系方式<input v-model="form.contact" :required="composerKind === 'team-post'" /></label>
      <label v-if="composerKind === 'recruitment'" class="field-label">开始日期<input v-model="form.startsOn" type="date" /></label>
      <label v-if="composerKind === 'recruitment'" class="field-label">截止日期<input v-model="form.deadlineAt" type="date" /></label>
      <p v-if="actionError" class="form-error" role="alert">{{ actionError }}</p>
      <div class="action-row"><button class="primary-button" type="submit" :disabled="saving">{{ saving ? '正在保存…' : editing ? '保存更改' : '提交' }}</button><button class="secondary-button" type="button" @click="showComposer = false">取消</button></div>
      <p v-if="composerKind === 'team-post'" class="form-hint">组队帖会以当前账号为作者；你可以在详情页自行撤回或关闭。</p><p v-else-if="!isAdmin" class="form-hint">服务端会验证当前账号是否有权管理这位导师或项目。</p>
    </form></div>
  </div>
</template>

<style scoped>
.research-page{width:min(100%,76rem);margin:0 auto;color:var(--iwiki-fg)}.research-page__header{display:flex;justify-content:space-between;align-items:end;margin:0 0 1rem}.research-page__header h1{margin:0;font-size:1.5rem;color:var(--iwiki-fg)}.research-page__header p{margin:.45rem 0 0;color:var(--iwiki-fg-secondary);line-height:1.55}.summary-strip{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:.75rem;margin:0 0 1rem}.summary-strip a,.content-card,.detail-card{background:var(--iwiki-bg,#fff);border:1px solid var(--iwiki-border,#e4e8ef);border-radius:14px;box-shadow:0 2px 8px #172b4d08}.summary-strip a{display:flex;align-items:center;gap:.75rem;padding:.85rem 1rem;color:inherit;text-decoration:none}.summary-strip strong{color:var(--iwiki-primary,#2563eb);font-size:1.25rem}.summary-strip span{font-size:.85rem;color:var(--iwiki-fg-secondary)}.toolbar{display:flex;gap:.65rem;margin:0 0 1.6rem}.search-box{display:flex;align-items:center;gap:.6rem;flex:1;min-width:0;padding:0 .9rem;border:1px solid var(--iwiki-border,#d8dee8);border-radius:10px;background:var(--iwiki-bg,#fff);color:var(--iwiki-fg-secondary)}.search-box input{width:100%;height:2.8rem;border:0;outline:0;background:transparent;color:var(--iwiki-fg);font:inherit}.primary-button,.secondary-button,.quiet-button{display:inline-flex;align-items:center;justify-content:center;min-height:42px;padding:.55rem .95rem;border-radius:9px;font:inherit;font-weight:600;cursor:pointer;text-decoration:none}.primary-button{border:1px solid var(--iwiki-primary,#2563eb);background:var(--iwiki-primary,#2563eb);color:#fff}.primary-button:disabled{opacity:.65;cursor:wait}.secondary-button{border:1px solid var(--iwiki-border,#d8dee8);background:var(--iwiki-bg,#fff);color:var(--iwiki-fg)}.quiet-button{border:1px solid transparent;background:transparent;color:var(--iwiki-fg-secondary)}.admin-create{position:relative}.admin-create summary{height:42px;display:flex;align-items:center;cursor:pointer;padding:0 .75rem;border:1px solid var(--iwiki-border,#d8dee8);border-radius:9px;white-space:nowrap}.admin-create__menu{position:absolute;z-index:3;right:0;top:calc(100% + .35rem);width:190px;padding:.35rem;border:1px solid var(--iwiki-border,#d8dee8);border-radius:10px;background:var(--iwiki-bg,#fff);box-shadow:0 8px 24px #172b4d20}.admin-create__menu button{display:block;width:100%;border:0;background:transparent;text-align:left;padding:.65rem .7rem;color:inherit;border-radius:7px;cursor:pointer}.admin-create__menu button:hover{background:var(--iwiki-surface,#f3f6fa)}.content-section{margin:0 0 2rem;scroll-margin-top:1rem}.section-heading{display:flex;align-items:end;justify-content:space-between;margin:0 0 .75rem}.section-heading h2{font-size:1.18rem;margin:.12rem 0 0}.section-kicker{font-size:.73rem;letter-spacing:.04em;text-transform:uppercase;color:var(--iwiki-primary,#2563eb);font-weight:700}.section-count{font-size:.82rem;color:var(--iwiki-fg-secondary)}.card-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.85rem}.content-card{display:flex;flex-direction:column;min-width:0;padding:1rem}.card-topline{display:flex;align-items:center;justify-content:space-between;gap:.5rem}.tag,.status-pill,.featured{display:inline-flex;align-items:center;padding:.22rem .55rem;border-radius:999px;background:#f0f3f8;color:#4b5565;font-size:.75rem;line-height:1.4}.tag--blue{background:#eaf2ff;color:#2359a8}.tag--green{background:#e9f7ef;color:#277445}.tag--amber{background:#fff3dd;color:#956000}.featured{background:#edf4ff;color:#285dab}.source-label,.muted{font-size:.8rem;color:var(--iwiki-fg-secondary)}.content-card h3{font-size:1.02rem;line-height:1.4;margin:.75rem 0 .35rem}.content-card h3 a{color:inherit;text-decoration:none}.content-card h3 a:hover,.card-link:hover{text-decoration:underline;color:var(--iwiki-primary,#2563eb)}.content-card p{margin:0;color:var(--iwiki-fg-secondary);font-size:.9rem;line-height:1.55;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}.card-meta{display:flex;flex-wrap:wrap;gap:.35rem .8rem;margin:.85rem 0 .65rem;color:var(--iwiki-fg-secondary);font-size:.78rem}.card-link{align-self:flex-start;margin-top:auto;padding-top:.3rem;color:var(--iwiki-primary,#2563eb);font-size:.86rem;font-weight:600;text-decoration:none}.section-empty{padding:1rem;border:1px dashed var(--iwiki-border,#d8dee8);border-radius:10px;color:var(--iwiki-fg-secondary);font-size:.9rem}.role-tags{display:flex;flex-wrap:wrap;gap:.35rem;margin:.8rem 0 0}.contact-row{display:flex;justify-content:space-between;gap:.7rem;padding-top:.6rem;border-top:1px solid var(--iwiki-border,#edf0f4);font-size:.83rem}.contact-row span{color:var(--iwiki-fg-secondary)}.back-button{display:flex;align-items:center;gap:.5rem;min-height:44px;padding:.25rem .3rem;margin:0 0 .75rem;border:0;background:transparent;color:var(--iwiki-primary,#2563eb);font:inherit;cursor:pointer}.detail-card{padding:clamp(1rem,3vw,2rem);max-width:54rem}.detail-card__eyebrow{color:var(--iwiki-primary,#2563eb);font-weight:700;font-size:.8rem}.detail-card h1{font-size:clamp(1.5rem,4vw,2.1rem);margin:.45rem 0 .7rem}.detail-card__lead{font-size:1.02rem;line-height:1.7;color:var(--iwiki-fg-secondary);white-space:pre-wrap}.meta-row{display:flex;flex-wrap:wrap;gap:.5rem 1.25rem;padding:.8rem 0;border-top:1px solid var(--iwiki-border,#edf0f4);border-bottom:1px solid var(--iwiki-border,#edf0f4);font-size:.85rem;color:var(--iwiki-fg-secondary)}.linked-record{margin-top:.8rem;color:var(--iwiki-primary,#2563eb)}.detail-section{margin-top:1.5rem}.detail-section h2{font-size:1rem;margin:0 0 .5rem}.detail-section p{margin:0;line-height:1.7;color:var(--iwiki-fg-secondary)}.prewrap{white-space:pre-wrap}.tag-list{display:flex;flex-wrap:wrap;gap:.4rem;margin-top:1rem}.action-row{display:flex;align-items:center;flex-wrap:wrap;gap:.5rem;margin-top:1.25rem}.as-link{margin-top:1.25rem}.detail-edit{display:block;margin-top:1rem}.modal-backdrop{position:fixed;z-index:30;inset:0;display:grid;place-items:center;overflow:auto;padding:1rem;background:#17203366}.composer{width:min(100%,34rem);max-height:min(90vh,850px);overflow:auto;padding:1.2rem;border-radius:15px;background:var(--iwiki-bg,#fff);box-shadow:0 18px 56px #10182840}.composer__head{display:flex;justify-content:space-between;align-items:start;margin-bottom:.9rem}.composer__head h2{margin:.2rem 0 0;font-size:1.2rem}.close-button{width:44px;height:44px;border:0;background:transparent;font-size:1.7rem;color:var(--iwiki-fg-secondary);cursor:pointer}.field-label{display:grid;gap:.35rem;margin:.75rem 0;color:var(--iwiki-fg);font-size:.85rem;font-weight:600}.field-label input,.field-label textarea,.field-label select{box-sizing:border-box;width:100%;min-height:42px;padding:.6rem .7rem;border:1px solid var(--iwiki-border,#d8dee8);border-radius:8px;background:var(--iwiki-bg,#fff);color:var(--iwiki-fg);font:inherit;font-weight:400}.field-label textarea{resize:vertical}.form-error{padding:.65rem .8rem;border-radius:8px;background:#fff0f0;color:#a52a2a;font-size:.85rem}.form-hint{font-size:.78rem;color:var(--iwiki-fg-secondary);line-height:1.5}.projects-page{padding-bottom:2rem}
.danger-button{color:#b42318}.hub-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem}.hub-card{display:flex;align-items:center;gap:1.1rem;min-height:10rem;padding:1.5rem;border:1px solid var(--iwiki-border,#e4e8ef);border-radius:16px;background:var(--iwiki-bg,#fff);color:inherit;text-decoration:none;box-shadow:0 2px 8px #172b4d08;transition:transform .18s ease,border-color .18s ease,box-shadow .18s ease}.hub-card:hover,.hub-card:focus-visible{transform:translateY(-2px);border-color:var(--iwiki-primary,#2563eb);box-shadow:0 8px 24px #172b4d12;outline:none}.hub-card__icon{display:grid;place-items:center;flex:none;width:3.5rem;height:3.5rem;border-radius:14px;background:var(--iwiki-surface,#f1f5fa);color:var(--iwiki-primary,#2563eb);font-size:1.8rem}.hub-card__content{display:grid;gap:.45rem;flex:1}.hub-card__content strong{font-size:1.15rem}.hub-card__content small{font-size:.9rem;line-height:1.5;color:var(--iwiki-fg-secondary)}.hub-card__arrow{font-size:1.2rem;color:var(--iwiki-primary,#2563eb)}.catalog-section{display:grid;gap:1.25rem}.catalog-table-wrap{max-width:100%;overflow-x:auto;border:1px solid var(--iwiki-border,#e4e8ef);border-radius:12px;background:var(--iwiki-bg,#fff)}.catalog-table{width:100%;min-width:780px;border-collapse:collapse;font-size:.88rem}.catalog-table caption{text-align:left;padding:1rem;font-weight:700;font-size:1rem;color:var(--iwiki-fg)}.catalog-table th,.catalog-table td{padding:.7rem .75rem;border:1px solid var(--iwiki-border,#edf0f4);text-align:left;vertical-align:top}.catalog-table thead th{position:sticky;top:0;background:var(--iwiki-surface,#f5f7fa);font-weight:700;white-space:nowrap}.catalog-table tbody th{min-width:13rem;font-weight:600}.catalog-table tbody tr:hover{background:var(--iwiki-surface,#f8fafc)}
.catalog-notice{margin:0;padding:.8rem 1rem;border-left:3px solid var(--iwiki-primary,#2563eb);background:var(--iwiki-surface,#f5f7fa);color:var(--iwiki-fg-secondary);line-height:1.6}.document-picker,.professor-picker{display:grid;gap:.65rem;padding:.9rem;border:1px solid var(--iwiki-border,#e4e8ef);border-radius:12px;background:var(--iwiki-surface,#f8fafc)}.document-matches,.professor-options{margin:0;padding:0;list-style:none;display:grid;gap:.35rem;max-height:13rem;overflow:auto}.document-matches button,.professor-options button{width:100%;padding:.55rem .7rem;border:1px solid var(--iwiki-border,#e4e8ef);border-radius:8px;background:var(--iwiki-bg,#fff);text-align:left;color:inherit;cursor:pointer}.document-matches button:hover,.professor-options button:hover,.professor-options button[aria-pressed="true"]{border-color:var(--iwiki-primary,#2563eb)}.document-matches button span{color:var(--iwiki-fg-secondary);font-size:.85em}.professor-options button{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:.45rem}.professor-options button span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--iwiki-fg-secondary);font-size:.8rem}.professor-options button em{color:var(--iwiki-primary,#2563eb);font-size:.75rem;font-style:normal}.selected-document,.selected-professor{display:flex;align-items:center;justify-content:space-between;gap:.6rem;margin:0;padding:.55rem .65rem;border-radius:8px;background:var(--iwiki-bg,#fff);color:var(--iwiki-fg-secondary);font-size:.82rem}.selected-document button{border:0;background:transparent;color:var(--iwiki-primary,#2563eb);cursor:pointer}.selected-professor{display:block;color:var(--iwiki-fg)}
 .catalog-tabs{display:flex;gap:.5rem;overflow:auto;padding:.2rem 0}.catalog-tabs button{flex:none;min-height:42px;padding:.5rem .9rem;border:1px solid var(--iwiki-border,#d8dee8);border-radius:999px;background:var(--iwiki-bg,#fff);color:var(--iwiki-fg-secondary);font:inherit;cursor:pointer}.catalog-tabs button[aria-current="page"]{border-color:var(--iwiki-primary,#2563eb);background:var(--iwiki-primary,#2563eb);color:#fff}.timeline-notice{font-weight:600}.timeline-month h2{margin:.35rem 0 .75rem;font-size:1.1rem}.timeline-list{display:grid;gap:.6rem}.timeline-card{display:grid;grid-template-columns:minmax(9rem,13rem) minmax(0,1fr) auto;align-items:start;gap:1rem;padding:1rem;border:1px solid var(--iwiki-border,#e4e8ef);border-radius:12px;background:var(--iwiki-bg,#fff)}.timeline-card__date{font-weight:700;color:var(--iwiki-primary,#2563eb);font-variant-numeric:tabular-nums}.timeline-card__main h3{margin:0 0 .45rem;font-size:1rem}.timeline-card__main p{margin:.45rem 0 0;color:var(--iwiki-fg-secondary);font-size:.84rem;line-height:1.5}.timeline-card__meta{display:flex;flex-wrap:wrap;align-items:center;gap:.4rem .65rem;color:var(--iwiki-fg-secondary);font-size:.8rem}
@media(max-width:900px){.summary-strip{grid-template-columns:repeat(2,minmax(0,1fr))}.card-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:600px){.research-page__header{align-items:start}.summary-strip{gap:.5rem}.summary-strip a{padding:.7rem;gap:.5rem}.summary-strip span{font-size:.75rem}.toolbar{flex-wrap:wrap}.search-box{flex-basis:100%;order:1}.toolbar>.primary-button{flex:1}.admin-create{width:100%}.admin-create summary{justify-content:center;width:100%;box-sizing:border-box;padding:0 .6rem}.admin-create__menu{position:static;width:100%;box-sizing:border-box;margin-top:.35rem}.card-grid{grid-template-columns:1fr}.hub-grid{grid-template-columns:1fr;gap:.7rem}.hub-card{min-height:7rem;padding:1rem}.hub-card__icon{width:3rem;height:3rem}.timeline-card{grid-template-columns:1fr;gap:.45rem;padding:.85rem}.timeline-card .card-link{margin-top:.1rem}.catalog-table{min-width:720px}.content-card{padding:.9rem}.contact-row{align-items:start;flex-direction:column;gap:.25rem}.detail-card{padding:1rem}.meta-row{gap:.5rem .8rem}.modal-backdrop{place-items:start center;padding:.5rem}.composer{max-height:calc(100dvh - 1rem);padding:1rem;border-radius:12px}.action-row>*{flex:1}.professor-options button{grid-template-columns:1fr auto}.professor-options button span{grid-column:1/-1;grid-row:2;white-space:normal}}
.catalog-section:has(.timeline-month)::before{content:'学年竞赛时间轴 · 9月1日 学年竞赛规划起点';display:block;margin:.8rem 0;padding:.85rem 1rem;border:1px solid var(--iwiki-border,#d8dee8);border-radius:10px;background:var(--iwiki-surface,#f8fafc);font-weight:700}
.timeline-month{position:relative;margin:.5rem 0 .75rem .55rem;padding-left:1.1rem;border-left:2px solid var(--iwiki-primary,#2563eb)}
.timeline-month h2{position:relative;padding:.25rem 0 .25rem .2rem}
.timeline-month h2::before{content:'';position:absolute;left:-1.57rem;top:.48rem;width:.72rem;height:.72rem;border:3px solid var(--iwiki-bg,#fff);border-radius:50%;background:var(--iwiki-primary,#2563eb);box-shadow:0 0 0 1px var(--iwiki-primary,#2563eb)}
.timeline-list{position:relative;padding:0 0 .35rem .75rem}
.timeline-card{position:relative;box-shadow:0 1px 5px #172b4d08}
.timeline-card::before{content:'';position:absolute;left:-1.18rem;top:1.1rem;width:.58rem;height:.58rem;border:2px solid var(--iwiki-bg,#fff);border-radius:50%;background:var(--iwiki-primary,#2563eb);box-shadow:0 0 0 1px var(--iwiki-primary,#2563eb)}
.timeline-month:last-of-type .timeline-list::after{content:'↓';display:block;margin:.6rem 0 0 -1.1rem;color:var(--iwiki-primary,#2563eb);font-size:1.3rem;font-weight:800}
.activity-feed{display:grid;gap:.25rem}.activity-section+.activity-section{margin-top:.4rem}.activity-card{min-height:330px;border-color:#e4eaf3;border-radius:9px;box-shadow:0 5px 18px rgba(50,82,126,.06)}.activity-card__subtitle{margin:.1rem 0 .7rem;color:#6686b9;font-size:.78rem;font-weight:650;line-height:1.55}.activity-card__organizer{display:grid;gap:3px;margin-top:12px;padding-top:11px;border-top:1px solid #edf1f6;font-size:10px;line-height:1.6}.activity-card__organizer strong{color:#59708f}.activity-card__organizer span{color:#718198}.activity-card__facts{display:flex;flex-wrap:wrap;gap:5px;margin-top:12px}.activity-card__facts span{padding:4px 7px;border:1px solid #e3eaf4;border-radius:5px;background:#f8faff;color:#59708f;font-size:9px}.activity-card__tags{margin-top:8px}.activity-card__actions{display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin-top:auto;padding-top:8px}.activity-card__actions .card-link{margin-top:0;padding-top:0}.activity-card__actions>a{color:var(--iwiki-primary,#2563eb);font-size:.86rem;font-weight:600;text-decoration:none}.activity-card__actions>a:hover{text-decoration:underline}.activity-card>.card-meta{margin-top:13px}
.project-recruitment-card{min-height:300px;border-color:#e4eaf3;border-radius:9px;box-shadow:0 5px 18px rgba(50,82,126,.06)}.project-tags,.project-roles{display:flex;flex-wrap:wrap;gap:5px;margin-top:12px}.project-tags span{padding:3px 7px;border-radius:4px;background:#eef4ff;color:#6686b9;font-size:9px}.project-roles{align-items:center}.project-roles strong{margin-right:3px;color:#59708f;font-size:10px}.project-roles span{color:#718198;font-size:10px}.project-recruitment-card .card-meta{display:grid;gap:4px}
.team-card .role-tags .tag { border: 1px solid #f2b8b5; background: #fff1f0; color: #bd2c2c; font-weight: 650; }
.team-card .contact-row { cursor: pointer; }
.team-card .contact-row::after { content: attr(data-copy-label); flex: 0 0 auto; padding: .1rem .38rem; border: 1px solid #c9d7ec; border-radius: 4px; background: #f7faff; color: #3567b7; font-size: .72rem; }
.team-card .contact-row:not([data-copy-label])::after { content: '复制'; }
.team-card .contact-row:hover::after { border-color: #749bd2; background: #edf4ff; }
</style>
