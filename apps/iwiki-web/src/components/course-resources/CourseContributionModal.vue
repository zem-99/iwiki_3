<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import type { ContributionClient, Course, Grade, LibraryDto, RegisterResult, Resource, Teacher } from '@/types/course-resources';
import { formatCourseFileSize } from '@/utils/course-resources/file-size';
import { useCourseContribution } from '@/composables/course-resources/useCourseContribution';
const props = defineProps<{ open: boolean; client: ContributionClient; library: LibraryDto | null; courses: Course[]; teachers: Teacher[]; initialCourseId?: string; initialWeek?:number;initialYear?:number;initialSemester?:string;allowCatalogCreation?:boolean;optionsLoading?: boolean }>();
const emit = defineEmits<{ 'update:open': [value: boolean]; registered: [result: RegisterResult]; courseCreated: [course: Course]; teacherCreated: [teacher: Teacher]; openResource: [resource: Resource] }>();
const flow = useCourseContribution(props.client, () => props.library, () => courses.value);
const { draft, errors, stage, uploadedRef, duplicates, duplicateReviewRequired, ocrReviewRequired, ocrPolling, message, progress, busy, frozen, fileReady, contextNotice } = flow;
const dialog = ref<HTMLDialogElement>();
const newCourse = ref(false), newTeacher = ref(false), newCourseName = ref(''), newTeacherName = ref(''), newGrade = ref<Grade>('大一');
const createdCourses = ref<Course[]>([]), createdTeachers = ref<Teacher[]>([]);
const courses = computed(() => [...props.courses, ...createdCourses.value].filter((c, i, all) => c.libraryId === props.library?.id && all.findIndex(item => item.id === c.id) === i));
const teachers = computed(() => [...props.teachers, ...createdTeachers.value].filter((t, i, all) => t.libraryId === props.library?.id && all.findIndex(item => item.id === t.id) === i));
const selectedCourse = computed(() => courses.value.find(c => c.id === draft.courseId));
const grades: Grade[] = ['大一','大二','大三','大四','其他'];
const selectedGrade = ref<Grade | ''>('');
const gradeCourses = computed(() => courses.value.filter(course => course.grade === selectedGrade.value));
watch(() => selectedCourse.value?.grade, grade => { if (grade) { selectedGrade.value = grade; newGrade.value = grade; } }, {immediate:true,flush:'sync'});
function changeGrade(event: Event) {
  if (locked.value) return;
  const grade = (event.target as HTMLSelectElement).value;
  selectedGrade.value = grades.includes(grade as Grade) ? grade as Grade : '';
  if (selectedGrade.value) newGrade.value = selectedGrade.value;
  if (selectedCourse.value?.grade !== selectedGrade.value) flow.selectCourse('');
}

const selectedTeacher = computed(() => teachers.value.find(t => t.id === draft.teacherId));
/** 课程/教师目录由外层异步取数，弹窗先上屏；目录未到位时表单整体锁定，避免误报“上下文不一致”。 */
const optionsLoading = computed(() => props.optionsLoading === true);
const locked = computed(() => busy.value || frozen.value || optionsLoading.value);
const duplicateLocked = computed(() => busy.value || (frozen.value && !duplicateReviewRequired.value && !ocrReviewRequired.value));
const fileName = computed(() => uploadedRef.value?.originalName || draft.file?.name || '尚未选择文件');
const naming = computed(() => {
  if (!selectedCourse.value || !draft.title.trim() || !/^\d{4}$/.test(draft.year) || !draft.semester) return '填写课程、年份、学期与标题后生成';
  const safe = (value: string) => value.normalize('NFKC').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_').replace(/\.{2,}/g, '_').trim().replace(/[. ]+$/g, '') || '_';
  const pieces = [safe(selectedCourse.value.name)];
  if (draft.kind === '课件' && selectedTeacher.value) pieces.push(safe(selectedTeacher.value.name));
  pieces.push(`${draft.year}${draft.semester}`, draft.kind);
  if (draft.kind === '课件' && draft.sequence) pieces.push(String(Number(draft.sequence)).padStart(2, '0'));
  pieces.push(safe(draft.title));
  const extension = fileName.value.match(/\.[^.\\/]+$/)?.[0] ?? '';
  return pieces.join('_') + extension;
});
const displayedName = computed(() => flow.result.value?.resource.downloadName || naming.value);
const canCopyName = computed(() => Boolean(flow.result.value || (selectedCourse.value && draft.title.trim() && /^\d{4}$/.test(draft.year) && draft.semester)));
const copyNotice = ref('');
watch([displayedName, () => props.open], () => { copyNotice.value = ''; });
async function copyName() {
  if (!canCopyName.value) return;
  const name = displayedName.value;
  try {
    await navigator.clipboard.writeText(name);
    if (props.open && displayedName.value === name) copyNotice.value = '已复制规范文件名';
  } catch {
    if (props.open && displayedName.value === name) copyNotice.value = '复制失败，请手动选择并复制文件名。';
  }
}
let returnFocus: HTMLElement | null = null;
/** 已应用过的打开上下文：同一课程/周次内不重复重置，避免覆盖用户正在编辑的内容。 */
let appliedInitialCourseId: string | undefined;
let appliedInitialWeek: number | undefined;
/**
 * 预选当前课程。目录可能晚于弹窗到达（贡献弹窗已改为先开窗后取数），
 * 课程不在列表时不能调用 selectCourse——那会被判成“资料库与课程上下文不一致”。
 * 打开上下文（课程/周次）变化时强制重绑：残留上一次的 draft.courseId 会把
 * 资料上传进旧课程（测试 #44），进行中的登记请求不打扰；另一课程的新流程清除旧文件。
 */
function selectInitialCourse() {
  if (!props.open || busy.value || !props.initialCourseId) return;
  // 已上传的重试必须继续显示服务器将接收的原快照；改周次不能只改表单。
  if (frozen.value && draft.courseId === props.initialCourseId) return;
  if (appliedInitialCourseId === props.initialCourseId && appliedInitialWeek === props.initialWeek && draft.courseId) return;
  if (!courses.value.some(course => course.id === props.initialCourseId)) return;
  appliedInitialCourseId = props.initialCourseId; appliedInitialWeek = props.initialWeek;
  if (draft.courseId && draft.courseId !== props.initialCourseId) {
    if (flow.result.value) flow.resetAfterSuccess();
    else if (!flow.cancelOperation()) return;
    draft.file = null;
  }
  flow.selectCourse(props.initialCourseId);
  draft.week=props.initialWeek?String(props.initialWeek):'';draft.lessonDate='';
  if(props.initialYear)draft.year=String(props.initialYear);
  if(props.initialSemester)draft.semester=props.initialSemester as typeof draft.semester;
  if(!draft.teacherId&&props.teachers.length===1)draft.teacherId=props.teachers[0].id;
}
watch([() => props.open, () => props.courses, () => props.initialCourseId], selectInitialCourse, { flush: 'post' });
watch(() => props.open, async open => {
  if (open) { returnFocus = document.activeElement as HTMLElement; selectInitialCourse(); }
  await nextTick();
  if (open && !dialog.value?.open) dialog.value?.showModal();
  else if (!open && dialog.value?.open) { dialog.value.close(); returnFocus?.focus(); }
}, { immediate: true });
watch(flow.result, result => { if (result && courses.value.some(course => course.id === result.resource.courseId)) emit('registered', result); });
function close() { if (stage.value === 'uploading' || stage.value === 'checking') flow.cancelOperation(); emit('update:open', false); }
function containFocus(event: KeyboardEvent) {
  if (event.key !== 'Tab' || !dialog.value) return;
  const controls = [...dialog.value.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href]')].filter(el => el.getClientRects().length > 0);
  const first = controls[0], last = controls[controls.length - 1];
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
}
function selectFile(event: Event) { const input = event.target as HTMLInputElement; const file = input.files?.[0]; if (file) draft.file = file; input.value = ''; }
async function addCourse() {
  const existingIds = new Set(courses.value.map(course => course.id));
  const course = await flow.createCourse(newGrade.value, newCourseName.value);
  if (course) {
    createdCourses.value.push(course); selectedGrade.value = course.grade;
    message.value = existingIds.has(course.id) ? '同名课程已存在，已选择原课程；其年级和资料保持不变。' : '已选择课程，可继续填写资料。';
    emit('courseCreated', course); newCourse.value = false;
  }
}
async function addTeacher() { const teacher = await flow.createTeacher(newTeacherName.value); if (teacher) { createdTeachers.value.push(teacher); emit('teacherCreated', teacher); newTeacher.value = false; } }
function another() { if (flow.resetAfterSuccess() && props.initialCourseId) flow.selectCourse(props.initialCourseId); }
onBeforeUnmount(() => { flow.cancelOperation(); dialog.value?.close(); });
defineExpose({ flow });
</script>

<template>
  <dialog ref="dialog" class="contribution" aria-labelledby="course-contribution-title" @cancel.prevent="close" @keydown="containFocus">
    <header class="heading"><div><h2 id="course-contribution-title">上传资料</h2><p>分享优质学习资源，共建课程知识库</p></div><button type="button" class="close" aria-label="关闭贡献表单" autofocus @click="close">×</button></header>
    <form novalidate @submit.prevent="flow.uploadAndRegister">
      <div class="columns">
        <section class="information" aria-labelledby="contribution-information"><h3 id="contribution-information">资料信息填写</h3>
          <fieldset :disabled="locked">
            <p v-if="optionsLoading" class="options-loading" role="status">正在加载课程与教师列表…</p>
            <div class="row"><label for="contribution-grade">年级 <span>*</span></label><div class="control"><select id="contribution-grade" :value="selectedGrade" @change="changeGrade"><option value="">请先选择年级</option><option v-for="grade in grades" :key="grade" :value="grade">{{ grade }}</option></select></div></div>
            <div class="row"><label for="contribution-course">课程 <span>*</span></label><div class="control"><select id="contribution-course" :disabled="!selectedGrade" v-model="draft.courseId" @change="flow.selectCourse(draft.courseId)" :aria-invalid="!!errors.courseId"><option value="">请选择课程</option><option v-for="course in gradeCourses" :key="course.id" :value="course.id">{{ course.grade }} · {{ course.name }}</option></select><button v-if="allowCatalogCreation!==false" type="button" :disabled="!selectedGrade" @click="newCourse = !newCourse">＋ 新建课程</button><small v-if="errors.courseId" class="error">{{ errors.courseId }}</small></div></div>
            <div v-if="newCourse" class="inline-create"><label for="new-course-grade">年级</label><select id="new-course-grade" v-model="newGrade"><option v-for="grade in ['大一','大二','大三','大四','其他']" :key="grade" :value="grade">{{ grade }}</option></select><label for="new-course-name">课程名</label><input id="new-course-name" v-model="newCourseName"><small v-if="errors.newCourseName" class="error">{{ errors.newCourseName }}</small><button type="button" @click="addCourse">创建并选择</button></div>
            <div class="row"><label for="contribution-teacher">教师 <span v-if="draft.kind === '课件'">*</span></label><div class="control"><select id="contribution-teacher" v-model="draft.teacherId" :aria-invalid="!!errors.teacherId"><option value="">不指定教师</option><option v-for="teacher in teachers" :key="teacher.id" :value="teacher.id">{{ teacher.name }}</option></select><button v-if="allowCatalogCreation!==false" type="button" @click="newTeacher = !newTeacher">＋ 新增教师</button><small v-if="errors.teacherId" class="error">{{ errors.teacherId }}</small></div></div>
            <div v-if="newTeacher" class="inline-create"><label for="new-teacher-name">教师姓名</label><input id="new-teacher-name" v-model="newTeacherName"><small v-if="errors.newTeacherName" class="error">{{ errors.newTeacherName }}</small><button type="button" @click="addTeacher">创建并选择</button></div>
            <div class="row"><label for="contribution-year">教学年份 <span>*</span></label><div class="control calendar"><input id="contribution-year" v-model="draft.year" inputmode="numeric" placeholder="如 2026" :aria-invalid="!!errors.year"><label for="contribution-semester">学期 <span>*</span></label><select id="contribution-semester" v-model="draft.semester" :aria-invalid="!!errors.semester"><option value="">请选择学期</option><option>春</option><option>秋</option><option>其他</option></select><small v-if="errors.year || errors.semester" class="error">{{ errors.year || errors.semester }}</small></div></div>
            <div class="row"><span class="label" id="contribution-kind-label">资料类型 <span>*</span></span><div class="kinds" role="radiogroup" aria-labelledby="contribution-kind-label"><label v-for="kind in ['课件','真题','其他']" :key="kind" :class="{ selected: draft.kind === kind }"><input v-model="draft.kind" type="radio" :value="kind" name="contribution-kind">{{ kind }}</label></div></div>
            <div class="row"><label for="contribution-week">周次</label><div class="control"><input id="contribution-week" v-model="draft.week" type="number" min="1" max="30" placeholder="例如：1（未标注可留空）"/><small v-if="errors.week" class="error">{{errors.week}}</small></div></div>
            <div class="row"><label for="contribution-date">上课日期</label><div class="control"><input id="contribution-date" v-model="draft.lessonDate" type="date"/></div></div>
            <div class="row"><label for="contribution-title">资料标题 <span>*</span></label><div class="control"><input id="contribution-title" v-model="draft.title" aria-describedby="contribution-title-count" :aria-invalid="!!errors.title"><small id="contribution-title-count" class="character-count">{{ Array.from(draft.title).length }} 字</small><small v-if="errors.title" class="error">{{ errors.title }}</small></div></div>
            <div class="row"><label for="contribution-sequence">顺序号 <span v-if="draft.kind === '课件'">*</span></label><div class="control"><input id="contribution-sequence" v-model="draft.sequence" class="sequence" inputmode="numeric" :aria-invalid="!!errors.sequence"><small>课件必填，用于章节排序（如：01、02、03…）</small><small v-if="errors.sequence" class="error">{{ errors.sequence }}</small></div></div>
            <div class="row file-row"><label for="contribution-file">上传文件 <span>*</span></label><div class="file-control"><label class="dropzone" for="contribution-file"><strong>点击选择文件</strong><span>单文件不超过 50 MiB</span><input id="contribution-file" class="file-input" type="file" :disabled="!fileReady" @change="selectFile"></label><p v-if="!fileReady" class="dependency">{{ contextNotice || (draft.courseId ? '平台依赖未就绪：资料库原文件授权、上传者证明和限频尚未验证，上传暂不可用。' : '请先选择当前资料库内的课程，才能选择文件。') }}</p><div v-if="draft.file || uploadedRef" class="selected-file"><div><strong>{{ fileName }}</strong><small v-if="draft.file">{{ formatCourseFileSize(draft.file.size) }}</small></div><button type="button" aria-label="取消文件选择" @click="draft.file = null">×</button></div><small v-if="errors.file" class="error">{{ errors.file }}</small></div></div>
            <div class="row"><label for="contribution-note">补充说明</label><div class="control"><textarea id="contribution-note" v-model="draft.note" aria-describedby="contribution-note-count" rows="3" placeholder="说明内容或适用范围"></textarea><small id="contribution-note-count" class="character-count">{{ Array.from(draft.note).length }} 字</small></div></div>
          </fieldset>
        </section>
        <aside>
          <section v-if="duplicates.length || duplicateReviewRequired || ocrReviewRequired" class="duplicate" aria-labelledby="duplicate-title"><h3 id="duplicate-title">{{ ocrReviewRequired && !duplicateReviewRequired ? '文字识别检查未完成' : '疑似重复提醒' }}</h3><p v-if="duplicateReviewRequired">登记时检测到疑似重复，本次资料尚未登记。可以补充确认与理由后继续登记，无需重新上传；仅展示当前账号有权查看的已有资料详情。</p><p v-else-if="ocrReviewRequired">扫描件/图片的文字识别（OCR）尚未完成或不可用，内容相似度尚未评估，本次资料尚未登记。可等待自动检查，或确认知情并填写说明后继续登记，无需重新上传。</p><p v-else>根据课程、教师、年份、学期、类型与标题，找到 {{ duplicates.length }} 个相似的已有资料。请先核对再上传。</p><article v-for="item in duplicates" :key="item.id"><strong>{{ item.title }}</strong><p>{{ item.kind }} · {{ item.year }}{{ item.semester }}</p><p>原文件：{{ item.originalName }}</p><button type="button" @click="emit('openResource', item)">查看已有资料</button></article><label class="override"><input v-model="draft.overrideDuplicate" type="checkbox" :disabled="duplicateLocked"> {{ uploadedRef ? '确认仍登记本次资料' : '确认核对后仍上传' }}</label><label for="duplicate-note">{{ uploadedRef ? '仍登记说明' : '仍上传说明' }}</label><textarea id="duplicate-note" v-model="draft.duplicateNote" rows="2" :disabled="duplicateLocked" placeholder="例如：新版修订，补充缺失章节"></textarea><small v-if="errors.duplicateNote" class="error">{{ errors.duplicateNote }}</small><p v-if="ocrPolling" class="ocr-waiting" role="status">正在等待文字识别完成，约每 2 秒自动检查一次…</p></section>
          <section v-else class="check"><h3>上传前核对</h3><p>填写资料信息后检查已有资料，避免重复贡献。</p><button type="button" :disabled="locked" @click="flow.precheck">检查疑似重复</button></section>
          <section class="naming"><h3>生成的规范文件名</h3><p>系统根据登记信息生成文件名，便于统一管理。</p><div class="naming-output"><output>{{ displayedName }}</output><button type="button" aria-label="复制规范文件名" :disabled="!canCopyName" @click="copyName">复制</button></div><p v-if="copyNotice" role="status">{{ copyNotice }}</p><p class="naming-rule">课程名_教师（仅课件）_四位年份与学期_类型_顺序号（仅课件）_标题.原扩展名。最终以服务器登记结果为准；原文件内容保持不变。</p></section>
          <section v-if="stage === 'uploading'" class="status" aria-live="polite"><p>正在上传 {{ progress }}%</p><progress :value="progress" max="100"></progress><button type="button" @click="flow.cancelOperation">停止本次流程</button></section>
          <p v-if="message" class="status" role="status">{{ message }}</p>
          <p v-if="uploadedRef && stage === 'failed' && !duplicateReviewRequired && !ocrReviewRequired" class="status">文件已上传；可重试原登记请求（复用已上传文件与幂等键），或「放弃并重新填写」重新开始。</p>
          <p v-if="stage === 'registering'" class="status" aria-live="polite">正在确认登记结果，请勿重复提交。</p>
        </aside>
      </div>
      <footer><button type="button" @click="close">{{ flow.result.value ? '关闭' : '取消' }}</button><button v-if="flow.result.value" type="button" class="primary" @click="another">继续贡献</button><button v-else-if="uploadedRef" type="button" class="primary" :disabled="busy || !fileReady || flow.errorCode.value === 'CONFLICT'" @click="flow.retryRegistration">{{ (duplicateReviewRequired || ocrReviewRequired) ? '确认理由并继续登记' : '重试登记' }}</button><button v-if="uploadedRef && !flow.result.value" type="button" :disabled="busy" @click="flow.cancelOperation">放弃并重新填写</button><button v-if="!uploadedRef && !flow.result.value" type="submit" class="primary" :disabled="busy || optionsLoading || !fileReady">{{ stage === 'uploading' ? '正在上传…' : stage === 'checking' ? '正在检查…' : '上传资料' }}</button></footer>
    </form>
  </dialog>
</template>

<style scoped>
.character-count { width: 100%; text-align: right; font-size: 13px; color: #647b9e; }
.naming-output { display: flex; align-items: center; gap: 8px; }.naming-output output { min-width: 0; flex: 1; }.naming-output button { flex: none; min-height: 40px; }

.contribution { box-sizing:border-box; width:min(1080px,calc(100vw - 40px)); max-height:calc(100dvh - 40px); margin:auto; padding:24px; border:1px solid var(--course-topic-line); border-radius:7px; background:#fff; color:var(--course-topic-ink); font-family: var(--course-topic-font); box-shadow:0 8px 30px #23344c1a; }
.contribution::backdrop { background:rgb(21 40 73 / 32%); }.heading { display:flex; justify-content:space-between; gap:16px; align-items:flex-start; margin-bottom:22px; }.heading>div { display:flex; align-items:baseline; gap:18px; flex-wrap:wrap; }.heading h2 { font-size:22px; margin:0; }.heading p { margin:0; font-size:14px; color:var(--course-topic-muted); }.columns { display:grid; grid-template-columns:minmax(0,1.36fr) minmax(0,1fr); gap:15px; }.information,.check,.duplicate,.naming { padding:20px; border-radius:7px; border:1px solid var(--course-topic-line); background:#fff; }.information h3,.check h3,.duplicate h3,.naming h3 { font-size:16px; margin:0 0 20px; }.information fieldset { border:0; padding:0; margin:0; min-width:0; }.row { display:grid; grid-template-columns:98px minmax(0,1fr); gap:12px; margin:16px 0; align-items:start; }.row:first-child { margin-top:0; }.row>label,.row>.label { padding-top:10px; font-size:14px; font-weight:600; }.row>label span,.label span,.calendar label span { color:#e13434; }.control { display:flex; align-items:center; gap:10px; flex-wrap:wrap; min-width:0; }.control>input:not(.sequence),.control>textarea { width:100%; }.control select { flex:1; min-width:0; }.control small { color:var(--course-topic-muted); font-size:14px; line-height:1.6; }.control .sequence { width:110px; }.calendar { display:grid; grid-template-columns:minmax(0,1fr) auto minmax(0,1fr); }.calendar label { font-size:13px; font-weight:600; }.calendar small { grid-column:1/-1; }.kinds { display:flex; gap:10px; }.kinds label { flex:1; display:flex; gap:9px; align-items:center; justify-content:center; min-height:40px; border:1px solid var(--course-topic-line); border-radius:5px; background:#fff; }.kinds .selected { background:var(--course-topic-soft); border-color:#b8ccef; color:var(--course-topic-blue); }.kinds input { accent-color:var(--course-topic-blue); width:16px; height:16px; }.contribution input:not([type=radio]):not([type=checkbox]):not([type=file]),.contribution select,.contribution textarea { box-sizing:border-box; padding:9px 12px; min-height:40px; border:1px solid var(--course-topic-line); border-radius:5px; background:#fff; color:var(--course-topic-ink); font:inherit; font-size:13px; }.contribution textarea { resize:vertical; line-height:1.6; }#contribution-note { height:78px; }.contribution button { padding:9px 16px; border:1px solid #b8ccef; border-radius:5px; background:#fff; color:var(--course-topic-blue); font:inherit; font-size:13px; cursor:pointer; }.contribution button:disabled { opacity:.5; cursor:default; }.contribution .close { padding:0; width:32px; height:32px; font-size:22px; border:0; background:var(--course-topic-soft); }.contribution .primary { background:var(--course-topic-blue); color:#fff; border-color:var(--course-topic-blue); }.file-control { min-width:0; }.dropzone { box-sizing:border-box; padding:18px 10px; min-height:100px; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:8px; border:1px dashed #b8ccef; border-radius:11px; background:#f8faff; cursor:pointer; color:var(--course-topic-ink); font-size:13px; }.dropzone span { color:var(--course-topic-muted); font-size:14px; }.dropzone .file-input { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }.dropzone:focus-within { outline:3px solid var(--course-topic-blue); outline-offset:3px; }.selected-file { font-size:13px; line-height:1.35; display:flex; align-items:center; justify-content:space-between; gap:12px; padding:10px 16px; margin-top:10px; border:1px solid var(--course-topic-line); border-radius:5px; background:#fff; }.selected-file div { min-width:0; }.selected-file strong,.selected-file small { display:block; overflow-wrap:anywhere; }.selected-file small { color:var(--course-topic-muted); margin-top:5px; }.selected-file button { border:0; padding:0; font-size:23px; background:transparent; }.dependency { font-size:14px; line-height:1.6; color:#715126; }.options-loading { margin:0 0 4px; padding:10px 14px; border:1px solid var(--course-topic-line); border-radius:5px; background:var(--course-topic-wash); color:#718198; font-size:13px; }.inline-create { display:flex; gap:10px; align-items:center; flex-wrap:wrap; padding:13px; border-radius:5px; background:var(--course-topic-wash); }.inline-create input { min-width:0; flex:1; }.contribution aside { display:flex; flex-direction:column; gap:15px; min-width:0; }.duplicate { background:#fefaf2; border-color:#ffdc9c; }.duplicate h3 { margin-bottom:16px; color:#f0261d; }.duplicate p,.check p,.naming p { color:#718198; font-size:13px; line-height:1.65; }.duplicate p { margin:10px 0; }.duplicate article { padding:12px; margin:10px 0; border:1px solid #f2e7d1; border-radius:5px; background:#fff; overflow-wrap:anywhere; }.duplicate article p { margin:8px 0; }.duplicate .override { display:flex; gap:8px; align-items:center; margin:12px 0; }.duplicate textarea { display:block; width:100%; margin-top:8px; }.naming { background:#f8faff; border-color:#e9eff8; }.naming h3 { color:var(--course-topic-blue); }.naming output { display:block; padding:13px 15px; line-height:1.6; border:1px solid var(--course-topic-line); border-radius:5px; background:#fff; overflow-wrap:anywhere; }.naming .naming-rule { padding:12px; border-radius:5px; background:var(--course-topic-wash); font-size:14px; }.status { margin:0; padding:14px; border:1px solid var(--course-topic-line); background:#fff; border-radius:5px; color:#718198; font-size:13px; line-height:1.6; overflow-wrap:anywhere; }.status progress { width:100%; accent-color:var(--course-topic-blue); margin-bottom:10px; }.contribution .error { display:block; color:#b52824; width:100%; font-size:14px; }.contribution footer { display:flex; justify-content:flex-end; gap:10px; margin-top:16px; }.contribution footer button { min-width:108px; }.contribution footer .primary { min-width:149px; }.contribution :focus-visible { outline:3px solid var(--course-topic-blue); outline-offset:3px; }
@media(max-width:850px) { .columns { grid-template-columns:1fr; }.contribution { padding:18px; }.information,.check,.duplicate,.naming { padding:18px; } }
@media(max-width:480px) { .contribution { width:calc(100vw - 16px); max-height:calc(100dvh - 16px); padding:14px; }.heading h2 { font-size:22px; }.heading p { font-size:14px; }.information,.check,.duplicate,.naming { padding:14px; }.row { grid-template-columns:1fr; gap:8px; }.row>label,.row>.label { padding:0; }.calendar { grid-template-columns:minmax(0,1fr) auto minmax(0,1fr); }.control>button { font-size:14px; padding:9px; }.kinds { gap:6px; }.contribution footer { justify-content:stretch; }.contribution footer button { flex:1; min-width:0; }.contribution footer .primary { min-width:0; } }
</style>
