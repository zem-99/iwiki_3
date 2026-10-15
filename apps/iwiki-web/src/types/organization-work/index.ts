export type OrganizationSection = 'plans' | 'methods' | 'notices' | 'media';
export interface OrganizationFile { id:string; name:string; type:string; size:number; sha256:string; previewable:boolean }
export interface OrganizationCatalog { activityTypes:string[]; hosts:{id:string;name:string;departments:{id:string;name:string}[]}[]; methodTypes:{id:string;name:string}[] }
export interface OrganizationItem { id:string; section:OrganizationSection; title:string; body:string; activityType:string|null; hostId:string|null; departmentId:string|null; methodTypeId:string|null; activityId:string|null; activityDate:string|null; files:OrganizationFile[]; packageFile:OrganizationFile|null; authorName:string; createdAt:string; updatedAt:string; version:number }
export interface OrganizationActivity { id:string; name:string; description:string; activityType:string; hostId:string; departmentId:string|null; activityDate:string; version:number; coverFile:OrganizationFile|null }
export interface OrganizationActivityDetail extends OrganizationActivity { items:OrganizationItem[] }
export interface OrganizationLeader { id:string;hostId:string;departmentId:string;year:number;name:string }
export interface OrganizationMember { id:string;name:string;oauthId?:string;enabled:boolean }
export interface OrganizationAccessRequest { id:string;userId:string;userName:string;message:string;status:'pending'|'approved'|'rejected';createdAt:string;decidedAt:string|null;decidedBy?:string|null }
export interface OrganizationQuery { section:OrganizationSection; browse:'type'|'host'; activityType?:string; hostId?:string; departmentId?:string; methodTypeId?:string; year?:string; itemId?:string; activityId?:string; leaders?:string }
export interface OrganizationItemInput { section:OrganizationSection; title:string; body:string; activityType:string|null; hostId:string|null; departmentId:string|null; methodTypeId:string|null; activityId:string|null; activityDate:string|null; fileIds:string[]; packageFileId:string|null; expectedVersion?:number }
export interface OrganizationActivityInput { name:string; description:string; activityType:string; hostId:string; departmentId:string|null; activityDate:string; expectedVersion?:number }
export interface OrganizationClient {
 access(signal?:AbortSignal):Promise<{allowed:boolean;canManage:boolean}>;
 ownAccessRequest():Promise<OrganizationAccessRequest|null>;
 requestAccess(message:string):Promise<OrganizationAccessRequest>;
 accessRequests():Promise<OrganizationAccessRequest[]>;
 decideAccessRequest(id:string,decision:'approve'|'reject'):Promise<OrganizationAccessRequest>;
 catalog(signal?:AbortSignal):Promise<OrganizationCatalog>;
 items(query:Partial<OrganizationQuery>,signal?:AbortSignal):Promise<OrganizationItem[]>;
 item(id:string,signal?:AbortSignal):Promise<OrganizationItem>;
 saveItem(input:OrganizationItemInput,id?:string):Promise<OrganizationItem>;
 deleteItem(id:string,version:number):Promise<{ok:true}>;
 activities(query:Partial<OrganizationQuery>,signal?:AbortSignal):Promise<OrganizationActivity[]>;
 activity(id:string,signal?:AbortSignal):Promise<OrganizationActivityDetail>;
 saveActivity(input:OrganizationActivityInput,id?:string):Promise<OrganizationActivity>;
 leaders(query:Partial<OrganizationQuery>,signal?:AbortSignal):Promise<OrganizationLeader[]>;
 saveLeader(input:{hostId:string;departmentId:string;year:number;name:string}):Promise<OrganizationLeader>;
 deleteLeader(id:string):Promise<{ok:true}>;
 createMethodType(name:string):Promise<{id:string;name:string}>;
 upload(file:File):Promise<OrganizationFile>;
 file(id:string,kind?:'original'|'preview'|'cover',signal?:AbortSignal):Promise<Blob>;
 members():Promise<OrganizationMember[]>;
 certify(id:string,enabled:boolean):Promise<OrganizationMember>;
}
