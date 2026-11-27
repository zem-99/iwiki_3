import { apiUrl } from '@/config/api-base';
import type { OrganizationClient, OrganizationQuery } from '@/types/organization-work';
export class OrganizationApiError extends Error { constructor(message:string,public status:number){super(message);this.name='OrganizationApiError';} }
async function request(path:string,options:RequestInit={}) {
 const headers=new Headers(options.headers);const token=localStorage.getItem('iwiki-token');if(token)headers.set('Authorization',`Bearer ${token}`);
 if(typeof options.body==='string')headers.set('Content-Type','application/json');
 const response=await fetch(apiUrl(`/organization-work${path}`),{...options,headers});
 if(!response.ok){const data=await response.json().catch(()=>null);throw new OrganizationApiError(data?.error||`请求失败 (${response.status})`,response.status);}
 return response;
}
async function json<T>(path:string,options:RequestInit={}):Promise<T>{return (await request(path,options)).json();}
const id=encodeURIComponent;
function filters(q:Partial<OrganizationQuery>,keys:readonly (keyof OrganizationQuery)[]=['section','activityType','hostId','departmentId','methodTypeId','year']){const params=new URLSearchParams();for(const key of keys)if(q[key])params.set(key,q[key]!);return params.toString();}
export const organizationApi:OrganizationClient={
 access:signal=>json('/access',{signal}),catalog:signal=>json('/catalog',{signal}),
 ownAccessRequest:()=>json('/access-request'),
 requestAccess:message=>json('/access-request',{method:'POST',body:JSON.stringify({message})}),
 accessRequests:()=>json('/access-requests'),
 decideAccessRequest:(value,decision)=>json(`/access-requests/${id(value)}/${decision}`,{method:'POST',body:'{}'}),
 items:(q,signal)=>json(`/items?${filters(q)}`,{signal}),item:(value,signal)=>json(`/items/${id(value)}`,{signal}),
 saveItem:(input,value)=>json(value?`/items/${id(value)}`:'/items',{method:value?'PUT':'POST',body:JSON.stringify(input)}),
 deleteItem:(value,version)=>json(`/items/${id(value)}?expectedVersion=${version}`,{method:'DELETE'}),
 activities:(q,signal)=>json(`/activities?${filters(q,['activityType','hostId','departmentId','year'])}`,{signal}),activity:(value,signal)=>json(`/activities/${id(value)}`,{signal}),
 saveActivity:(input,value)=>json(value?`/activities/${id(value)}`:'/activities',{method:value?'PUT':'POST',body:JSON.stringify(input)}),
 leaders:(q,signal)=>json(`/leaders?${filters(q,['hostId','departmentId'])}`,{signal}),saveLeader:input=>json('/leaders',{method:'POST',body:JSON.stringify(input)}),deleteLeader:value=>json(`/leaders/${id(value)}`,{method:'DELETE'}),
 createMethodType:name=>json('/method-types',{method:'POST',body:JSON.stringify({name})}),
 upload:file=>json('/uploads',{method:'POST',body:file,headers:{'Content-Type':file.type||'application/octet-stream','X-Filename':encodeURIComponent(file.name)}}),
 file:async(value,kind='original',signal)=>(await request(`/files/${id(value)}${kind==='original'?'':`/${kind}`}`,{signal})).blob(),
 members:()=>json('/members'),certify:(value,enabled)=>json(`/members/${id(value)}`,{method:'PUT',body:JSON.stringify({enabled})}),
};
