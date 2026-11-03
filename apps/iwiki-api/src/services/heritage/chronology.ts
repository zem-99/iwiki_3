/** Dates describe the source event, never its later collection/import. */
export interface SourceChronology {
  sourceDate: string | null;
  sourceDateLabel: string;
  sourceAcademicYear: number | null;
  sourceCalendarYear: number | null;
  sourceTimePrecision: 'day' | 'month' | 'academic_year' | 'year' | 'unknown';
  sourceTimeSource: 'correction' | 'activity' | 'entry' | 'term' | 'title' | 'unknown';
}
const unknownTime = (): SourceChronology => ({sourceDate:null,sourceDateLabel:'未标年份',sourceAcademicYear:null,sourceCalendarYear:null,sourceTimePrecision:'unknown',sourceTimeSource:'unknown'});
export function validSourceDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
}
function day(value: string, source: SourceChronology['sourceTimeSource'], label = value): SourceChronology {
  const year=Number(value.slice(0,4)),month=Number(value.slice(5,7));
  return {sourceDate:value,sourceDateLabel:label,sourceAcademicYear:month>=9?year:year-1,sourceCalendarYear:year,sourceTimePrecision:'day',sourceTimeSource:source};
}
function parseLabel(value: unknown, source: SourceChronology['sourceTimeSource']): SourceChronology | null {
  if(typeof value!=='string') return null;
  const range=/(\d{4})\s*[—–\-~至]\s*(\d{4})\s*学年/.exec(value);
  if(range && Number(range[2])===Number(range[1])+1) return {sourceDate:null,sourceDateLabel:`${range[1]}–${range[2]} 学年`,sourceAcademicYear:Number(range[1]),sourceCalendarYear:null,sourceTimePrecision:'academic_year',sourceTimeSource:source};
  const full=/(\d{4})\s*(?:年|[-/.])\s*(\d{1,2})\s*(?:月|[-/.])\s*(\d{1,2})(?:日|号)?/.exec(value);
  if(full){const date=`${full[1]}-${full[2].padStart(2,'0')}-${full[3].padStart(2,'0')}`; if(validSourceDate(date)) return day(date,source,source==='entry'?value:date);}
  const month=/(\d{4})\s*(?:年|[-/.])\s*(\d{1,2})(?:月|(?=\D|$))/.exec(value);
  if(month && Number(month[2])>=1 && Number(month[2])<=12){const year=Number(month[1]),m=Number(month[2]);return {sourceDate:null,sourceDateLabel:source==='entry'?value:`${year}年${m}月`,sourceAcademicYear:m>=9?year:year-1,sourceCalendarYear:year,sourceTimePrecision:'month',sourceTimeSource:source};}
  const season=/(\d{4})年\s*(春季|秋季|上学期|下学期)/.exec(value);
  if(season){const year=Number(season[1]);return {sourceDate:null,sourceDateLabel:season[0],sourceAcademicYear:['春季','下学期'].includes(season[2])?year-1:year,sourceCalendarYear:year,sourceTimePrecision:'academic_year',sourceTimeSource:source};}
  const year=/(?:^|\D)((?:19|20)\d{2})(?:年|(?=\D|$))/.exec(value);
  if(year) return {sourceDate:null,sourceDateLabel:`${year[1]}年（月份未标注）`,sourceAcademicYear:null,sourceCalendarYear:Number(year[1]),sourceTimePrecision:'year',sourceTimeSource:source};
  return null;
}
export function sourceChronology(input: {sourceDate?:unknown;sourceAcademicYear?:unknown;activityDate?:unknown;entries?:{date?:unknown;dateLabel?:unknown;termLabel?:unknown;contextLabel?:unknown}[];termLabel?:unknown;title?:unknown;fileName?:unknown;createdAt?:unknown}): SourceChronology {
  if(validSourceDate(input.sourceDate)) return day(input.sourceDate,'correction');
  if(Number.isInteger(input.sourceAcademicYear) && Number(input.sourceAcademicYear)>=1900 && Number(input.sourceAcademicYear)<9999){const year=Number(input.sourceAcademicYear);return {sourceDate:null,sourceDateLabel:`${year}–${year+1} 学年`,sourceAcademicYear:year,sourceCalendarYear:null,sourceTimePrecision:'academic_year',sourceTimeSource:'correction'};}
  if(validSourceDate(input.activityDate)) return day(input.activityDate,'activity');
  const entries=[...input.entries??[]].sort((a,b)=>String(b.date??'').localeCompare(String(a.date??'')));
  for(const entry of entries) if(validSourceDate(entry.date)) return day(entry.date,'entry',typeof entry.dateLabel==='string' && entry.dateLabel.trim()?entry.dateLabel:entry.date);
  const terms=[input.termLabel,...entries.flatMap(entry=>[entry.termLabel,entry.contextLabel])].map(label=>parseLabel(label,'term')).filter((time):time is SourceChronology=>time!==null);
  for(const entry of entries){
    const found=parseLabel(entry.dateLabel,'entry');
    if(found){
      // An explicit appointment term can classify a coarse calendar-year source
      // without inventing its missing month or changing its original precision.
      const term=terms.find(time=>time.sourceAcademicYear!==null && found.sourceCalendarYear!==null && [time.sourceAcademicYear,time.sourceAcademicYear+1].includes(found.sourceCalendarYear));
      return found.sourceTimePrecision==='year' && term ? {...found,sourceAcademicYear:term.sourceAcademicYear} : found;
    }
  }
  if(terms.length) return terms[0];
  for(const label of [input.title,input.fileName]){const found=parseLabel(label,'title');if(found) return found;}
  return unknownTime();
}
/** Newest known source first; the stable ID resolves partial-date ties. */
export function compareSourceChronology(a:SourceChronology & {id:string},b:SourceChronology & {id:string}):number {
  const key=(x:SourceChronology)=>x.sourceDate || (x.sourceCalendarYear ? `${x.sourceCalendarYear}-${x.sourceTimePrecision==='month'?(Number(/(?:年|-)(\d{1,2})月?/.exec(x.sourceDateLabel)?.[1]??0)).toString().padStart(2,'0'):'00'}-00` : x.sourceAcademicYear!==null?`${x.sourceAcademicYear}-09-00`:'');
  return key(b).localeCompare(key(a)) || a.id.localeCompare(b.id);
}
