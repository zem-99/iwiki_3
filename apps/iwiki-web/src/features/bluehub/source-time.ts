import type { SourceChronology } from './types';
import { academicYearForDate, academicYearLabel } from './academic-year';

export function sourceTimeLabel(item: SourceChronology): string {
  return item.sourceDateLabel || item.sourceDate || (item.sourceAcademicYear != null ? academicYearLabel(item.sourceAcademicYear) : item.sourceCalendarYear != null ? `${item.sourceCalendarYear}年（月份未标注）` : '未标年份');
}
function sourceSortKey(item: SourceChronology): string {
  if(item.sourceDate) return item.sourceDate;
  if(item.sourceCalendarYear != null) {
    const month=item.sourceTimePrecision==='month' ? /(?:年|-)(\d{1,2})月?/.exec(item.sourceDateLabel || '')?.[1] : null;
    return `${item.sourceCalendarYear}-${month ? month.padStart(2,'0') : '00'}-00`;
  }
  return item.sourceAcademicYear != null ? `${item.sourceAcademicYear}-09-00` : '';
}
export function compareSourceTime(a: SourceChronology & {id: string}, b: SourceChronology & {id: string}): number {
  return sourceSortKey(b).localeCompare(sourceSortKey(a)) || a.id.localeCompare(b.id);
}
export function groupSourceTimes<T extends SourceChronology & {id:string}>(items: T[]): {key:string;label:string;items:T[]}[] {
  const groups=new Map<string,{key:string;label:string;items:T[];order:number}>();
  for(const item of [...items].sort(compareSourceTime)) {
    const year=item.sourceAcademicYear ?? (item.sourceDate ? academicYearForDate(item.sourceDate) : null);
    const calendar=item.sourceCalendarYear;
    const key=year != null ? `academic:${year}` : calendar != null ? `year:${calendar}` : 'unknown';
    if(!groups.has(key)) groups.set(key,{key,label:year != null ? academicYearLabel(year) : calendar != null ? `${calendar} 年资料（月份未标注）` : '未标年份',items:[],order:year != null ? year*2+1 : calendar != null ? calendar*2 : -1});
    groups.get(key)!.items.push(item);
  }
  return [...groups.values()].sort((a,b)=>b.order-a.order);
}
