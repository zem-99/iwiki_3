import type {CourseLesson,Resource,ResourceKind,Semester} from '@/types/course-resources';
export type ScheduleGroup={week:number|null;introduction:string;lessonDate:string|null;resources:Resource[];version:number};
export function scheduleGroups(resources:Resource[],lessons:CourseLesson[],year:number,semester:Semester,q:string,kind:ResourceKind|''):ScheduleGroup[]{
 const terms=q.normalize('NFKC').toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
 const selected=resources.filter(r=>r.year===year&&r.semester===semester&&(!kind||r.kind===kind)&&terms.every(t=>`${r.title} ${r.originalName} ${r.note}`.normalize('NFKC').toLocaleLowerCase().includes(t)));
 const weeks=new Set<number|null>(selected.map(r=>r.week??null));
 if(!terms.length&&!kind){for(let i=1;i<=16;i++)weeks.add(i);for(const l of lessons)if(l.year===year&&l.semester===semester)weeks.add(l.week);}
 return [...weeks].sort((a,b)=>(a??99)-(b??99)).map(week=>{
  const lesson=lessons.find(l=>l.year===year&&l.semester===semester&&l.week===week);
  const items=selected.filter(r=>(r.week??null)===week).sort((a,b)=>(a.sequence??999)-(b.sequence??999)||a.title.localeCompare(b.title,'zh'));
  return {week,introduction:lesson?.introduction??'',lessonDate:lesson?.lessonDate??items.find(r=>r.lessonDate)?.lessonDate??null,version:lesson?.version??0,resources:items};
 });
}
