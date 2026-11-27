<script setup lang="ts">
import { archiveLabel } from './archive-display';
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { HeritageApiError, heritageApi, formatDate, formatBytes, nameColor, tagColor } from './api';
import { useHeritageSession } from './store';
import { ROLE_LABEL, VISIBILITY_LABEL } from './types';
import { departmentPath, departmentLeaderLabel } from './department-path';
import { academicYearForDate, academicYearLabel, academicYearOptions } from './academic-year';
import { validEvaluationPeriod } from './evaluation-report';
import type { Activity, EvaluationView, OrganizationDetail, OrganizationMember, PersonalProfile, Rating, RecordHistoryEntry, Visibility, WorkRecord } from './types';

const session = useHeritageSession();
const route = useRoute();
const router = useRouter();

const userId = computed(() => String(route.params.userId || ''));
/** 时间轴必须绑定组织（organizationId 必填）：优先 query.org，其次当前组织。 */
const orgId = computed(() => {
  const query = typeof route.query.org === 'string' ? route.query.org : '';
  const ownActive = session.state.memberships.filter(item => !item.endedAt);
  const current = session.state.currentOrganizationId;
  return query
    || (userId.value !== session.state.user.id || ownActive.some(item => item.organizationId === current) ? current : '')
    || ownActive[0]?.organizationId
    || session.state.memberships[0]?.organizationId
    || session.state.organizations[0]?.id
    || '';
});

const academicYear = computed(() => /^\d{4}$/.test(String(route.query.academicYear ?? '')) ? Number(route.query.academicYear) : undefined);
const yearDraft = ref(typeof route.query.academicYear === 'string' ? route.query.academicYear : '');
function setYear() {
  if (yearDraft.value && !/^\d{4}$/.test(yearDraft.value)) return;
  void router.replace({ query: { ...route.query, academicYear: yearDraft.value || undefined } });
}
const isSelf = computed(() => session.state.user.id === userId.value);
const timeline = ref<WorkRecord[]>([]);
const orgDetail = ref<OrganizationDetail>();
const ownProfile = ref<PersonalProfile>();
const activities = ref<Activity[]>([]);
const evaluations = ref<EvaluationView[]>([]);
const loading = ref(false);
const error = ref('');
const errorStatus = ref(0);
const notice = ref('');
const visibilityFilter = ref<'all' | Visibility>('all');
const expanded = ref<string[]>([]);
const targetMembership = ref<OrganizationMember>();
const deepLinkError = ref('');
const requestedMembershipId = computed(() => typeof route.query.membership === 'string' ? route.query.membership : '');
let loadRevision = 0;
let appliedEvaluationLink = '';
let displayedPageKey = '';
function evaluationLinkKey() {
  return JSON.stringify([userId.value, orgId.value, requestedMembershipId.value, academicYear.value, route.query.evaluate === '1', typeof route.query.periodStart === 'string' ? route.query.periodStart : '', typeof route.query.periodEnd === 'string' ? route.query.periodEnd : '']);
}

const selectedMembershipId = ref('');
const memberInfo = computed<OrganizationMember | undefined>(() =>
  evaluatedMemberships.value.find(item => item.id === selectedMembershipId.value)
  || evaluatedMemberships.value.find(item => item.id === evaluation.membershipId)
  || targetMembership.value
  || orgDetail.value?.members.find(item => item.userId === userId.value));
const displayName = computed(() =>
  memberInfo.value?.name || timeline.value[0]?.authorName || (isSelf.value ? ownProfile.value?.realName || session.state.realName || session.state.user.name : '这位成员'));
const membershipsInOrg = computed(() =>
  session.state.memberships.filter(item => item.organizationId === orgId.value && !item.endedAt));
const canCreate = computed(() => isSelf.value && membershipsInOrg.value.some(item => !selectedMembershipId.value || item.id === selectedMembershipId.value));
const memberRoleLabel = computed(() => {
  const roles = memberInfo.value
    ? [appointmentRole(memberInfo.value)]
    : isSelf.value ? membershipsInOrg.value.map(item => ROLE_LABEL[item.role]) : [];
  return [...new Set(roles)].join(' · ');
});
const departmentLabel = computed(() => {
  const ids = new Set(
    (memberInfo.value ? [memberInfo.value] : []).concat().map(item => item.departmentId)
      .concat(isSelf.value && !memberInfo.value ? membershipsInOrg.value.map(item => item.departmentId) : [])
      .filter((item): item is string => Boolean(item)),
  );
  return [...ids].map(id => departmentPath(orgDetail.value?.departments ?? session.state.departments, id)).filter(Boolean).join(' · ');
});

const knownYears = computed(() => {
  const dates = [...(ownProfile.value?.memberships ?? session.state.memberships).flatMap(item => [item.startedAt, item.endedAt || '']), ...timeline.value.map(item => item.sourceDate || item.createdAt)];
  return academicYearOptions([academicYear.value,...dates.map(academicYearForDate),...timeline.value.map(item=>item.sourceAcademicYear)]);
});

const scopedTimeline = computed(() => timeline.value
  .filter(item => academicYear.value === undefined || (item.sourceAcademicYear ?? academicYearForDate(item.sourceDate || item.createdAt)) === academicYear.value)
  .filter(item => !selectedMembershipId.value || item.membershipId === selectedMembershipId.value));
const filteredTimeline = computed(() => scopedTimeline.value.filter(item => visibilityFilter.value === 'all' || item.visibility === visibilityFilter.value));
const participatingActivities = computed(() => activities.value.filter(item => scopedTimeline.value.some(record => record.activityId === item.id)));
const visibilityCounts = computed(() => ({
  all: scopedTimeline.value.length,
  public: scopedTimeline.value.filter(item => item.visibility === 'public').length,
  organization: scopedTimeline.value.filter(item => item.visibility === 'organization').length,
  private: scopedTimeline.value.filter(item => item.visibility === 'private').length,
}));
const stats = computed(() => ({
  records: scopedTimeline.value.length,
  shared: scopedTimeline.value.filter(item => item.visibility !== 'private').length,
  reflections: scopedTimeline.value.filter(item => item.reflection).length,
  files: scopedTimeline.value.reduce((sum, item) => sum + item.files.length, 0),
}));

async function load() {
  const version = ++loadRevision;
  const id = orgId.value;
  const person = userId.value;
  const membershipId = requestedMembershipId.value;
  const wantsEvaluation = route.query.evaluate === '1';
  const start = typeof route.query.periodStart === 'string' ? route.query.periodStart : '';
  const end = typeof route.query.periodEnd === 'string' ? route.query.periodEnd : '';
  const linkKey = JSON.stringify([person, id, membershipId, academicYear.value, wantsEvaluation, start, end]);
  const isCurrent = () => version === loadRevision && linkKey === evaluationLinkKey();
  if (!id || !person) return;
  loading.value = true;
  error.value = '';
  errorStatus.value = 0;
  deepLinkError.value = '';
  targetMembership.value = undefined;
  timeline.value = [];
  orgDetail.value = undefined;
  ownProfile.value = undefined;
  activities.value = [];
  evaluations.value = [];
  expanded.value = [];
  // 换人、换组织或换目标任职时，不沿用之前的教师表单。
  if (linkKey !== displayedPageKey) {
    displayedPageKey = linkKey;
    appliedEvaluationLink = '';
    evaluation.open = false;
    evaluation.membershipId = '';
    evaluation.error = '';
  }
  try {
    if (!session.state.loaded) await session.loadSession();
    if (!isCurrent()) return;
    // 历史足迹分页取全：单次请求只返回最新一页，年份/任职筛选会因此漏掉更早的记录。
    // 每批之间核对版本：切换人物后立刻停止翻页，迟到的旧响应也不会继续请求或写回视图。
    const loadTimeline = async () => {
      const records: WorkRecord[] = [];
      const limit = 100;
      for (let offset = 0; ; offset += limit) {
        if (!isCurrent()) return records;
        const batch = await heritageApi.memberTimeline(person, { organizationId: id, limit, offset });
        if (!isCurrent()) return records;
        records.push(...batch);
        if (batch.length < limit) return records;
      }
    };
    const [records, detail, activityList, evaluationList, exact, mine] = await Promise.all([
      loadTimeline(),
      heritageApi.getOrganization(id, academicYear.value).catch(() => undefined),
      heritageApi.listActivities(id).catch(() => []),
      session.state.isTeacher
        ? (membershipId ? heritageApi.listMembershipEvaluations(membershipId, id) : heritageApi.listEvaluations({ organizationId: id }))
          .then(list => ({ list, error: '' }))
          .catch(cause => ({ list: [] as EvaluationView[], error: membershipId ? (cause instanceof Error ? cause.message : '目标任职评价载入失败，请重试。') : '' }))
        : Promise.resolve({ list: [] as EvaluationView[], error: '' }),
      session.state.isTeacher && membershipId
        ? heritageApi.getEvaluationMembership(membershipId).then(member => ({ member, error: '' })).catch(cause => ({ member: undefined, error: cause instanceof Error ? cause.message : '目标任职载入失败，请重试。' }))
        : Promise.resolve({ member: undefined, error: '' }),
      isSelf.value ? heritageApi.profile().catch(() => undefined) : Promise.resolve(undefined),
    ]);
    if (!isCurrent()) return;
    timeline.value = records;
    ownProfile.value = mine;
    yearDraft.value = academicYear.value === undefined ? '' : String(academicYear.value);
    recordHistories.value = {};
    historyOpen.value = [];
    historyBusy.value = '';
    historyErrors.value = {};
    orgDetail.value = detail;
    activities.value = activityList;
    evaluations.value = evaluationList.list.filter(item => item.userId === person);
    if (session.state.isTeacher && membershipId) {
      const member = exact.member;
      if (exact.error || evaluationList.error) deepLinkError.value = exact.error || evaluationList.error;
      else if (!member || member.id !== membershipId || member.userId !== person || member.organizationId !== id || route.query.org !== id) {
        deepLinkError.value = '目标任职与当前成员或组织不匹配，未自动选择其他任职。';
      } else targetMembership.value = member;
      if (deepLinkError.value) { appliedEvaluationLink = ''; evaluation.membershipId = ''; evaluation.open = false; }
    }
    // 任职筛选不再提供“全部任职”：默认锁定从个人主页/图谱进入的那份任职，
    // 其次落到当前组织内未结束的任职，避免多段经历混在同一条时间轴里。
    const availableMemberships = evaluatedMemberships.value;
    const requestedMembership = membershipId && availableMemberships.some(item => item.id === membershipId) ? membershipId : '';
    if (requestedMembership) selectedMembershipId.value = requestedMembership;
    else if (!availableMemberships.some(item => item.id === selectedMembershipId.value)) {
      const activeFallback = isSelf.value ? membershipsInOrg.value.find(item => !item.endedAt)?.id : undefined;
      selectedMembershipId.value = activeFallback || availableMemberships[0]?.id || '';
    }
    if (wantsEvaluation && session.state.isTeacher && linkKey !== appliedEvaluationLink) {
      if (!membershipId) deepLinkError.value = '评价链接缺少目标任职，未自动选择其他任职。';
      else if (!validEvaluationPeriod(start, end)) deepLinkError.value = '评价链接中的考核期间无效，请返回汇总重新检查。';
      if (targetMembership.value && !deepLinkError.value) {
        evaluation.membershipId = targetMembership.value.id;
        evaluation.periodStart = start;
        evaluation.periodEnd = end;
        const existing = evaluations.value.find(item => item.membershipId === membershipId && item.periodStart === start && item.periodEnd === end);
        evaluation.rating = existing?.rating ?? '称职';
        evaluation.comment = existing?.comment ?? '';
        evaluation.error = '';
        evaluation.open = true;
        appliedEvaluationLink = linkKey;
      }
    }
  } catch (cause) {
    if (!isCurrent()) return;
    errorStatus.value = cause instanceof HeritageApiError ? cause.status : 0;
    error.value = cause instanceof Error ? cause.message : '时间轴载入失败。';
  } finally {
    if (isCurrent()) loading.value = false;
  }
}


function switchOrg(id: string) {
  if (id === orgId.value) return;
  void router.replace({ name: 'bluehub-person', params: { userId: userId.value }, query: { org: id, academicYear: academicYear.value === undefined ? undefined : String(academicYear.value) } });
}

/** 返回上级：从哪里进来就退回哪里；直达链接（无历史）时回组织图谱。 */
function goBack() {
  if (router.options.history.state.back) {
    router.back();
    return;
  }
  void router.push(orgId.value ? { name: 'bluehub-atlas', params: { orgId: orgId.value } } : { name: 'bluehub-atlas' });
}

// ---- 记录编辑器：任职 + 活动强关联（PRD：工作记录必须属于某个活动） ----
const editor = reactive({
  open: false,
  recordId: '',
  membershipId: '',
  activityId: '',
  title: '',
  content: '',
  reflectionTitle: '',
  reflection: '',
  visibility: 'public' as Visibility,
  tags: [] as string[],
  tagDraft: '',
  files: [] as File[],
  fileNotice: '',
  busy: false,
  error: '',
});
const editorDialog = ref<HTMLDialogElement>();
watch(() => editor.open, open => {
  const dialog = editorDialog.value;
  if (!dialog) return;
  if (open && editor.open && !dialog.open) {
    dialog.showModal();
    const form = dialog.querySelector('form');
    if (form) form.scrollTop = 0;
  } else if (!editor.open && dialog.open) dialog.close();
}, { flush: 'post' });
watch([orgId, userId, academicYear, () => session.state.memberships, () => session.state.isTeacher], () => { editor.open = false; });
onBeforeUnmount(() => { loadRevision += 1; editorDialog.value?.close(); });
const recordHistories = ref<Record<string, RecordHistoryEntry[]>>({});
const historyErrors = ref<Record<string, string>>({});
const historyOpen = ref<string[]>([]);
const historyBusy = ref('');
const ownsRecord = (record: WorkRecord) => record.userId === session.state.user.id;
function appointmentRole(item: OrganizationMember) {
  return item.positionTitle || (item.role === 'department_leader' ? departmentLeaderLabel(orgDetail.value?.departments ?? session.state.departments, item.departmentId) : ROLE_LABEL[item.role]);
}
async function toggleHistory(record: WorkRecord) {
  if (historyOpen.value.includes(record.id)) { historyOpen.value = historyOpen.value.filter(id => id !== record.id); return; }
  historyOpen.value.push(record.id);
  if (recordHistories.value[record.id]) return;
  const revision = loadRevision;
  historyBusy.value = record.id;
  try {
    const items = await heritageApi.recordHistory(record.id);
    if (revision === loadRevision) recordHistories.value = { ...recordHistories.value, [record.id]: items };
  } catch (cause) {
    if (revision === loadRevision) historyErrors.value = { ...historyErrors.value, [record.id]: cause instanceof Error ? cause.message : '修改历史载入失败。' };
  } finally { if (revision === loadRevision) historyBusy.value = ''; }
}
const editingRecord = computed(() => timeline.value.find(item => item.id === editor.recordId));
/** 编辑时任职与活动不可换绑（服务端约束），下拉禁用。 */
const editorActivities = computed(() => {
  const membership = session.state.memberships.find(item => item.id === editor.membershipId);
  if (!membership) return editor.recordId ? activities.value.filter(item => item.id === editor.activityId) : [];
  return activities.value.filter(item => item.departmentId === null || item.departmentId === membership.departmentId);
});

function openCreate() {
  if (!canCreate.value) return;
  editor.open = true;
  editor.recordId = '';
  editor.membershipId = membershipsInOrg.value.find(item => item.id === selectedMembershipId.value)?.id ?? membershipsInOrg.value[0]?.id ?? '';
  editor.activityId = '';
  editor.title = '';
  editor.content = '';
  editor.reflectionTitle = '';
  editor.reflection = '';
  editor.visibility = 'public';
  editor.tags = [];
  editor.tagDraft = '';
  editor.files = [];
  editor.fileNotice = '';
  editor.error = '';
}
function openEdit(record: WorkRecord) {
  if (!record.canManage || (!ownsRecord(record) && record.visibility === 'private')) return;
  editor.open = true;
  editor.recordId = record.id;
  editor.membershipId = record.membershipId;
  editor.activityId = record.activityId;
  editor.title = record.title;
  editor.content = record.content;
  editor.reflectionTitle = record.reflectionTitle || (record.reflection ? record.title : '');
  editor.reflection = record.reflection;
  editor.visibility = record.visibility;
  editor.tags = [...record.tags];
  editor.tagDraft = '';
  editor.files = [];
  editor.fileNotice = '';
  editor.error = '';
}
function closeEditor() {
  if (editor.busy) return;
  editor.open = false;
}
function addTag() {
  const tag = editor.tagDraft.trim().slice(0, 30);
  if (tag && !editor.tags.includes(tag) && editor.tags.length < 8) editor.tags.push(tag);
  editor.tagDraft = '';
}
function onTagKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' || event.key === ',') {
    event.preventDefault();
    addTag();
  }
}
function removeTag(tag: string) {
  editor.tags = editor.tags.filter(item => item !== tag);
}
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
const MAX_RECORD_ATTACHMENTS = 50;
const MAX_RECORD_TOTAL_BYTES = 200 * 1024 * 1024;
const fileIdentity = (file: Pick<File, 'name' | 'size' | 'lastModified'>) =>
  `${file.name}\0${file.size}\0${file.lastModified}`;

function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement;
  const picked = Array.from(input.files ?? []);
  // 清空原生文件框的值，支持分次选择累加以及移除后再次选择同名文件。
  input.value = '';
  if (!picked.length) return;

  const existing = editingRecord.value?.files ?? [];
  let usedBytes = existing.reduce((sum, file) => sum + file.sizeBytes, 0)
    + editor.files.reduce((sum, file) => sum + file.size, 0);
  const seen = new Set(editor.files.map(fileIdentity));
  const added: File[] = [];
  let emptyCount = 0;
  let oversizedCount = 0;
  let duplicateCount = 0;
  let quotaExceeded = false;

  for (const file of picked) {
    if (file.size <= 0) {
      emptyCount += 1;
      continue;
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      oversizedCount += 1;
      continue;
    }
    const key = fileIdentity(file);
    if (seen.has(key)) {
      duplicateCount += 1;
      continue;
    }
    if (existing.length + editor.files.length + added.length >= MAX_RECORD_ATTACHMENTS
      || usedBytes + file.size > MAX_RECORD_TOTAL_BYTES) {
      quotaExceeded = true;
      continue;
    }
    seen.add(key);
    added.push(file);
    usedBytes += file.size;
  }

  if (added.length) {
    editor.files = [...editor.files, ...added];
  }
  const notes: string[] = [];
  if (emptyCount) notes.push(`已忽略 ${emptyCount} 个空文件（内容不能为空）`);
  if (oversizedCount) notes.push(`已忽略 ${oversizedCount} 个超过 20 MB 的文件`);
  if (duplicateCount) notes.push(`已跳过 ${duplicateCount} 个重复文件`);
  if (quotaExceeded) notes.push('已达单条记录附件上限（最多 50 个或总计 200 MB）');
  editor.fileNotice = notes.join('；');
}
function removePendingFile(index: number) {
  editor.files = editor.files.filter((_, current) => current !== index);
  editor.fileNotice = '';
}

async function submitEditor() {
  if (editor.busy) return;
  editor.error = '';
  if (!editor.membershipId || !editor.activityId) {
    editor.error = '请选择任职与所属活动：工作记录必须归属于一个活动。';
    return;
  }
  if (!editor.title.trim() || !editor.content.trim()) {
    editor.error = '请填写记录标题与工作内容。';
    return;
  }
  editor.busy = true;
  try {
    if (editor.recordId) {
      const record = editingRecord.value;
      await heritageApi.updateRecord(editor.recordId, {
        title: editor.title.trim(),
        content: editor.content,
        reflectionTitle: editor.reflectionTitle.trim(),
        reflection: editor.reflection.trim(),
        visibility: record && !ownsRecord(record) ? record.visibility : editor.visibility,
        tags: editor.tags,
        expectedVersion: record?.version ?? 0,
      });
      // 编辑态允许补传附件：与新建一致，失败的附件如实报告数量。
      let failed = 0;
      for (const file of record && ownsRecord(record) ? editor.files : []) {
        try {
          await heritageApi.uploadFile(editor.recordId, file);
        } catch {
          failed += 1;
        }
      }
      notice.value = failed
        ? `记录已更新；${failed} 个附件上传失败，可稍后重试。`
        : '记录已更新' + (editor.files.length ? `，${editor.files.length} 个附件已上传。` : '。');
    } else {
      const created = await heritageApi.createRecord({
        membershipId: editor.membershipId,
        activityId: editor.activityId,
        title: editor.title.trim(),
        content: editor.content,
        reflectionTitle: editor.reflectionTitle.trim(),
        reflection: editor.reflection.trim(),
        visibility: editor.visibility,
        tags: editor.tags,
      });
      let failed = 0;
      for (const file of editor.files) {
        try {
          await heritageApi.uploadFile(created.id, file);
        } catch {
          failed += 1;
        }
      }
      notice.value = failed
        ? `记录已保存；${failed} 个附件上传失败，可稍后在编辑中重试。`
        : '记录已保存' + (editor.files.length ? `，${editor.files.length} 个附件已上传。` : '。');
    }
    editor.open = false;
    await load();
  } catch (cause) {
    if (cause instanceof HeritageApiError && cause.status === 409) {
      editor.error = '这条记录刚被修改过，已为你刷新最新内容，请确认后重试。';
      await load();
    } else {
      editor.error = cause instanceof Error ? cause.message : '保存失败，请重试。';
    }
  } finally {
    editor.busy = false;
  }
}

async function withdraw(record: WorkRecord) {
  if (!ownsRecord(record)) return;
  notice.value = '';
  error.value = '';
  try {
    await heritageApi.updateRecord(record.id, {
      title: record.title,
      content: record.content,
      reflectionTitle: record.reflectionTitle,
      reflection: record.reflection,
      visibility: 'private',
      tags: record.tags,
      expectedVersion: record.version,
    });
    notice.value = `「${record.title}」已从书房与组织内撤回，仅自己可见。`;
    await load();
  } catch (cause) {
    if (cause instanceof HeritageApiError && cause.status === 409) {
      error.value = '记录刚被修改，已刷新，请重新操作。';
      await load();
    } else {
      error.value = cause instanceof Error ? cause.message : '撤回失败，请重试。';
    }
  }
}

async function removeRecord(record: WorkRecord) {
  if (!(record.canDelete ?? ownsRecord(record))) return;
  if (!window.confirm(`确定删除「${record.title}」吗？删除后书房、活动贡献与个人时间轴都会立即隐藏。`)) return;
  notice.value = '';
  error.value = '';
  try {
    await heritageApi.deleteRecord(record.id, record.version);
    notice.value = '记录已删除。';
    await load();
  } catch (cause) {
    if (cause instanceof HeritageApiError && cause.status === 409) {
      error.value = '记录刚被修改，已刷新，请重新操作。';
      await load();
    } else {
      error.value = cause instanceof Error ? cause.message : '删除失败，请重试。';
    }
  }
}

// ---- 教师评价：优秀 / 称职 / 不称职，绑定任职与考核期间 ----
const evaluation = reactive({
  open: false,
  membershipId: '',
  periodStart: '',
  periodEnd: '',
  rating: '称职' as Rating,
  comment: '',
  busy: false,
  error: '',
});
const RATINGS: Rating[] = ['优秀', '称职', '不称职'];
/** 被评人的任职候选（本组织内）：来自组织成员图。 */
const evaluatedMemberships = computed(() => {
  const memberships = orgDetail.value?.members.filter(item => item.userId === userId.value) ?? [];
  if (isSelf.value) {
    for (const item of ownProfile.value?.memberships ?? session.state.memberships) {
      if (item.organizationId !== orgId.value || memberships.some(member => member.id === item.id)) continue;
      if (academicYear.value !== undefined && (item.startedAt >= `${academicYear.value + 1}-09-01` || (item.endedAt && item.endedAt <= `${academicYear.value}-09-01`))) continue;
      memberships.push({...item, name: ownProfile.value?.realName || session.state.realName || item.displayName, canViewTimeline:true});
    }
  }
  if (targetMembership.value && !memberships.some(item => item.id === targetMembership.value?.id)) return [...memberships, targetMembership.value];
  return memberships;
});
const quickMembership = computed(() => evaluatedMemberships.value.find(item => item.id === selectedMembershipId.value) || (evaluatedMemberships.value.length === 1 ? evaluatedMemberships.value[0] : undefined));
const quickExisting = computed(() => evaluations.value.filter(item => item.membershipId === quickMembership.value?.id).sort((a, b) => b.periodEnd.localeCompare(a.periodEnd) || b.updatedAt.localeCompare(a.updatedAt))[0]);
async function quickRate(event: Event) {
  const member = quickMembership.value;
  if (!member || evaluation.busy) return;
  const rating = (event.target as HTMLSelectElement).value as Rating;
  if (!RATINGS.includes(rating)) return;
  const existing = quickExisting.value;
  evaluation.busy = true; evaluation.error = '';
  const revision = loadRevision;
  try {
    await heritageApi.createEvaluation({ membershipId: member.id, rating, comment: existing?.comment ?? '',
      periodStart: existing?.periodStart || member.startedAt.slice(0, 10),
      periodEnd: existing?.periodEnd || member.endedAt?.slice(0, 10) || new Date().toISOString().slice(0, 10), expectedVersion: existing?.version });
    if (revision === loadRevision) { notice.value = '评级已保存。'; await load(); }
  } catch (cause) {
    if (revision === loadRevision) evaluation.error = cause instanceof Error ? cause.message : '评级保存失败，请重试。';
  } finally { evaluation.busy = false; }
}
const existingEvaluation = computed(() => evaluations.value.find(item =>
  item.membershipId === evaluation.membershipId
  && item.periodStart === evaluation.periodStart
  && item.periodEnd === evaluation.periodEnd));

function openEvaluation() {
  if (!session.state.isTeacher) return;
  evaluation.open = !evaluation.open;
  evaluation.error = '';
  if (!requestedMembershipId.value && !deepLinkError.value) {
    evaluation.membershipId = selectedMembershipId.value || evaluation.membershipId || evaluatedMemberships.value[0]?.id || '';
    const member = evaluatedMemberships.value.find(item => item.id === evaluation.membershipId);
    const existing = evaluations.value.filter(item => item.membershipId === member?.id).sort((a,b) => b.periodEnd.localeCompare(a.periodEnd))[0];
    evaluation.periodStart = existing?.periodStart || member?.startedAt.slice(0,10) || '';
    evaluation.periodEnd = existing?.periodEnd || member?.endedAt?.slice(0,10) || new Date().toISOString().slice(0,10);
    evaluation.rating = existing?.rating ?? '称职';
    evaluation.comment = existing?.comment ?? '';
  }
}
async function submitEvaluation() {
  if (evaluation.busy || !session.state.isTeacher) return;
  evaluation.error = '';
  if (!evaluation.membershipId || !evaluation.periodStart || !evaluation.periodEnd) {
    evaluation.error = '请选择任职并填写完整的考核期间。';
    return;
  }
  if (!evaluatedMemberships.value.some(item => item.id === evaluation.membershipId)) {
    evaluation.error = '所选任职不属于当前成员与组织，请重新载入。';
    return;
  }
  if (evaluation.periodEnd < evaluation.periodStart) {
    evaluation.error = '考核结束时间不能早于开始时间。';
    return;
  }
  evaluation.busy = true;
  try {
    await heritageApi.createEvaluation({
      membershipId: evaluation.membershipId,
      periodStart: evaluation.periodStart,
      periodEnd: evaluation.periodEnd,
      rating: evaluation.rating,
      comment: evaluation.comment.trim(),
      expectedVersion: existingEvaluation.value?.version,
    });
    notice.value = existingEvaluation.value ? '评价已更新。' : '评价已保存。';
    evaluation.open = false;
    evaluation.comment = '';
    await load();
  } catch (cause) {
    if (cause instanceof HeritageApiError && cause.status === 409) {
      evaluation.error = '该期间的评价已存在且刚被修改，已刷新，请重新确认。';
      await load();
    } else {
      evaluation.error = cause instanceof Error ? cause.message : '评价保存失败，请重试。';
    }
  } finally {
    evaluation.busy = false;
  }
}
watch([orgId, userId, academicYear, () => route.query.membership, () => route.query.evaluate, () => route.query.periodStart, () => route.query.periodEnd, () => session.state.isTeacher, () => session.state.memberships], load, { immediate: true });
</script>

<template>
  <div class="person-page">
    <nav class="person-topbar" aria-label="页面路径">
      <button class="person-back" type="button" @click="goBack">← 返回上级</button>
      <label v-if="session.state.organizations.length > 1" class="person-org-switch">
        <span class="bh-sr-only">切换组织时间轴</span>
        <select :value="orgId" @change="switchOrg((($event.target) as HTMLSelectElement).value)">
          <option v-for="org in session.state.organizations" :key="org.id" :value="org.id">{{ org.name }}</option>
        </select>
      </label>
      <label class="person-year-switch">学年<select aria-label="简历学年起始年份" class="bh-input" v-model="yearDraft" @change="setYear"><option value="">全部学年</option><option v-for="year in knownYears" :key="year" :value="String(year)">{{ academicYearLabel(year) }}</option></select></label>
    </nav>

    <section v-if="isSelf && session.state.linkedProfiles.length" class="bh-card" style="padding:18px;margin-bottom:20px" aria-label="已绑定的组织经历">
      <h2>已绑定的组织经历</h2>
      <RouterLink v-for="profile in session.state.linkedProfiles" :key="profile.id" :to="{name:'bluehub-archive-person',params:{personId:profile.id}}" style="display:block;margin-top:10px">{{ profile.name }} · {{ session.organizationName(profile.organizationId) }} · {{ archiveLabel(profile.roleTitle || profile.contextLabel) }} · 查看时间轴 →</RouterLink>
    </section>

    <div v-if="loading" class="bh-empty" role="status"><h2>正在载入时间轴…</h2></div>
    <section v-else-if="error" class="bh-empty">
      <h2>{{ errorStatus === 403 ? '这条时间轴暂不对你开放' : '时间轴暂时无法载入' }}</h2>
      <p>{{ errorStatus === 403 ? '完整时间轴仅对本人、相应范围的负责人与教师开放；普通成员可以在组织图谱与书房浏览共享资料。' : error }}</p>
      <RouterLink class="bh-button is-primary" :to="{ name: 'bluehub-library' }">去传承书房</RouterLink>
    </section>

    <template v-else>
      <header class="person-hero">
        <div class="person-identity">
          <div class="person-portrait" :style="{ '--portrait': nameColor(displayName) }"><span>{{ displayName.slice(-2) }}</span></div>
          <div>
            <h1 class="person-name">{{ displayName }}<span>{{ isSelf ? '我的组织足迹' : '个人足迹' }}</span></h1>
            <p class="person-meta">
              {{ session.organizationName(orgId) }}<template v-if="memberRoleLabel"> · {{ memberRoleLabel }}</template><template v-if="departmentLabel"> · {{ departmentLabel }}</template>
              <template v-if="memberInfo"> · {{ formatDate(memberInfo.startedAt) }} 加入</template>
            </p>
            <p class="person-note">时间轴只存一份记录：这里、书房、活动页看到的是同一份。{{ isSelf ? '' : '私密记录不会出现在你的视野里。' }}</p>
          </div>
        </div>
        <div v-if="evaluatedMemberships.length > 1" class="appointment-picker">
          <label>任职经历<select aria-label="选择任职经历" class="bh-input" v-model="selectedMembershipId">
            <option v-for="item in evaluatedMemberships" :key="item.id" :value="item.id">{{ departmentPath(orgDetail?.departments ?? [], item.departmentId) || session.organizationName(orgId) }} · {{ appointmentRole(item) }} · {{ formatDate(item.startedAt) }}{{ item.endedAt ? ` 至 ${formatDate(item.endedAt)}` : ' 至今' }}</option>
          </select></label>
        </div>
        <div class="person-actions">
          <button v-if="canCreate" class="bh-button is-primary" @click="openCreate">＋ 记录一段工作</button>
          <button v-if="isSelf && !canCreate" class="bh-button" disabled>{{ selectedMembershipId ? '这份任职已结束，仅可回看' : '加入组织后可记录' }}</button>
          <label v-if="session.state.isTeacher && !isSelf && quickMembership && !deepLinkError" class="quick-rating-label">教师评级
            <select class="bh-input" :aria-label="`给 ${displayName} 评级`" :value="quickExisting?.rating || ''" :disabled="evaluation.busy" @change="quickRate"><option value="" disabled>选择评级</option><option v-for="rating in RATINGS" :key="rating" :value="rating">{{ rating }}</option></select>
          </label>
          <span v-if="session.state.isTeacher && !isSelf && evaluatedMemberships.length > 1 && !quickMembership" class="person-note">请先选择要评级的任职经历。</span>
          <button v-if="session.state.isTeacher && !isSelf" class="bh-button is-soft" @click="openEvaluation">{{ evaluation.open ? '收起评价面板' : '考核期间与评语' }}</button>
        </div>
      </header>

      <p v-if="notice" class="bh-toast" role="status">{{ notice }}</p>
      <p v-if="deepLinkError && session.state.isTeacher" class="bh-error" role="alert">{{ deepLinkError }} <button type="button" class="bh-button is-soft" @click="load">重试定位任职</button></p>

      <p v-if="evaluation.error && !evaluation.open" class="bh-error" role="alert">{{ evaluation.error }}</p>
      <section v-if="activities.length" class="resume-activities" aria-label="参与活动">
        <h2>参与活动</h2>
        <div><RouterLink v-for="activity in participatingActivities" :key="activity.id" :to="{ name: 'bluehub-activity', params: { activityId: activity.id } }">{{ activity.title }} <time>{{ formatDate(activity.date) }}</time></RouterLink></div>
        <p v-if="!participatingActivities.length" class="person-note">暂无可查看的活动记录。</p>
      </section>
      <div class="person-numbers" aria-label="足迹统计">
        <div><strong>{{ stats.records }}</strong><span>时间轴记录</span></div>
        <div><strong>{{ stats.shared }}</strong><span>共享可见</span></div>
        <div><strong>{{ stats.reflections }}</strong><span>含复盘成果</span></div>
        <div><strong>{{ stats.files }}</strong><span>附件</span></div>
      </div>

      <div class="person-workspace" :class="{ 'has-evaluation': evaluation.open }">
        <section class="person-timeline" aria-label="时间轴">
          <div class="bh-section-head">
            <div><h2>工作时间轴<span class="person-count">共 {{ filteredTimeline.length }} 条</span></h2></div>
            <div class="visibility-tabs" role="group" aria-label="按可见范围筛选">
              <button :class="{ active: visibilityFilter === 'all' }" @click="visibilityFilter = 'all'">全部 {{ visibilityCounts.all }}</button>
              <button :class="{ active: visibilityFilter === 'public' }" @click="visibilityFilter = 'public'">公开 {{ visibilityCounts.public }}</button>
              <button :class="{ active: visibilityFilter === 'organization' }" @click="visibilityFilter = 'organization'">组织内 {{ visibilityCounts.organization }}</button>
              <button :class="{ active: visibilityFilter === 'private' }" @click="visibilityFilter = 'private'">仅自己 {{ visibilityCounts.private }}</button>
            </div>
          </div>

          <div v-if="!filteredTimeline.length" class="bh-empty">
            <h2>{{ timeline.length ? '这个可见范围下暂无记录' : '时间轴还是空的' }}</h2>
            <p>{{ isSelf ? '记录第一段工作，选择它属于哪个活动，再决定谁能看到。' : '这位成员还没有你可浏览的记录。' }}</p>
          </div>

          <article v-for="record in filteredTimeline" :key="record.id" class="timeline-item">
            <div class="timeline-date"><span>{{ record.createdAt.slice(0, 4) }}</span><strong>{{ record.createdAt.slice(5, 7) }}.{{ record.createdAt.slice(8, 10) }}</strong><i></i></div>
            <div class="timeline-content">
              <div class="timeline-kicker">
                <RouterLink class="bh-tag" :to="{ name: 'bluehub-activity', params: { activityId: record.activityId } }">{{ record.activityTitle }} ↗</RouterLink>
                <span v-if="record.visibility !== 'public'" class="timeline-visibility">{{ record.visibility === 'private' ? '仅自己可见' : '仅组织内可见' }}</span>
                <span v-for="tag in record.tags" :key="tag" class="timeline-tag" :style="{ color: tagColor(tag) }">{{ tag }}</span>
              </div>
              <button class="timeline-title" :aria-expanded="expanded.includes(record.id)" @click="expanded = expanded.includes(record.id) ? expanded.filter(item => item !== record.id) : [...expanded, record.id]">
                <span>{{ record.title }}</span>
                <span aria-hidden="true">{{ expanded.includes(record.id) ? '−' : '＋' }}</span>
              </button>
              <dl class="record-fields">
                <div><dt>作者</dt><dd>{{ record.authorName }}</dd></div>
                <div><dt>更新于</dt><dd>{{ formatDate(record.updatedAt) }}</dd></div>
                <div><dt>附件</dt><dd>{{ record.files.length ? `${record.files.length} 个（共 ${formatBytes(record.files.reduce((sum, file) => sum + file.sizeBytes, 0))}）` : '—' }}</dd></div>
                <div><dt>复盘成果</dt><dd>{{ record.reflection ? '已有' : '—' }}</dd></div>
              </dl>
              <div class="timeline-detail" v-if="expanded.includes(record.id)">
                <div class="record-section"><h4>工作内容摘要</h4><p>{{ record.content.slice(0, 400) }}{{ record.content.length > 400 ? '…' : '' }}</p></div>
                <div v-if="record.reflection" class="record-section"><h4>{{ record.reflectionTitle || '复盘成果' }}</h4><p>{{ record.reflection.slice(0, 200) }}{{ record.reflection.length > 200 ? '…' : '' }}</p></div>
                <div class="timeline-links">
                  <RouterLink class="bh-button is-soft" :to="{ name: 'bluehub-document', params: { recordId: record.id } }">阅读全文</RouterLink>
                  <template v-if="record.canManage && (ownsRecord(record) || record.visibility !== 'private')">
                    <button class="bh-button" @click="openEdit(record)">编辑</button>
                    <button v-if="ownsRecord(record) && record.visibility !== 'private'" class="bh-button" @click="withdraw(record)">撤回为私密</button>
                    <button v-if="record.canDelete ?? ownsRecord(record)" class="bh-button is-danger" @click="removeRecord(record)">删除</button>
                  </template>
                  <button class="bh-button" @click="toggleHistory(record)">修改历史</button>
                </div>
                <section v-if="historyOpen.includes(record.id)" class="record-audit" aria-label="修改历史">
                  <p v-if="historyBusy === record.id" role="status">正在载入修改历史…</p>
                  <p v-else-if="historyErrors[record.id]" class="bh-error" role="alert">{{ historyErrors[record.id] }}</p>
                  <p v-else-if="!recordHistories[record.id]?.length">尚无修改记录。</p>
                  <details v-for="entry in recordHistories[record.id] ?? []" :key="entry.id"><summary>{{ entry.editorName }} · {{ formatDate(entry.editedAt) }} · 版本 {{ entry.version }}</summary><h4>{{ entry.title }}</h4><p>{{ entry.content }}</p><template v-if="entry.reflection"><h4>{{ entry.reflectionTitle || entry.title }}</h4><p>{{ entry.reflection }}</p></template><small>{{ VISIBILITY_LABEL[entry.visibility] }} · {{ entry.tags.join('、') }}</small></details>
                </section>
              </div>
            </div>
          </article>
        </section>

        <aside v-if="evaluation.open && session.state.isTeacher" class="teacher-panel bh-card" aria-label="教师评价">
          <h2>教师评价</h2>
          <p class="teacher-intro">评价精确绑定一条任职：选择任职与考核期间，给出 优秀 / 称职 / 不称职 三档结论。同一任职同一期间只能有一条，可再次保存进行更新。</p>
          <form @submit.prevent="submitEvaluation">
            <label class="bh-field">
              被评任职
              <select v-model="evaluation.membershipId" class="bh-input" required>
                <option value="" disabled>请选择被评任职</option>
                <option v-for="item in evaluatedMemberships" :key="item.id" :value="item.id">
                  {{ ROLE_LABEL[item.role] }}{{ item.departmentId ? ` · ${orgDetail?.departments.find(dept => dept.id === item.departmentId)?.name ?? ''}` : '' }}（{{ formatDate(item.startedAt) }} ~ {{ item.endedAt ? formatDate(item.endedAt) : '至今' }}）
                </option>
              </select>
            </label>
            <div class="teacher-period">
              <label class="bh-field">期间开始<input v-model="evaluation.periodStart" type="date" class="bh-input" required></label>
              <label class="bh-field">期间结束<input v-model="evaluation.periodEnd" type="date" class="bh-input" required></label>
            </div>
            <fieldset class="rating-group">
              <legend>评级</legend>
              <label v-for="rating in RATINGS" :key="rating" class="rating-option">
                <input v-model="evaluation.rating" type="radio" name="heritage-rating" :value="rating">{{ rating }}
              </label>
            </fieldset>
            <p v-if="existingEvaluation" class="teacher-existing">该期间已有评价：{{ existingEvaluation.rating }}。再次保存将更新它。</p>
            <label class="bh-field">评语<textarea v-model="evaluation.comment" class="bh-input" rows="4" maxlength="5000" placeholder="结合具体贡献、协作表现与改进方向。"></textarea></label>
            <p v-if="evaluation.error" class="bh-error" role="alert">{{ evaluation.error }}</p>
            <button class="bh-button is-primary teacher-submit" :disabled="evaluation.busy">{{ evaluation.busy ? '正在保存…' : (existingEvaluation ? '更新本期间评价' : '保存评价') }}</button>
          </form>
          <div v-if="evaluations.length" class="teacher-history">
            <h3>历史评价</h3>
            <article v-for="item in evaluations" :key="item.id" class="history-entry">
              <strong class="history-rating" :data-rating="item.rating">{{ item.rating }}</strong>
              <div>
                <h4>{{ item.periodStart }} ~ {{ item.periodEnd }}</h4>
                <p>{{ item.comment }}</p>
              </div>
            </article>
          </div>
        </aside>
      </div>

      <section v-if="evaluations.length && !evaluation.open" class="person-history" aria-label="评价记录">
        <h2>教师评价记录</h2>
        <article v-for="item in evaluations" :key="item.id" class="history-entry">
          <strong class="history-rating" :data-rating="item.rating">{{ item.rating }}</strong>
          <div>
            <h3>{{ item.periodStart }} ~ {{ item.periodEnd }}<span>{{ item.memberName }}</span></h3>
            <p>{{ item.comment }}</p>
          </div>
        </article>
      </section>
    </template>

    <dialog ref="editorDialog" class="record-dialog" aria-modal="true" aria-labelledby="record-editor-heading"
      @cancel.prevent="closeEditor" @close="editor.open = false">
      <form v-if="editor.open" class="editor-form" @submit.prevent="submitEditor">
        <header class="editor-heading">
          <h2 id="record-editor-heading" tabindex="-1" autofocus>{{ editor.recordId ? '编辑记录' : '记录一段工作' }}</h2>
          <button type="button" class="editor-close" aria-label="关闭足迹表单" :disabled="editor.busy" @click="closeEditor">×</button>
        </header>
        <p class="editor-hint">{{ editingRecord && !ownsRecord(editingRecord) ? '你正在协助修改管理范围内的记录；可见范围保持原样，修改会保留历史。' : '记录归属于一个任职与已有活动；可见范围决定谁能查看。' }}</p>
        <div class="editor-grid">
          <label class="bh-field">
            {{ editingRecord && !ownsRecord(editingRecord) ? '原任职' : '我的任职' }}
            <select v-model="editor.membershipId" class="bh-input" required :disabled="Boolean(editor.recordId)">
              <option v-if="editingRecord && !membershipsInOrg.some(item => item.id === editor.membershipId)" :value="editor.membershipId">{{ editingRecord.authorName }} · {{ departmentPath(orgDetail?.departments ?? [], editingRecord.departmentId) || session.organizationName(orgId) }}</option>
              <option v-for="item in membershipsInOrg" :key="item.id" :value="item.id">
                {{ ROLE_LABEL[item.role] }}{{ item.departmentId ? ` · ${session.departmentName(item.departmentId)}` : '' }}
              </option>
            </select>
          </label>
          <label class="bh-field">
            所属活动
            <select v-model="editor.activityId" class="bh-input" required :disabled="Boolean(editor.recordId)">
              <option value="" disabled>选择活动</option>
              <option v-for="activity in editorActivities" :key="activity.id" :value="activity.id">{{ activity.title }}（{{ activity.date }}）</option>
            </select>
          </label>
        </div>
        <p v-if="editor.recordId" class="editor-hint">任职与活动不可更换；如需归属其他活动，请新建记录。</p>
        <label class="bh-field">记录标题<input v-model="editor.title" class="bh-input" required maxlength="200" placeholder="例如：迎新季技术支持复盘"></label>
        <label class="bh-field">工作内容（Markdown）<textarea v-model="editor.content" class="bh-input" rows="7" required placeholder="做了什么、和谁一起、解决了什么问题？"></textarea></label>
        <label class="bh-field">复盘标题（选填）<input v-model="editor.reflectionTitle" aria-label="复盘标题" class="bh-input" maxlength="200" placeholder="给这份经验起一个便于查找的标题"></label>
        <label class="bh-field">
          复盘正文（选填，公开后进入复盘成果池）
          <textarea v-model="editor.reflection" aria-label="复盘正文" class="bh-input" rows="4" placeholder="这次工作沉淀了什么可复用的经验？"></textarea>
        </label>
        <fieldset class="visibility-group">
          <legend>可见范围</legend>
          <label v-for="(label, value) in VISIBILITY_LABEL" :key="value" class="rating-option">
            <input v-model="editor.visibility" type="radio" name="heritage-visibility" :value="value" :disabled="Boolean(editingRecord && !ownsRecord(editingRecord))">{{ label }}
          </label>
        </fieldset>
        <div class="bh-field">
          标签（最多 8 个）
          <div class="tag-editor">
            <span v-for="tag in editor.tags" :key="tag" class="tag-chip" :style="{ color: tagColor(tag) }">{{ tag }}<button type="button" :aria-label="`移除标签 ${tag}`" @click="removeTag(tag)">×</button></span>
            <input v-model="editor.tagDraft" class="bh-input tag-input" maxlength="30" placeholder="输入后按回车添加" @keydown="onTagKeydown" @blur="addTag">
          </div>
        </div>
        <div v-if="!editingRecord || ownsRecord(editingRecord)" class="bh-field">
          <label class="file-picker-label">
            <span>附件（可一次性多选或分次添加，单个不超过 20 MB，共 50 个 / 200 MB）<template v-if="editor.recordId">，已有 {{ editingRecord?.files.length ?? 0 }} 个，可继续补充</template></span>
            <input type="file" multiple class="bh-input" :disabled="editor.busy" @change="onFileChange">
          </label>
          <p v-if="editor.fileNotice" class="editor-hint file-notice" role="status">{{ editor.fileNotice }}</p>
          <ul v-if="editor.files.length" class="pending-files" aria-label="待上传附件">
            <li v-for="(file, index) in editor.files" :key="`${file.name}-${file.size}-${file.lastModified}-${index}`" class="pending-file-item">
              <span class="pending-file-name">{{ file.name }}</span>
              <small>{{ formatBytes(file.size) }}</small>
              <button type="button" class="pending-file-remove" :aria-label="`移除待上传附件 ${file.name}`" :disabled="editor.busy" @click="removePendingFile(index)">移除</button>
            </li>
          </ul>
          <p v-if="editor.files.length" class="editor-hint">已选 {{ editor.files.length }} 个待上传附件（共 {{ formatBytes(editor.files.reduce((sum, file) => sum + file.size, 0)) }}），可继续选择文件追加。</p>
        </div>
        <p v-if="editor.error" class="bh-error" role="alert">{{ editor.error }}</p>
        <div class="dialog-actions">
          <button type="button" class="bh-button" :disabled="editor.busy" @click="closeEditor">取消</button>
          <button type="submit" class="bh-button is-primary" :disabled="editor.busy">{{ editor.busy ? '正在保存…' : '保存记录' }}</button>
        </div>
      </form>
    </dialog>
  </div>
</template>

<style scoped>
.appointment-picker{margin:18px 0 0;max-width:640px}.appointment-picker label{display:grid;gap:8px;font-size:12px;color:var(--bh-muted)}.quick-rating-label{display:flex;align-items:center;gap:10px;font-size:12px}.quick-rating-label select{min-width:110px}.resume-activities{padding:20px 0;border-bottom:1px solid var(--bh-line)}.resume-activities h2{font-size:17px;margin-bottom:12px}.resume-activities>div{display:flex;gap:10px;flex-wrap:wrap}.resume-activities a{padding:9px 12px;border:1px solid var(--bh-line);border-radius:8px;font-size:12px}.resume-activities time{color:var(--bh-muted);margin-left:8px}.record-audit{margin-top:16px;padding-top:12px;border-top:1px solid var(--bh-line);font-size:12px}.record-audit details{margin:10px 0}.record-audit summary{cursor:pointer}.record-audit p{white-space:pre-wrap;line-height:1.8;margin:8px 0}
.person-year-switch{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:12px;color:var(--bh-muted)}.person-year-switch select{min-width:175px}.person-topbar{flex-wrap:wrap;display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:10px}
.person-back{background:none;border:0;padding:0;font-size:13px;color:var(--bh-muted);cursor:pointer}
.person-back:hover{color:var(--bh-ink)}
.person-org-switch select{border:1px solid var(--bh-line);background:#fff;border-radius:7px;padding:8px 10px;font-size:12px;cursor:pointer}
.person-hero{padding-bottom:30px;border-bottom:1px solid var(--bh-line)}
.person-identity{display:flex;align-items:center;gap:28px}
.person-portrait{width:110px;height:130px;background:var(--portrait);border-radius:10px;color:#fff;display:grid;place-items:center;flex-shrink:0}
.person-portrait span{font-family:Georgia,'Songti SC',serif;font-size:34px;font-weight:600}
.person-name{font-size:32px;font-weight:600;margin-bottom:10px}
.person-name span{font-size:12px;font-weight:500;margin-left:14px;color:var(--bh-blue)}
.person-meta{font-size:12px;color:var(--bh-muted);line-height:1.9}
.person-note{font-size:12px;color:var(--bh-muted);line-height:1.9;margin-top:10px;max-width:640px}
.person-actions{display:flex;gap:10px;margin:22px 0 0 138px;flex-wrap:wrap}
.person-numbers{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;padding:26px 0;border-bottom:1px solid var(--bh-line)}
.person-numbers div{border-left:1px solid var(--bh-line);padding-left:18px}
.person-numbers strong{font-size:30px;font-family:Georgia,serif;font-weight:400}
.person-numbers span{display:block;font-size:11px;color:var(--bh-muted)}
.person-workspace{display:grid;grid-template-columns:minmax(0,1fr);gap:28px}
.person-workspace.has-evaluation{grid-template-columns:minmax(0,7fr) minmax(300px,3fr)}
.person-timeline{min-width:0}
.person-count{font-size:11px;color:var(--bh-muted);font-weight:400;margin-left:14px}
.visibility-tabs{display:flex;gap:6px;flex-wrap:wrap}
.visibility-tabs button{border:1px solid var(--bh-line);background:#fff;border-radius:16px;padding:6px 12px;font-size:11px;color:var(--bh-muted);cursor:pointer}
.visibility-tabs button.active{background:var(--bh-soft);border-color:transparent;color:var(--bh-blue);font-weight:600}
.timeline-item{display:grid;grid-template-columns:88px minmax(0,1fr)}
.timeline-date{padding-top:24px;position:relative;color:var(--bh-muted);font-size:10px}
.timeline-date strong{display:block;font-family:Georgia,serif;color:var(--bh-ink);font-size:17px;margin-top:6px;font-weight:400}
.timeline-date::after{content:'';position:absolute;top:0;bottom:0;right:16px;width:1px;background:var(--bh-line)}
.timeline-date i{width:8px;height:8px;border:2px solid var(--bh-blue);background:var(--bh-bg);border-radius:50%;position:absolute;top:30px;right:12px;z-index:1}
.timeline-content{background:#fff;border:1px solid var(--bh-line);border-radius:12px;margin:0 0 16px;padding:20px 24px;overflow-wrap:anywhere}
.timeline-kicker{display:flex;align-items:center;gap:9px;flex-wrap:wrap}
.timeline-visibility{font-size:10px;color:var(--bh-muted)}
.timeline-tag{font-size:10px;font-weight:600}
.timeline-title{display:flex;justify-content:space-between;gap:18px;width:100%;text-align:left;background:none;border:0;font-size:18px;font-weight:600;line-height:1.5;color:var(--bh-ink);margin:12px 0 12px;padding:0;cursor:pointer}
.timeline-title>span:last-child{color:var(--bh-blue)}
.record-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 28px;border:1px solid var(--bh-line);border-radius:9px;background:var(--bh-bg);padding:10px 16px;margin:0}
.record-fields div{display:flex;gap:12px;padding:5px 0;font-size:12px}
.record-fields dt{color:var(--bh-muted);flex-shrink:0}
.record-fields dd{margin:0}
.timeline-detail{border-top:1px solid var(--bh-line);margin-top:14px;padding-top:14px}
.record-section h4{font-size:12px;color:var(--bh-muted);margin:0 0 7px}
.record-section p{font-size:13px;line-height:1.95;color:#3c4f63;white-space:pre-wrap;margin:0 0 12px}
.timeline-links{display:flex;gap:8px;flex-wrap:wrap}
.timeline-links .bh-button{min-height:38px;padding:8px 13px;font-size:12px}
.is-danger{color:#9e3a30;border-color:#e8c4bc}
.is-danger:hover{background:#fff0ed;border-color:#dba396}
.teacher-panel{align-self:start;position:sticky;top:90px}
.teacher-panel h2{font-size:21px;margin-bottom:10px}
.teacher-intro{font-size:12px;line-height:1.8;color:var(--bh-muted);margin-bottom:18px}
.teacher-period{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:12px 0}
.rating-group,.visibility-group{border:1px solid var(--bh-line);border-radius:9px;padding:12px 14px;margin:0 0 14px;display:flex;gap:14px;flex-wrap:wrap}
.rating-group legend,.visibility-group legend{font-size:12px;color:var(--bh-muted);padding:0 6px}
.rating-option{display:inline-flex;align-items:center;gap:7px;font-size:13px}
.teacher-existing{font-size:11px;line-height:1.8;color:var(--bh-teal);margin-bottom:10px}
.teacher-submit{width:100%;margin-top:6px}
.teacher-history{margin-top:24px;border-top:1px solid var(--bh-line);padding-top:16px}
.teacher-history h3{font-size:13px;margin-bottom:12px}
.person-history{margin:34px 0 20px}
.person-history h2{font-size:21px;margin-bottom:16px}
.history-entry{display:flex;gap:18px;padding:18px 0;border-top:1px solid var(--bh-line)}
.history-rating{flex-shrink:0;width:64px;height:34px;display:grid;place-items:center;border-radius:8px;font-size:13px;background:#eef4fb;color:var(--bh-blue)}
.history-rating[data-rating='优秀']{background:#e8f4ee;color:#1c6951}
.history-rating[data-rating='不称职']{background:#fff0ed;color:#9e3a30}
.history-entry h3,.history-entry h4{font-size:14px;margin:0 0 8px}
.history-entry h3 span{font-size:10px;font-weight:400;color:var(--bh-muted);margin-left:12px}
.history-entry p{font-size:12px;line-height:1.9;color:#506274;margin:0}
.record-dialog{position:fixed;inset:0;margin:auto;width:min(700px,calc(100vw - 32px));max-width:calc(100vw - 32px);max-height:calc(100dvh - 32px);padding:0;overflow:hidden}
.record-dialog::backdrop{background:#142b4060;backdrop-filter:blur(3px)}
.editor-form{display:grid;gap:18px;min-width:0;max-width:none;max-height:min(88dvh,900px);overflow-y:auto;overscroll-behavior:contain;padding:0 24px;scrollbar-gutter:stable}
.editor-heading{position:sticky;top:0;z-index:2;display:flex;align-items:center;justify-content:space-between;gap:16px;background:#fff;margin:0 -24px;padding:20px 24px;border-bottom:1px solid var(--bh-line)}
.editor-close{display:grid;place-items:center;width:36px;height:36px;border:0;border-radius:8px;background:#f0f4fa;font-size:24px;line-height:1;flex-shrink:0}
.editor-close:hover{background:#e4ecf7}
.editor-form .dialog-actions{position:sticky;bottom:0;z-index:2;background:#fff;margin:0 -24px;padding:16px 24px;border-top:1px solid var(--bh-line)}
:global(body:has(.record-dialog[open])){overflow:hidden}
.editor-form h2{font-size:19px;margin:0}
.editor-hint{font-size:12px;color:var(--bh-muted);line-height:1.8}
.editor-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.tag-editor{display:flex;flex-wrap:wrap;gap:7px;align-items:center}
.tag-chip{display:inline-flex;align-items:center;gap:5px;background:#fff;border:1px solid var(--bh-line);border-radius:14px;padding:4px 10px;font-size:12px;font-weight:600}
.tag-chip button{border:0;background:none;color:inherit;cursor:pointer;font-size:13px;padding:0}
.tag-input{width:170px;min-height:36px}
.file-picker-label{display:grid;gap:8px}
.file-notice{color:#9e3a30;margin:2px 0 0}
.pending-files{list-style:none;margin:4px 0 0;padding:0;display:grid;gap:8px}
.pending-file-item{display:flex;align-items:center;gap:10px;border:1px solid var(--bh-line);border-radius:8px;background:#f8fbff;padding:8px 12px;font-size:12px}
.pending-file-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--bh-ink)}
.pending-file-item small{color:var(--bh-muted);flex-shrink:0}
.pending-file-remove{border:1px solid #e8c4bc;background:#fff;color:#9e3a30;border-radius:6px;padding:3px 9px;font-size:11px;cursor:pointer;flex-shrink:0}
.pending-file-remove:hover{background:#fff0ed}
.dialog-actions{display:flex;justify-content:end;gap:10px}
button:focus-visible,a:focus-visible{outline:3px solid #2864df77;outline-offset:3px}
@media(max-width:900px){.person-workspace.has-evaluation{grid-template-columns:1fr}.teacher-panel{position:static}.person-numbers{grid-template-columns:repeat(2,1fr);row-gap:16px}.person-numbers div:first-child{border-left:0;padding-left:0}.person-identity{gap:18px}.person-portrait{width:80px;height:96px}.person-portrait span{font-size:26px}.person-name{font-size:27px}.person-actions{margin-left:0}}
@media(max-width:600px){.timeline-item{grid-template-columns:52px minmax(0,1fr)}.timeline-date strong{font-size:13px}.timeline-date::after{right:8px}.timeline-date i{right:4px;width:6px;height:6px}.timeline-content{padding:16px}.record-fields{grid-template-columns:1fr}.editor-grid{grid-template-columns:1fr}.visibility-tabs{width:100%}.person-actions .bh-button{flex:1}}
@media(max-width:600px){.record-dialog{width:calc(100vw - 20px);max-width:calc(100vw - 20px);max-height:calc(100dvh - 20px)}.editor-form{max-height:calc(100dvh - 24px);padding-inline:16px}.editor-heading{margin-inline:-16px;padding:14px 16px}.editor-form .dialog-actions{margin-inline:-16px;padding:12px 16px}.editor-form .dialog-actions .bh-button{flex:1}}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}
</style>
