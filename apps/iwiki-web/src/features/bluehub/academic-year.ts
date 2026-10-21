/** 学年为当年 9 月 1 日（含）至次年 9 月 1 日（不含）。不推测缺失日期。 */
export function academicYearForDate(date: string): number | null {
  if (typeof date !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(date);
  if (!match) return null;
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
  const value = new Date(Date.UTC(year, month - 1, day));
  if (year < 100 || month < 1 || month > 12 || day < 1 || value.getUTCFullYear() !== year
    || value.getUTCMonth() !== month - 1 || value.getUTCDate() !== day || !Number.isFinite(Date.parse(date))) return null;
  return month >= 9 ? year : year - 1;
}
export function academicYearLabel(year: number): string {
  return Number.isInteger(year) && year >= 100 && year < 9999 ? `${year}–${year + 1} 学年` : '日期待补';
}
export function academicYearRange(year: number): { periodStart: string; periodEnd: string } {
  if (!Number.isInteger(year) || year < 100 || year >= 9999) throw new RangeError('无效学年');
  return { periodStart: `${String(year).padStart(4, '0')}-09-01`, periodEnd: `${String(year + 1).padStart(4, '0')}-09-01` };
}

/** Keep explicitly known historical years even when outside the usual choice range. */
export function academicYearOptions(extraYears: readonly (number | null | undefined)[] = []): number[] {
  const current=academicYearForDate(new Date().toISOString()) ?? new Date().getFullYear();
  return [...new Set([...Array.from({length:Math.max(12,current-1998)},(_,index)=>current+1-index),...extraYears.filter((year):year is number=>Number.isInteger(year) && Number(year)>=1900 && Number(year)<9999)])].sort((a,b)=>b-a);
}
