import type { Rating, Role } from './types';

export interface EvaluationReportFilter {
  periodStart: string;
  periodEnd: string;
  organizationId?: string;
  departmentId?: string;
}
export interface EvaluationReportRow {
  membershipId: string;
  userId: string;
  name: string;
  organizationId: string;
  organizationName: string;
  departmentId: string | null;
  departmentName: string;
  role: Role;
  startedAt: string;
  endedAt: string | null;
  evaluation: null | { id: string; periodStart: string; periodEnd: string; rating: Rating; comment: string; teacherName: string; updatedAt: string };
}
export interface EvaluationArchiveReportRow {
  personId: string;
  name: string;
  organizationName: string;
  departmentName: string;
  roleTitle: string;
  termLabel: string;
  ratings: Array<{ rating: Rating; teacherName: string; updatedAt: string }>;
}
export interface EvaluationReportPreview {
  periodStart: string;
  periodEnd: string;
  organizationId: string | null;
  organizationName: string;
  departmentId: string | null;
  departmentName: string;
  rows: EvaluationReportRow[];
  archives: EvaluationArchiveReportRow[];
  total: number;
  evaluated: number;
  missing: number;
}
export interface EvaluationReport extends EvaluationReportPreview { id: string; createdAt: string; teacherName: string }
export type EvaluationReportSummary = Omit<EvaluationReport, 'rows' | 'archives'>;
export interface EvaluationSemester { id: string; label: string; periodStart: string; periodEnd: string }

/** 上海日历：秋季 8 月至次年 1 月，春季 2 月至 7 月；不依赖浏览器所在时区。 */
export function evaluationSemesters(now = new Date()): EvaluationSemester[] {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit' }).formatToParts(now);
  let year = Number(parts.find(part => part.type === 'year')?.value);
  const month = Number(parts.find(part => part.type === 'month')?.value);
  let autumn = month >= 8 || month === 1;
  if (month === 1) year -= 1;
  return Array.from({ length: 16 }, () => {
    const periodStart = autumn ? `${year}-08-01` : `${year}-02-01`;
    const periodEnd = autumn ? `${year + 1}-01-31` : `${year}-07-31`;
    const label = autumn ? `${year}—${year + 1} 学年秋季学期` : `${year - 1}—${year} 学年春季学期`;
    const semester = { id: periodStart, label, periodStart, periodEnd };
    if (autumn) { autumn = false; } else { autumn = true; year -= 1; }
    return semester;
  });
}
export function validEvaluationPeriod(start: string, end: string): boolean {
  const valid = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
  return valid(start) && valid(end) && start <= end;
}
export function missingEvaluationLink(row: EvaluationReportRow, period: Pick<EvaluationReportFilter, 'periodStart' | 'periodEnd'>) {
  return { name: 'bluehub-person', params: { userId: row.userId }, query: { org: row.organizationId, membership: row.membershipId, evaluate: '1', periodStart: period.periodStart, periodEnd: period.periodEnd } };
}

/** 只创建认证请求返回的文件 URL，下载后释放。 */
export function saveEvaluationWorkbook(blob: Blob, suggestedName: string) {
  const safe = suggestedName.replace(/[\\/\u0000-\u001f]/g, '_');
  const filename = /\.xlsx$/i.test(safe) ? safe : `${safe || '教师评价汇总'}.xlsx`;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  try { anchor.click(); } finally { anchor.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
