// Pure shared DTO contract: no database, Node or host implementation imports.
// `CourseHostScope` 只有 `import type`（见 host-scope.ts），运行时不留依赖。
import type { CourseHostScope } from './host-scope.js';
export const GRADES = ['大一', '大二', '大三', '大四', '其他'] as const;
export const SEMESTERS = ['春', '秋', '其他'] as const;
export const RESOURCE_KINDS = ['课件', '真题', '其他'] as const;
export type Grade = typeof GRADES[number];
export type Semester = typeof SEMESTERS[number];
export type ResourceKind = typeof RESOURCE_KINDS[number];
export type Actor = { userId: string };
export const COURSE_CATEGORIES = ['专必', '专选', '公必', '其他'] as const;
export type CourseCategory = typeof COURSE_CATEGORIES[number];
export type CourseRole = 'teacher' | 'assistant' | 'member';
export type CourseGrant = {id:string;userId:string;libraryId:string;role:'teacher'|'assistant';realName:string;courseId:string|null;teacherName:string;expiresAt:string|null;revokedAt:string|null};
export type CourseIdentity = {role:CourseRole;grants:CourseGrant[];testAccount:boolean;testTarget:CourseRole|'clear';testCourseId:string|null};
export type CourseApplication = {id:string;userId:string;libraryId:string;role:'teacher'|'assistant';realName:string;courseName:string;teacherName:string;grade:Grade;category:CourseCategory;status:'pending'|'approved'|'rejected';reason:string;createdAt:string;reviewedAt:string|null;version:number};
export type CourseLesson = {courseId:string;year:number;semester:Semester;week:number;introduction:string;lessonDate:string|null;version:number};
export type CourseMessage = {id:string;title:string;pageId:string|null;createdAt:string;readAt:string|null};
export type CourseProfile = {identity:CourseIdentity;user:{id:string;name:string;avatarUrl:string|null};applications:CourseApplication[];pending:CourseApplication[];assistants:CourseGrant[];courses:Course[];savedCourseIds:string[];uploads:Resource[];downloads:Resource[];comments:Array<{id:string;content:string;pageId:string;createdAt:string;title:string}>;messages:CourseMessage[]};
export type Course = {
  id: string; libraryId: string; indexPageId: string; name: string;
  grade: Grade; introduction: string; coverUrl: string | null;
  teacherIds: string[]; version: number; category?: CourseCategory; teacherNames?:string[];resourceCount?:number;updatedAt?:string|null;
};
export type Teacher = { id: string; libraryId: string; name: string; pageId: string | null };
export type UploadRef = { filename: string; originalName: string; mime: string };
export type ResourceInput = {
  courseId: string; teacherId: string | null; year: number; semester: Semester;
  kind: ResourceKind; title: string; sequence: number | null; note: string; week?:number|null; lessonDate?:string|null;
};
export type Resource = ResourceInput & {
  id: string; pageId: string; originalName: string; mime: string; sizeBytes: number;
  downloadName: string; contributorId: string; createdAt: string;
  version: number; status: 'active' | 'removed';
};
export type CourseRow = Course & { normalizedName: string };
export type ResourceRow = Resource & { filename: string; duplicateKey: string };
export type RegisterInput = ResourceInput & {
  upload: UploadRef; idempotencyKey: string; overrideDuplicate: boolean; duplicateNote: string;
};
export type RegisterResult = { resource: Resource; indexSync: 'synced' | 'pending'; replayed: boolean };
export type ModuleErrorCode = 'VALIDATION' | 'NOT_FOUND' | 'FORBIDDEN' | 'CONFLICT'
  | 'DUPLICATE_REVIEW_REQUIRED' | 'OCR_REVIEW_REQUIRED' | 'RATE_LIMITED' | 'LIMIT_EXCEEDED'
  | 'FILE_UNAVAILABLE' | 'PLATFORM_DEPENDENCY' | 'INDEX_PENDING' | 'INTERNAL';
/** OCR 对该文件相似性评估的覆盖状态；pending/failed/unavailable 均不得伪装成“相似度低于 90%”。 */
export type OcrCoverageState = 'ok' | 'pending' | 'failed' | 'unavailable' | 'none';
export type ModuleError = {
  code: ModuleErrorCode; message: string; fieldErrors?: Record<string, string>; retryAfterSeconds?: number;
};
export type CoursePatch = Partial<Pick<Course, 'name' | 'grade' | 'introduction' | 'coverUrl' | 'teacherIds' | 'category'>>;
export type ResourcePatch = Partial<Pick<ResourceInput, 'teacherId' | 'year' | 'semester' | 'kind' | 'title' | 'sequence' | 'note' | 'week' | 'lessonDate'>> & { upload?: UploadRef };
export type CourseSearchResult = { courses: Course[]; resources: Array<Resource & { courseName: string; indexPageId: string }> };
export type LibraryConfig = {
  id: string; rootSpaceId: string; gradeSpaceIds: Partial<Record<Grade, string>>;
  enabled: boolean; attachmentMode: 'blocked' | 'verified'; maintainerIds: string[]; version: number;
};
export type LibraryDto = Omit<LibraryConfig, 'maintainerIds'>;
export type CourseDetail = { course: Course; teachers: Teacher[]; resources: Resource[]; indexSync: 'synced' | 'pending'; canMaintain?: boolean;canUpload?:boolean;manageableResourceIds?:string[] };

// Backend-only transactional writer. Deliberately synchronous.
export interface RegistrationWriter {
  createDocument(input: { spaceId: string; title: string; markdown: string; purpose: 'course-index' | 'resource' }): { pageId: string; revision: number };
  assertLibrary(libraryId: string, action: 'view' | 'contribute' | 'maintain'): void;
  assertPage(pageId: string, action: 'view' | 'edit'): void;
  updateResourceTitle(resourceId: string, title: string): void;
  relocateCourseDocuments?(courseId: string, targetGrade: Grade): void;
}
export type { CourseHostScope };
export interface CourseHost {
  assertLibrary(actor: Actor, libraryId: string, action: 'view' | 'contribute' | 'maintain', scope?: CourseHostScope): Promise<void>;
  assertPage(actor: Actor, pageId: string, action: 'view' | 'edit', scope?: CourseHostScope): Promise<void>;
  createDocument(actor: Actor, input: { spaceId: string; title: string; markdown: string; purpose: 'course-index' | 'resource' }): Promise<{ pageId: string; revision: number }>;
  runRegistrationTransaction<T>(actor: Actor, fn: (writer: RegistrationWriter) => T): Promise<T>;
  writeIndex(input: { courseId: string; actor: Actor; expectedCourseVersion: number; expectedProjectionVersion: number }): Promise<{ revision: number }>;
  updateResourceTitle(actor: Actor, resourceId: string, title: string): Promise<void>;
}
export interface AttachmentPlatform {
  assessSimilarity?(actor:Actor,upload:UploadRef,context:{courseId:string}):Promise<{exact:boolean;similar:boolean;ocr:OcrCoverageState}>;
  ocrStatus?(actor:Actor,upload:UploadRef,context:{courseId:string}):Promise<OcrCoverageState>;
  resolveAuthorized(actor: Actor, resourceId: string): Promise<{ absolutePath: string; storageFilename?:string; sizeBytes: number; verifiedUploaderId: string | null }>;
  validateContribution(actor: Actor, upload: UploadRef, context: { courseId: string }): Promise<{ filename: string; sizeBytes: number; verifiedUploaderId: string | null }>;
}

export type CourseContext = { library: LibraryDto | null; courseId: string | null; kind: 'library' | 'course' | 'resource' | null; resourceId: string | null; canMaintain: boolean;identity?:CourseIdentity };
export type ResourceReport = { id: string; resourceId: string; actorId: string; reason: string; status: 'open' | 'resolved' | 'dismissed'; createdAt: string; processedBy: string | null; processedAt: string | null };
export type HistorySummary = { id: string; entityType: 'course' | 'resource'; entityId: string; version: number; actorId: string; createdAt: string };

export type PlazaQuery = { q?: string; grade?: Grade | ''; kind?: ResourceKind | ''; limit?: number; offset?: number };
export type PlazaResource = Resource & { courseName: string; indexPageId: string; grade: Grade };
export type PlazaResult = { resources: PlazaResource[]; total: number };
