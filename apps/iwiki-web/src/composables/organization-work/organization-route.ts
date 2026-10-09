import type {OrganizationCatalog,OrganizationQuery,OrganizationActivity} from '@/types/organization-work';
export const ORGANIZATION_SECTIONS=[{id:'plans',name:'策划案'},{id:'methods',name:'工作方法'},{id:'notices',name:'注意事项'},{id:'media',name:'影像记录'}] as const;
const single=(v:unknown)=>typeof v==='string'?v:undefined;
export function normalizeOrganizationQuery(input:Record<string,unknown>,catalog?:OrganizationCatalog):OrganizationQuery {
 const section=ORGANIZATION_SECTIONS.some(s=>s.id===input.section)?input.section as OrganizationQuery['section']:'plans';
 const q:OrganizationQuery={section,browse:input.browse==='host'?'host':'type'};
 if(section==='methods'){const method=single(input.methodTypeId);if(method&&(!catalog||catalog.methodTypes.some(t=>t.id===method)))q.methodTypeId=method;}
 else if(section!=='notices'){
 const activityType=single(input.activityType);if(activityType&&(!catalog||catalog.activityTypes.includes(activityType)))q.activityType=activityType;
 const hostId=single(input.hostId);const host=catalog?.hosts.find(h=>h.id===hostId);if(hostId&&(!catalog||host))q.hostId=hostId;
 const departmentId=single(input.departmentId);if(q.hostId&&departmentId&&(!catalog||host?.departments.some(d=>d.id===departmentId)))q.departmentId=departmentId;
 const year=single(input.year);if(year&&/^(19|20|21)\d{2}$/.test(year))q.year=year;
 if(input.leaders==='1'&&q.hostId&&q.departmentId)q.leaders='1';
 }
 const itemId=single(input.itemId);
 if(itemId&&itemId.length<=200)q.itemId=itemId;
 else{const activityId=single(input.activityId);if(activityId&&activityId.length<=200)q.activityId=activityId;}
 return q;
}
export function categorySelected(q:OrganizationQuery){return q.section==='notices'||(q.section==='methods'?!!q.methodTypeId:!!(q.activityType||q.hostId));}
export function activityTimeline(activities:OrganizationActivity[]){const groups=new Map<string,OrganizationActivity[]>();for(const activity of [...activities].sort((a,b)=>b.activityDate.localeCompare(a.activityDate))){const month=activity.activityDate.slice(0,7);groups.set(month,[...(groups.get(month)||[]),activity]);}return Array.from(groups,([month,activities])=>({month,activities}));}
