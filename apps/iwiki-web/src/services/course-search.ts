import type {CourseApiMethods} from '@/types/course-resources';
export type CourseSearchPage = {id:string;spaceId:string;title:string;content:string};
export async function searchCoursePages(client:Pick<CourseApiMethods,'getCourseContext'|'searchCourseLibrary'>,rootSpaceId:string,spaceId:string,q:string):Promise<CourseSearchPage[]>{
 const {library}=await client.getCourseContext(rootSpaceId);
 if(!library)return [];
 const grade=Object.entries(library.gradeSpaceIds).find(([,id])=>id===spaceId)?.[0];
 const result=await client.searchCourseLibrary(library.id,q,grade);
 const courses=new Map(result.courses.map(c=>[c.id,c]));
 const hits:CourseSearchPage[]=result.courses.flatMap(c=>{
  const id=library.gradeSpaceIds[c.grade];return id?[{id:c.indexPageId,spaceId:id,title:c.name,content:''}]:[];
 });
 for(const r of result.resources){
  const course=courses.get(r.courseId),id=course&&library.gradeSpaceIds[course.grade];
  if(id)hits.push({id:r.pageId,spaceId:id,title:r.title,content:r.note});
 }
 return hits;
}
