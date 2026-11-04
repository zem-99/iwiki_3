export type { PlazaQuery, PlazaResult, PlazaResource } from '../../../iwiki-api/src/services/course-resources/contracts';
import type { PlazaQuery, PlazaResult } from '../../../iwiki-api/src/services/course-resources/contracts';
// This dependency contains pure DTOs/enums only: no Node, DB, or service imports.
export { GRADES, SEMESTERS, RESOURCE_KINDS } from '../../../iwiki-api/src/services/course-resources/contracts';
export type { Grade, Semester, ResourceKind, Actor, Course, Teacher, UploadRef, Resource,
  ResourceInput, RegisterInput, RegisterResult, ModuleErrorCode, ModuleError, CourseRow,
  ResourceRow, CoursePatch, ResourcePatch, CourseSearchResult, LibraryConfig, LibraryDto,
  CourseDetail, CourseContext, ResourceReport, HistorySummary } from '../../../iwiki-api/src/services/course-resources/contracts';
import type { Grade, Course, Teacher, CourseDetail, LibraryDto, CourseSearchResult,
  ResourceInput, Resource, RegisterInput, RegisterResult, CoursePatch, ResourcePatch, CourseContext, ResourceReport, HistorySummary, LibraryConfig } from '../../../iwiki-api/src/services/course-resources/contracts';

export type CourseUploadReceipt = { filename: string; name: string; type: string; size: number };
export type CourseFileResponse = { blob: Blob; downloadName: string };
// Structural method contracts for injection; T4 implements these on the existing api.
export type CourseApiMethods = {
  listCourseResources(libraryId: string, options?: PlazaQuery): Promise<PlazaResult>;
  uploadCourseFile(courseId: string, file: File, onProgress?: (percent: number) => void): Promise<CourseUploadReceipt>;
  getCourseContext(spaceId: string, pageId?: string): Promise<CourseContext>;
  updateCourseLibrary(libraryId: string, input: Pick<LibraryConfig, 'rootSpaceId'|'gradeSpaceIds'|'enabled'|'maintainerIds'> & {expectedVersion:number;attachmentMode?:LibraryConfig['attachmentMode']}): Promise<LibraryDto>;
  listCourseTeachers(libraryId: string,q?:string): Promise<Teacher[]>;
  createCourseTeacher(libraryId:string,input:{name:string;pageId?:string|null}): Promise<Teacher>;
  precheckCourseResource(input:ResourceInput): Promise<{duplicates:Resource[]}>;
  registerCourseResource(input:RegisterInput): Promise<RegisterResult>;
  updateCourseResource(resourceId:string,input:ResourcePatch & {expectedVersion:number}): Promise<Resource & {indexSync:'synced'|'pending'}>;
  reportCourseResource(resourceId:string,reason:string): Promise<{reportId:string;status:'open'}>;
  getCourseReports(resourceId:string): Promise<ResourceReport[]>;
  processCourseReport(reportId:string,status:'resolved'|'dismissed'): Promise<ResourceReport>;
  removeCourseResource(resourceId:string,input:{expectedVersion:number;reason:string}): Promise<{status:'removed';indexSync:'synced'|'pending'}>;
  getCourseHistory(entityType:'course'|'resource',entityId:string): Promise<HistorySummary[]>;
  restoreCourseMetadata(entityType:'course'|'resource',entityId:string,input:{targetVersion:number;expectedVersion:number}): Promise<(Course|Resource)&{indexSync:'synced'|'pending'}>;
  retryCourseSync(courseId:string): Promise<{indexSync:'synced'|'pending'}>;
  getCourseLibrary(libraryId: string): Promise<LibraryDto>;
  listCourses(libraryId: string, grade?: Grade): Promise<Course[]>;
  getCourse(courseId: string): Promise<CourseDetail>;
  listTeachers(libraryId: string, q?: string): Promise<Teacher[]>;
  searchCourseLibrary(libraryId: string, q: string, grade?: string): Promise<CourseSearchResult>;
  createCourse(libraryId: string, input: { grade: Grade; name: string; introduction?: string; coverUrl?: string | null }): Promise<Course>;
  createTeacher(libraryId: string, input: { name: string; pageId?: string | null }): Promise<Teacher>;
  precheckResource(input: ResourceInput): Promise<{ duplicates: Resource[] }>;
  registerResource(input: RegisterInput): Promise<RegisterResult>;
  updateCourse(courseId: string, input: CoursePatch & { expectedVersion: number }): Promise<Course & { indexSync: 'synced' | 'pending' }>;
  updateResource(resourceId: string, input: ResourcePatch & { expectedVersion: number }): Promise<Resource & { indexSync: 'synced' | 'pending' }>;
  reportResource(resourceId: string, reason: string): Promise<{ reportId: string; status: 'open' }>;
  syncCourse(courseId: string): Promise<{ indexSync: 'synced' | 'pending' }>;
  requestCourseFile(resourceId: string, signal: AbortSignal): Promise<CourseFileResponse>;
  requestCourseZip(resourceIds: string[], signal: AbortSignal): Promise<CourseFileResponse>;
  getUploadOcrStatus(courseId: string, filename: string): Promise<OcrCoverageState>;
};
export type OcrCoverageState = 'ok' | 'pending' | 'failed' | 'unavailable' | 'none';
export type CourseClient = Pick<CourseApiMethods, 'getCourseLibrary' | 'listCourses' | 'getCourse' | 'listTeachers' | 'searchCourseLibrary'>;
export type ContributionClient = Pick<CourseApiMethods, 'createCourse' | 'createTeacher' | 'precheckResource' | 'registerResource' | 'updateCourse' | 'updateResource' | 'reportResource' | 'syncCourse' | 'uploadCourseFile' | 'getUploadOcrStatus'>;
export type DownloadClient = Pick<CourseApiMethods, 'requestCourseFile' | 'requestCourseZip'>;

export type { CourseIdentity,CourseGrant,CourseApplication,CourseLesson,CourseMessage,CourseProfile,CourseRole,CourseCategory } from '../../../iwiki-api/src/services/course-resources/contracts';
import type { CourseProfile,CourseIdentity,CourseApplication,CourseLesson } from '../../../iwiki-api/src/services/course-resources/contracts';
export type CourseProfileClient = {
  deletePage?(pageId:string):Promise<unknown>;
  getCourseProfile(libraryId:string):Promise<CourseProfile>;
  applyCourseRole(libraryId:string,input:Record<string,unknown>):Promise<CourseApplication>;
  reviewCourseApplication(id:string,input:{status:'approved'|'rejected';expectedVersion:number;reason?:string}):Promise<CourseApplication>;
  revokeCourseGrant(id:string):Promise<{revoked:boolean}>;
  switchCourseRole(libraryId:string,input:{target:string;courseId?:string}):Promise<CourseIdentity>;
  saveMyCourse(courseId:string,saved:boolean):Promise<{saved:boolean}>;
  readCourseMessages(libraryId:string):Promise<{read:boolean}>;
  getCourseLessons(courseId:string):Promise<CourseLesson[]>;
  saveCourseLesson(courseId:string,input:Omit<CourseLesson,'courseId'|'version'>&{expectedVersion:number}):Promise<CourseLesson>;
};
