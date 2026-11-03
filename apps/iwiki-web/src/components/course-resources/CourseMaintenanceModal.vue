<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue';
import type { ContributionClient, Course, CourseApiMethods, CourseCategory, Grade, HistorySummary, LibraryDto, Resource, Teacher } from '@/types/course-resources';
import { courseFormError, courseUploadRef, MAX_COURSE_FILE_BYTES, resourceDraftInput, validateResourceDraft } from '@/composables/course-resources/useCourseContribution';
type MaintenanceClient = ContributionClient & Pick<CourseApiMethods, 'getCourseHistory' | 'restoreCourseMetadata'>;
const props = defineProps<{ open: boolean; client: MaintenanceClient; library: LibraryDto | null; course: Course; resource?: Resource | null; teachers: Teacher[] }>();
const emit = defineEmits<{ 'update:open': [value: boolean]; saved: [entity: (Course | Resource) & { indexSync: 'synced' | 'pending' }] }>();
const dialog = ref<HTMLDialogElement>();
const draft = reactive({ name: '', category:'其他' as CourseCategory,week:'',lessonDate:'', grade: '大一' as Grade, introduction: '', coverUrl: '', teacherIds: [] as string[], courseId: '', teacherId: '', year: '', semester: '' as '' | '春' | '秋' | '其他', kind: '课件' as '课件' | '真题' | '其他', title: '', sequence: '', note: '' });
const busy = ref(false), message = ref(''), errors = ref<Record<string, string>>({}), expectedVersion = ref(0), progress = ref(0), replacement = ref<File | null>(null);
const replacementRef = ref<ReturnType<typeof courseUploadRef> | null>(null);
const history = ref<HistorySummary[]>([]), historyLoading = ref(false), targetVersion = ref('');
const fileReady = computed(() => Boolean(props.library?.id === props.course.libraryId && props.library.enabled && props.library.attachmentMode === 'verified'));
const locked = computed(() => busy.value || replacementRef.value !== null);
const entity = computed(() => props.resource ?? props.course);
let token = 0; let initialized = false; let returnFocus: HTMLElement | null = null;
let pendingPatch: Parameters<ContributionClient['updateResource']>[1] | null = null;
function initialize() {
  initialized = true; token++; busy.value = false; historyLoading.value = false; errors.value = {}; message.value = ''; history.value = []; targetVersion.value = ''; replacement.value = null; replacementRef.value = null; pendingPatch = null; progress.value = 0;
  const c = props.course, r = props.resource;
  expectedVersion.value = (r ?? c).version;
  Object.assign(draft, { name: c.name, category:c.category??'其他',week:props.resource?.week?String(props.resource.week):'',lessonDate:props.resource?.lessonDate??'', grade: c.grade, introduction: c.introduction, coverUrl: c.coverUrl ?? '', teacherIds: [...c.teacherIds], courseId: c.id, teacherId: r?.teacherId ?? '', year: r ? String(r.year) : '', semester: r?.semester ?? '', kind: r?.kind ?? '课件', title: r?.title ?? '', sequence: r?.sequence == null ? '' : String(r.sequence), note: r?.note ?? '' });
}
watch(() => props.open, async open => {
  if (open) { if (!initialized) initialize(); returnFocus = document.activeElement as HTMLElement; }
  await nextTick(); if (open && !dialog.value?.open) dialog.value?.showModal(); else if (!open && dialog.value?.open) { dialog.value.close(); returnFocus?.focus(); }
}, { immediate: true });
// Switching to another entity invalidates its pending UI callbacks; a changed version of the same entity never overwrites edits.
watch(() => `${props.course.id}:${props.resource?.id ?? ''}`, () => { initialized = false; if (props.open) initialize(); else { token++; busy.value = false; } });
function close() { emit('update:open', false); }
function fail(error: unknown) { const detail = courseFormError(error); errors.value = detail.fieldErrors ?? {}; message.value = detail.message + (detail.code === 'CONFLICT' ? ' 请保留输入并关闭后刷新，核对最新版本。' : '') + (detail.retryAfterSeconds ? ` 请在 ${detail.retryAfterSeconds} 秒后重试。` : ''); }
function containFocus(event: KeyboardEvent) {
  if (event.key !== 'Tab' || !dialog.value) return;
  const controls = [...dialog.value.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled])')].filter(el => el.getClientRects().length > 0);
  const first = controls[0], last = controls[controls.length - 1];
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
}
function selectReplacement(event: Event) { const input = event.target as HTMLInputElement; const file = input.files?.[0]; if (file) replacement.value = file; input.value = ''; }
async function save() {
  if (busy.value || historyLoading.value) return;
  errors.value = props.resource ? validateResourceDraft(draft) : draft.name.normalize('NFKC').trim() ? {} : { name: '请填写课程名' };
  if (replacement.value && replacement.value.size > MAX_COURSE_FILE_BYTES) errors.value.file = '单文件不能超过 50 MiB';
  if ((replacement.value || replacementRef.value) && !fileReady.value) errors.value.file = '平台依赖未就绪，无法替换原文件';
  if (Object.keys(errors.value).length) { message.value = '请检查表单字段'; return; }
  busy.value = true; message.value = ''; const current = ++token, id = entity.value.id;
  try {
    let saved: (Course | Resource) & { indexSync: 'synced' | 'pending' };
    if (props.resource) {
      if (!pendingPatch) { const { courseId: _courseId, ...fields } = resourceDraftInput(draft); pendingPatch = { ...fields, expectedVersion: expectedVersion.value }; }
      if (replacement.value && !replacementRef.value) {
        // Readiness is the authorized server DTO, never a public client bypass flag.
        if (!fileReady.value) throw { detail: { code: 'PLATFORM_DEPENDENCY', message: '平台依赖未就绪，替换暂不可用' } };
        const upload = await props.client.uploadCourseFile(props.course.id, replacement.value, value => { if (current === token) progress.value = value; });
        if (current !== token) return;
        replacementRef.value = courseUploadRef(upload); pendingPatch.upload = { ...replacementRef.value };
      }
      if (pendingPatch.upload && !fileReady.value) throw { detail: { code: 'PLATFORM_DEPENDENCY', message: '平台依赖未就绪，文件绑定未更新' } };
      saved = await props.client.updateResource(id, { ...pendingPatch, ...(pendingPatch.upload ? { upload: { ...pendingPatch.upload } } : {}) });
    } else {
      saved = await props.client.updateCourse(id, { expectedVersion: expectedVersion.value, name: draft.name.normalize('NFKC').trim(), grade: draft.grade, category:draft.category, introduction: draft.introduction, coverUrl: draft.coverUrl.trim() || null, teacherIds: [...draft.teacherIds] });
    }
    if (current !== token) return;
    expectedVersion.value = saved.version; pendingPatch = null; replacementRef.value = null; replacement.value = null;
    message.value = saved.indexSync === 'pending' ? '元数据已保存，课程索引待同步。' : '元数据已保存'; emit('saved', saved);
  } catch (error) { if (current === token) { fail(error); if (!replacementRef.value) pendingPatch = null; } }
  finally { if (current === token) busy.value = false; }
}
async function loadHistory() {
  if (busy.value || historyLoading.value) return;
  historyLoading.value = true; const current = token;
  try { const rows = await props.client.getCourseHistory(props.resource ? 'resource' : 'course', entity.value.id); if (current === token) history.value = rows; }
  catch (error) { if (current === token) fail(error); }
  finally { if (current === token) historyLoading.value = false; }
}
async function restore() {
  if (busy.value || historyLoading.value || replacementRef.value || !targetVersion.value) return;
  busy.value = true; const current = ++token;
  try {
    const saved = await props.client.restoreCourseMetadata(props.resource ? 'resource' : 'course', entity.value.id, { expectedVersion: expectedVersion.value, targetVersion: Number(targetVersion.value) });
    if (current !== token) return;
    expectedVersion.value = saved.version;
    if (props.resource) { const r = saved as Resource; Object.assign(draft, { teacherId: r.teacherId ?? '', year: String(r.year), semester: r.semester, kind: r.kind, title: r.title, sequence: r.sequence == null ? '' : String(r.sequence), note: r.note }); }
    else { const c = saved as Course; Object.assign(draft, { name: c.name, category:c.category??'其他', grade: c.grade, introduction: c.introduction, coverUrl: c.coverUrl ?? '', teacherIds: [...c.teacherIds] }); }
    message.value = saved.indexSync === 'pending' ? '元数据已恢复为新版本，索引待同步。' : '元数据已恢复为新版本'; emit('saved', saved);
  } catch (error) { if (current === token) fail(error); }
  finally { if (current === token) busy.value = false; }
}
onBeforeUnmount(() => { token++; dialog.value?.close(); });
</script>

<template>
  <dialog ref="dialog" class="maintenance" aria-labelledby="course-maintenance-title" @cancel.prevent="close" @close="emit('update:open', false)" @keydown="containFocus">
    <header><h2 id="course-maintenance-title">{{ resource ? '维护资料信息' : '维护课程信息' }}</h2><button type="button" class="close" aria-label="关闭维护表单" autofocus @click="close">×</button></header>
    <p class="hint">登记元数据版本 {{ expectedVersion }}。保存时校验版本，冲突时请核对最新信息。</p>
    <form novalidate @submit.prevent="save"><fieldset :disabled="locked">
      <template v-if="!resource"><label for="maintenance-name">课程名</label><input id="maintenance-name" v-model="draft.name" :aria-invalid="!!errors.name"><small v-if="errors.name" class="error">{{ errors.name }}</small><label for="maintenance-grade">年级</label><select id="maintenance-grade" v-model="draft.grade"><option v-for="grade in ['大一','大二','大三','大四','其他']" :key="grade">{{ grade }}</option></select><label>课程类别<select v-model="draft.category"><option v-for="c in ['专必','专选','公必','其他']" :key="c">{{c}}</option></select></label><label for="maintenance-introduction">课程介绍</label><textarea id="maintenance-introduction" v-model="draft.introduction" rows="4"></textarea><label for="maintenance-cover">可选封面地址</label><input id="maintenance-cover" v-model="draft.coverUrl" type="url"><span class="label">任教老师</span><div class="teachers"><label v-for="teacher in teachers" :key="teacher.id"><input v-model="draft.teacherIds" type="checkbox" :value="teacher.id">{{ teacher.name }}</label><span v-if="!teachers.length">暂无教师</span></div></template>
      <template v-else><label for="maintenance-title">资料标题</label><input id="maintenance-title" v-model="draft.title" :aria-invalid="!!errors.title"><label for="maintenance-teacher">教师{{ draft.kind === '课件' ? '（必填）' : '' }}</label><select id="maintenance-teacher" v-model="draft.teacherId"><option value="">不指定教师</option><option v-for="teacher in teachers" :key="teacher.id" :value="teacher.id">{{ teacher.name }}</option></select><div class="calendar"><div><label for="maintenance-year">四位教学年份</label><input id="maintenance-year" v-model="draft.year" inputmode="numeric"></div><div><label for="maintenance-semester">学期</label><select id="maintenance-semester" v-model="draft.semester"><option>春</option><option>秋</option><option>其他</option></select></div></div><label for="maintenance-kind">资料类型</label><select id="maintenance-kind" v-model="draft.kind"><option>课件</option><option>真题</option><option>其他</option></select><label for="maintenance-sequence">顺序号{{ draft.kind === '课件' ? '（必填）' : '' }}</label><input id="maintenance-sequence" v-model="draft.sequence" inputmode="numeric"><div class="calendar"><label>教学周次<input v-model="draft.week" type="number" min="1" max="30" placeholder="未标课时"/></label><label>上课日期<input v-model="draft.lessonDate" type="date"/></label></div><label for="maintenance-note">补充说明</label><textarea id="maintenance-note" v-model="draft.note" rows="3"></textarea><label for="maintenance-replacement">替换原文件（可选，50 MiB 上限）</label><input id="maintenance-replacement" type="file" :disabled="!fileReady" @change="selectReplacement"><p v-if="!fileReady" class="hint">平台依赖未就绪，替换上传已禁用；仍可维护登记元数据。</p><p v-if="replacement">{{ replacement.name }} <button type="button" @click="replacement = null">取消选择</button></p><p v-if="replacementRef" class="hint">替换文件已上传，重试仅更新原版本的元数据，不会再次上传。</p><progress v-if="busy && replacement" :value="progress" max="100"></progress></template>
    </fieldset><small v-for="(error, field) in errors" :key="field" class="error">{{ error }}</small><p v-if="message" role="status" class="status">{{ message }}</p><footer><button type="button" @click="close">关闭</button><button type="submit" class="primary" :disabled="busy">{{ busy ? '正在保存…' : replacementRef ? '重试保存' : '保存元数据' }}</button></footer></form>
    <section class="history"><h3>元数据历史</h3><p>恢复只涉及登记业务信息，并生成新版本。不会回滚资料正文、原附件字节、贡献者身份、贡献时间或移除状态。</p><button type="button" :disabled="busy || historyLoading" @click="loadHistory">{{ historyLoading ? '读取历史…' : '读取版本摘要' }}</button><template v-if="history.length"><label for="maintenance-history">选择历史版本</label><select id="maintenance-history" v-model="targetVersion" :disabled="busy || !!replacementRef"><option value="">请选择</option><option v-for="row in history" :key="row.id" :value="String(row.version)">版本 {{ row.version }} · {{ row.createdAt }} · {{ row.actorId }}</option></select><button type="button" :disabled="busy || !!replacementRef || !targetVersion" @click="restore">恢复所选元数据</button></template></section>
  </dialog>
</template>

<style scoped>
.maintenance { box-sizing:border-box; width:min(680px,calc(100vw - 32px)); max-height:calc(100dvh - 40px); margin:auto; padding:25px; border:1px solid var(--course-topic-line); border-radius:7px; background:#fff; color:var(--course-topic-ink); font-family: var(--course-topic-font); box-shadow:0 8px 30px #23344c1a; }.maintenance::backdrop { background:rgb(21 40 73 / 32%); }.maintenance header { display:flex; align-items:flex-start; justify-content:space-between; gap:15px; }.maintenance h2 { margin:0; font-size:22px; }.maintenance h3 { font-size:20px; margin:0 0 12px; }.hint,.history p { color:var(--course-topic-muted); font-size:14px; line-height:1.7; }.maintenance fieldset { border:0; padding:0; margin:0; min-width:0; }.maintenance label,.maintenance .label { display:block; margin:16px 0 8px; font-size:13px; font-weight:600; }.maintenance input:not([type=checkbox]),.maintenance select,.maintenance textarea { box-sizing:border-box; width:100%; min-height:40px; padding:9px 12px; border:1px solid var(--course-topic-line); border-radius:5px; background:#fff; color:var(--course-topic-ink); font:inherit; font-size:13px; }.maintenance textarea { resize:vertical; line-height:1.6; }.maintenance input[type=file] { font-size:13px; }.maintenance button { padding:9px 16px; border:1px solid #b8ccef; border-radius:5px; background:#fff; color:var(--course-topic-blue); font:inherit; font-size:13px; cursor:pointer; }.maintenance button:disabled { opacity:.5; cursor:default; }.maintenance .close { padding:0; width:32px; height:32px; flex:none; border:0; background:var(--course-topic-soft); font-size:22px; }.maintenance .primary { background:var(--course-topic-blue); color:#fff; border-color:var(--course-topic-blue); }.calendar { display:grid; grid-template-columns:1fr 1fr; gap:16px; }.teachers { display:flex; gap:15px; flex-wrap:wrap; }.teachers label { display:flex; gap:8px; align-items:center; margin:0; font-weight:400; }.error { display:block; color:#b52824; font-size:14px; margin-top:8px; }.status { color:#718198; background:var(--course-topic-wash); border-radius:5px; padding:13px; line-height:1.6; }.maintenance footer { display:flex; justify-content:flex-end; gap:10px; margin-top:20px; }.history { margin-top:25px; padding:20px; background:#f8faff; border:1px solid var(--course-topic-line); border-radius:7px; }.history select { margin-bottom:12px; }.maintenance progress { width:100%; accent-color:var(--course-topic-blue); }.maintenance :focus-visible { outline:3px solid var(--course-topic-blue); outline-offset:3px; }
@media(max-width:480px) { .maintenance { width:calc(100vw - 16px); max-height:calc(100dvh - 16px); padding:18px; }.maintenance h2 { font-size:23px; }.history { padding:14px; }.maintenance footer button { flex:1; padding:9px; } }
</style>
