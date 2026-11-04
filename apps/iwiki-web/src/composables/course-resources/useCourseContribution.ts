import { computed, reactive, ref, toValue, watch, type MaybeRefOrGetter } from 'vue';
import type { ContributionClient, Course, Grade, LibraryDto, ModuleError, OcrCoverageState, RegisterInput, RegisterResult, Resource, ResourceInput, ResourceKind, Semester, Teacher, UploadRef } from '@/types/course-resources';

export type ContributionStage = 'editing' | 'checking' | 'duplicate' | 'duplicate-review' | 'uploading' | 'registering' | 'registered-pending' | 'complete' | 'failed';
export type ContributionDraft = { courseId: string; teacherId: string; year: string; semester: Semester | ''; kind: ResourceKind; title: string; sequence: string; note: string; file: File | null; overrideDuplicate: boolean; duplicateNote: string; week?:string;lessonDate?:string };
export const MAX_COURSE_FILE_BYTES = 50 * 1024 * 1024;
export function courseFormError(error: unknown): ModuleError {
  const detail = (error as { detail?: ModuleError })?.detail;
  if (detail?.code && typeof detail.message === 'string') return detail;
  return { code: 'INTERNAL', message: error instanceof Error ? error.message : '操作未完成，请稍后重试。' };
}
export function validateResourceDraft(draft: Pick<ContributionDraft, 'courseId' | 'teacherId' | 'year' | 'semester' | 'kind' | 'title' | 'sequence' | 'note' | 'week' | 'lessonDate'>): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!draft.courseId) errors.courseId = '请选择课程';
  if (!draft.title.trim()) errors.title = '请填写资料标题';
  if (!/^\d{4}$/.test(draft.year) || Number(draft.year) < 1000) errors.year = '年份必须是四位整数';
  if (!['春', '秋', '其他'].includes(draft.semester)) errors.semester = '请选择春、秋或其他';
  if (!['课件', '真题', '其他'].includes(draft.kind)) errors.kind = '请选择资料类型';
  if (draft.kind === '课件' && !draft.teacherId) errors.teacherId = '课件需要教师';
  if ((draft.kind === '课件' || draft.sequence !== '') && (!/^\d+$/.test(draft.sequence) || !Number.isSafeInteger(Number(draft.sequence)) || Number(draft.sequence) <= 0)) errors.sequence = '顺序号必须是正整数';
  if(draft.week&&(!/^\d+$/.test(draft.week)||Number(draft.week)<1||Number(draft.week)>30))errors.week='周次必须为1至30';
  return errors;
}
export function resourceDraftInput(draft: Pick<ContributionDraft, 'courseId' | 'teacherId' | 'year' | 'semester' | 'kind' | 'title' | 'sequence' | 'note' | 'week' | 'lessonDate'>): ResourceInput {
  return { courseId: draft.courseId, teacherId: draft.teacherId || null, year: Number(draft.year), semester: draft.semester as Semester, kind: draft.kind, title: draft.title.trim(), sequence: draft.sequence === '' ? null : Number(draft.sequence), note: draft.note.trim(),...(draft.week?{week:Number(draft.week)}:{}),...(draft.lessonDate?{lessonDate:draft.lessonDate}:{}) };
}
// The private course upload receipt is adapted once; it has no public file URL.
export function courseUploadRef(upload: { filename: string; name: string; type: string }): UploadRef {
  if (!upload.filename || !upload.name || !upload.type) throw new Error('上传返回缺少文件标识、原名或类型，无法登记。');
  return { filename: upload.filename, originalName: upload.name, mime: upload.type };
}
const emptyDraft = (): ContributionDraft => ({ courseId: '', teacherId: '', year: '', semester: '', kind: '课件', title: '', sequence: '', note: '', file: null, overrideDuplicate: false, duplicateNote: '',week:'',lessonDate:'' });

export function useCourseContribution(client: ContributionClient, library: MaybeRefOrGetter<LibraryDto | null> = null, authorizedCourses: MaybeRefOrGetter<readonly Course[]> = []) {
  const draft = reactive<ContributionDraft>(emptyDraft());
  const errors = ref<Record<string, string>>({});
  const stage = ref<ContributionStage>('editing');
  const uploadedRef = ref<UploadRef | null>(null);
  const idempotencyKey = ref('');
  const result = ref<RegisterResult | null>(null);
  const duplicates = ref<Resource[]>([]);
  // Only the final definite noncommit may reopen these two fields. Context errors
  // retain that outcome; sending the amended request freezes its own snapshot.
  const duplicateReviewRequired = ref(false);
  // OCR 未完成/失败/未配置时不得伪装成“相似度低于90%”：允许等待轮询，或知情后继续。
  const ocrReviewRequired = ref(false);
  const ocrState = ref<OcrCoverageState | null>(null);
  const ocrPolling = ref(false);
  const message = ref('');
  const errorCode = ref<ModuleError['code'] | null>(null);
  const progress = ref(0);
  const creating = ref(false);
  const busy = computed(() => creating.value || ['checking', 'uploading', 'registering'].includes(stage.value));
  const frozen = computed(() => uploadedRef.value !== null || result.value !== null);
  const selectedLibraryId = ref('');
  const reselectionRequired = ref(false);
  const registrationContext = ref<{ libraryId: string; courseId: string } | null>(null);
  const boundContext = computed(() => registrationContext.value ?? { libraryId: selectedLibraryId.value, courseId: draft.courseId });
  const contextMatches = computed(() => {
    const current = toValue(library), bound = boundContext.value;
    return Boolean(current?.enabled && bound.libraryId === current.id &&
      (registrationContext.value || !reselectionRequired.value) &&
      toValue(authorizedCourses).some(course => course.id === bound.courseId && course.libraryId === current.id));
  });
  const fileReady = computed(() => contextMatches.value && toValue(library)?.attachmentMode === 'verified');
  const contextNotice = computed(() => (draft.courseId || reselectionRequired.value) && !contextMatches.value
    ? registrationContext.value
      ? '本次文件和登记结果保留原课程上下文，请返回原资料库确认或重试，不能在新资料库重新绑定。'
      : '资料库上下文已变化或课程不属于当前资料库，请重新选择当前资料库内的课程。' : '');
  watch(() => draft.courseId, id => {
    const current = toValue(library);
    const course = toValue(authorizedCourses).find(course => course.id === id && course.libraryId === current?.id);
    const previousLibraryId = selectedLibraryId.value;
    selectedLibraryId.value = course?.libraryId ?? '';
    if (previousLibraryId && previousLibraryId !== selectedLibraryId.value) draft.teacherId = '';
    reselectionRequired.value = false;
  }, { flush: 'sync' });
  watch(() => toValue(library)?.id, (id, previous) => {
    if (id !== previous && draft.courseId && !frozen.value && !['uploading', 'registering'].includes(stage.value)) reselectionRequired.value = true;
  }, { flush: 'sync' });
  let operation = 0;
  let running = false;
  let checkedInput = '';
  let registration: RegisterInput | null = null;
  let registrationLibraryId = '';
  function assertCourseContext(expectedLibraryId?: string) {
    if (contextMatches.value && (!expectedLibraryId || toValue(library)?.id === expectedLibraryId)) return true;
    errors.value = { courseId: '请重新选择当前资料库内已授权的课程' };
    message.value = registrationContext.value
      ? '本次已上传文件绑定原课程，请返回原资料库确认或重试；不会重新上传或改写登记上下文。'
      : '资料库与课程上下文不一致或课程尚未获授权，请重新选择当前资料库内的课程；原文件不会被删除。';
    errorCode.value = 'PLATFORM_DEPENDENCY'; stage.value = 'failed'; return false;
  }
  function dependency(expectedLibraryId?: string) {
    if (!assertCourseContext(expectedLibraryId)) return false;
    if (fileReady.value) return true;
    errors.value = { file: '资料库原文件能力尚未通过平台验证' };
    message.value = '课程私有附件尚未启用，请联系管理员确认存储与资料库配置；目前无法上传原文件。';
    errorCode.value = 'PLATFORM_DEPENDENCY'; stage.value = 'failed'; return false;
  }
  function selectCourse(id: string) {
    if (busy.value || frozen.value || running) return false;
    const current = toValue(library);
    const course = toValue(authorizedCourses).find(course => course.id === id && course.libraryId === current?.id);
    if (id && !course) { assertCourseContext(); return false; }
    const previousLibraryId = selectedLibraryId.value;
    draft.courseId = id; selectedLibraryId.value = course?.libraryId ?? ''; reselectionRequired.value = false;
    if (previousLibraryId !== selectedLibraryId.value) draft.teacherId = '';
    checkedInput = ''; duplicates.value = []; draft.overrideDuplicate = false;
    const remaining = { ...errors.value }; delete remaining.courseId; errors.value = remaining;
    message.value = ''; errorCode.value = null; stage.value = 'editing'; return true;
  }
  function fail(error: unknown) {
    const detail = courseFormError(error);
    errors.value = detail.fieldErrors ?? {};
    errorCode.value = detail.code;
    message.value = detail.message + (detail.retryAfterSeconds ? ` 请在 ${detail.retryAfterSeconds} 秒后重试。` : '');
    stage.value = 'failed';
  }
  function inputValid(fileRequired: boolean) {
    errors.value = validateResourceDraft(draft);
    if (fileRequired && !draft.file) errors.value.file = '请选择文件';
    if (draft.file && (!Number.isSafeInteger(draft.file.size) || draft.file.size < 0 || draft.file.size > MAX_COURSE_FILE_BYTES)) errors.value.file = '单文件不能超过 50 MiB';
    if (Object.keys(errors.value).length) { message.value = '请检查表单字段'; return false; }
    return true;
  }
  async function check(token: number): Promise<boolean> {
    if (!assertCourseContext() || !inputValid(false)) return false;
    const input = resourceDraftInput(draft); const signature = JSON.stringify(input);
    stage.value = 'checking'; message.value = ''; errorCode.value = null;
    try {
      const response = await client.precheckResource(input);
      if (token !== operation) return false;
      if (!assertCourseContext()) return false;
      if (JSON.stringify(resourceDraftInput(draft)) !== signature) { stage.value = 'editing'; message.value = '资料信息已变化，请重新检查已有资料。'; return false; }
      duplicates.value = response.duplicates; checkedInput = signature;
      stage.value = response.duplicates.length ? 'duplicate' : 'editing'; return true;
    } catch (error) { if (token === operation) fail(error); return false; }
  }
  async function precheck() {
    if (busy.value || running || frozen.value) return false;
    running = true; const token = ++operation;
    try { return await check(token); } finally { if (token === operation) running = false; }
  }
  async function register(token: number) {
    if (!registration || !dependency(registrationLibraryId)) return;
    duplicateReviewRequired.value = false; ocrReviewRequired.value = false; ocrState.value = null;
    stage.value = 'registering'; message.value = ''; errorCode.value = null;
    try {
      // Each call receives an independent copy, so an injected client cannot mutate the retry snapshot.
      const response = await client.registerResource({ ...registration, upload: { ...registration.upload } });
      if (token !== operation) return;
      result.value = response; stage.value = response.indexSync === 'pending' ? 'registered-pending' : 'complete';
      message.value = response.indexSync === 'pending' ? '已登记，课程索引待同步。请勿重复提交。' : '资料已登记'; errors.value = {};
    } catch (error) {
      if (token !== operation) return;
      if (courseFormError(error).code === 'DUPLICATE_REVIEW_REQUIRED') {
        duplicateReviewRequired.value = true; stage.value = 'duplicate-review';
        errors.value = {}; errorCode.value = 'DUPLICATE_REVIEW_REQUIRED';
        message.value = '本次资料尚未登记：登记时检测到疑似重复。请确认并说明仍登记的原因；已上传文件与原登记信息保持不变。';
      } else if (courseFormError(error).code === 'OCR_REVIEW_REQUIRED') {
        ocrReviewRequired.value = true; stage.value = 'duplicate-review';
        errors.value = {}; errorCode.value = 'OCR_REVIEW_REQUIRED';
        message.value = '本次资料尚未登记：扫描件/图片的文字识别（OCR）尚未完成或不可用，内容相似度尚未评估。可等待自动检查，或确认知情并填写说明后继续。';
        void pollOcrStatus();
      } else fail(error);
    }
  }
  let pollSeq = 0;
  async function pollOcrStatus() {
    const target = registration;
    if (!target || !ocrReviewRequired.value) return;
    const poll = ++pollSeq;
    ocrPolling.value = true;
    try {
      for (let attempt = 0; attempt < 90; attempt++) {
        if (poll !== pollSeq || !ocrReviewRequired.value) return;
        const status = await client.getUploadOcrStatus(boundContext.value.courseId, target.upload.filename);
        if (poll !== pollSeq) return;
        ocrState.value = status;
        if (status === 'ok') {
          ocrReviewRequired.value = false;
          message.value = '文字识别已完成，可重试登记；系统会重新检查相似资料。';
          return;
        }
        if (status === 'failed') {
          message.value = '文字识别处理失败，内容相似度未能评估。可联系管理员排查，或确认知情并填写说明后继续登记。';
          return;
        }
        if (status === 'unavailable') {
          message.value = 'OCR 服务未配置，无法对扫描件/图片评估内容相似度。确认知情并填写说明后可继续登记。';
          return;
        }
        await new Promise(resolve => setTimeout(resolve, 2000));
      }
      if (poll === pollSeq) message.value = '文字识别仍在处理，可继续等待、稍后重试，或确认知情并填写说明后继续登记。';
    } catch { /* 状态查询失败不改变登记结果；等待下一轮或知情继续 */ }
    finally { if (poll === pollSeq) ocrPolling.value = false; }
  }
  async function uploadAndRegister() {
    if (running || busy.value || result.value) return;
    if (registration) { await retryRegistration(); return; }
    if (!inputValid(true) || !dependency()) return;
    running = true; const token = ++operation;
    const attemptLibraryId = toValue(library)!.id;
    try {
      if (checkedInput !== JSON.stringify(resourceDraftInput(draft)) && !await check(token)) return;
      if (token !== operation) return;
      if (duplicates.value.length && (!draft.overrideDuplicate || !draft.duplicateNote.trim())) {
        errors.value = { duplicateNote: draft.overrideDuplicate ? '请填写仍上传的理由' : '请先核对已有资料，再确认仍上传' };
        message.value = errors.value.duplicateNote; stage.value = 'duplicate'; return;
      }
      if (!dependency(attemptLibraryId)) return;
      const input = resourceDraftInput(draft), file = draft.file!;
      const overrideDuplicate = draft.overrideDuplicate, duplicateNote = draft.duplicateNote.trim();
      stage.value = 'uploading'; progress.value = 0;
      const upload = await client.uploadCourseFile(input.courseId, file, value => { if (token === operation) progress.value = Math.max(0, Math.min(100, value)); });
      if (token !== operation) return;
      uploadedRef.value = courseUploadRef(upload); progress.value = 100;
      idempotencyKey.value = globalThis.crypto?.randomUUID?.() ?? `course-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      registrationLibraryId = attemptLibraryId;
      registrationContext.value = { libraryId: attemptLibraryId, courseId: input.courseId };
      registration = { ...input, upload: { ...uploadedRef.value }, idempotencyKey: idempotencyKey.value, overrideDuplicate, duplicateNote };
      await register(token);
    } catch (error) { if (token === operation) fail(error); }
    finally { if (token === operation) running = false; }
  }
  async function retryRegistration() {
    if (running || busy.value || result.value || !registration) return;
    if (duplicateReviewRequired.value || ocrReviewRequired.value) {
      if (!dependency(registrationLibraryId)) return;
      if (!draft.overrideDuplicate || !draft.duplicateNote.trim()) {
        errors.value = { duplicateNote: draft.overrideDuplicate ? '请填写仍登记的理由' : '请先确认仍登记，并填写理由' };
        message.value = errors.value.duplicateNote; stage.value = 'duplicate-review'; return;
      }
      registration = { ...registration, overrideDuplicate: true, duplicateNote: draft.duplicateNote.trim() };
    }
    running = true; const token = ++operation;
    try { await register(token); } finally { if (token === operation) running = false; }
  }
  function cancelOperation() {
    if (stage.value === 'registering') { message.value = '登记请求已发出，正在确认结果，请勿重复提交。'; return false; }
    if (creating.value || result.value) return false;
    ++operation; running = false; progress.value = 0;
    errors.value = {}; errorCode.value = null; stage.value = 'editing';
    if (uploadedRef.value || registration) {
      // 死锁恢复：上传成功但登记失败/中断时，旧逻辑永远冻结（只能刷新页面）。
      // 丢弃未确认的上传与登记上下文（私有文件不会公开、不会登记），保留已填写的
      // 资料信息，允许改选课程后重新上传。库绑定按当前草稿课程重算，避免误报
      // “资料库上下文已变化”。
      registration = null; registrationLibraryId = ''; registrationContext.value = null;
      selectedLibraryId.value = toValue(authorizedCourses).find(course => course.id === draft.courseId)?.libraryId ?? '';
      reselectionRequired.value = false; uploadedRef.value = null; idempotencyKey.value = '';
      checkedInput = ''; duplicates.value = []; draft.overrideDuplicate = false; draft.duplicateNote = '';
      duplicateReviewRequired.value = false; ocrReviewRequired.value = false; ocrState.value = null; ocrPolling.value = false; ++pollSeq;
      message.value = '已放弃本次流程：未登记的上传不会生效，私有文件不会公开。请检查资料信息后重新上传。';
    } else {
      message.value = '已停止本次流程。上传请求可能仍在传输，迟到结果不会登记，私有文件不会公开。';
    }
    return true;
  }
  function resetAfterSuccess() {
    if (!result.value || busy.value) return false;
    ++operation; running = false; registration = null; registrationLibraryId = ''; registrationContext.value = null; selectedLibraryId.value = ''; reselectionRequired.value = false; uploadedRef.value = null; idempotencyKey.value = ''; result.value = null; checkedInput = ''; duplicates.value = []; duplicateReviewRequired.value = false; ocrReviewRequired.value = false; ocrState.value = null; ocrPolling.value = false; errors.value = {}; message.value = ''; errorCode.value = null; progress.value = 0; stage.value = 'editing'; Object.assign(draft, emptyDraft()); return true;
  }
  async function createCourse(grade: Grade, name: string): Promise<Course | null> {
    const current = toValue(library);
    if (busy.value || running || frozen.value || !current?.enabled) return null;
    if (!name.normalize('NFKC').trim()) { errors.value = { newCourseName: '请填写课程名' }; return null; }
    creating.value = true;
    try {
      const course = await client.createCourse(current.id, { grade, name: name.normalize('NFKC').trim() });
      if (toValue(library)?.id !== current.id || course.libraryId !== current.id) { assertCourseContext(current.id); return null; }
      draft.courseId = course.id; selectedLibraryId.value = course.libraryId; reselectionRequired.value = false; return course;
    }
    catch (error) { fail(error); if (courseFormError(error).code === 'CONFLICT') message.value += ' 请核对并改选已有课程。'; return null; }
    finally { creating.value = false; }
  }
  async function createTeacher(name: string): Promise<Teacher | null> {
    const current = toValue(library);
    if (busy.value || running || frozen.value || !current?.enabled) return null;
    if (!name.trim()) { errors.value = { newTeacherName: '请填写教师姓名' }; return null; }
    creating.value = true;
    try { const teacher = await client.createTeacher(current.id, { name: name.trim() }); draft.teacherId = teacher.id; return teacher; }
    catch (error) { fail(error); if (courseFormError(error).code === 'CONFLICT') message.value += ' 请核对并选择已有教师。'; return null; }
    finally { creating.value = false; }
  }
  return { draft, errors, stage, uploadedRef, idempotencyKey, result, duplicates, duplicateReviewRequired, ocrReviewRequired, ocrState, ocrPolling, message, errorCode, progress, busy, frozen, fileReady, contextNotice, registrationContext, selectCourse, precheck, uploadAndRegister, retryRegistration, cancelOperation, resetAfterSuccess, createCourse, createTeacher };
}
