import type { Experience, HeritageDocument, Member, Role } from './types';
export interface ReportOptions {
  memberId: string; from: string; to: string; selectedIds: string[];
  role: Role; currentMemberId: string; includePrivate?: boolean; position?: string; plan?: string;
}
export function selectReportExperiences(records: Experience[], options: ReportOptions): Experience[] {
  const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  if (!validDate(options.from) || !validDate(options.to) || options.from > options.to) throw new Error('请选择有效的起止日期，开始日期不能晚于结束日期。');
  const selected = new Set(options.selectedIds);
  const owner = options.role === 'student' && options.currentMemberId === options.memberId;
  return records.filter(record => record.memberId === options.memberId && selected.has(record.id) && record.date >= options.from && record.date <= options.to && (record.visibility === 'public' || (record.visibility === 'teacher' && (owner || options.role === 'teacher')) || (record.visibility === 'private' && owner && options.includePrivate === true))).sort((a,b)=>a.date.localeCompare(b.date));
}
export function generateReport(member: Member, records: Experience[], documents: HeritageDocument[], options: ReportOptions): string {
  if (!member.fictional) throw new Error('参考名单成员仅提供基础信息，不能生成未经核实的述职报告。');
  const selected = selectReportExperiences(records, {...options, memberId:member.id});
  if (!selected.length) throw new Error('请在日期范围内至少选择一条经历。');
  const documentIds = new Set(selected.flatMap(record=>record.documentIds));
  const owner = options.role === 'student' && options.currentMemberId === member.id;
  const attachments = documents.filter(doc=>documentIds.has(doc.id) && (doc.shared || owner || (options.role === 'teacher' && selected.some(record=>record.id===doc.experienceId && record.visibility!=='private'))));
  const position = options.position?.trim() || member.title;
  const heading = (text:string,body:string)=>`## ${text}\n\n${body}`;
  return [
    `# ${member.name} · 个人述职报告\n\n述职周期：${options.from} 至 ${options.to}`,
    heading('一、个人基本信息',`姓名：${member.name}\n院系：${member.college}\n校区：${member.campus}\n加入时间：${member.joined}`),
    heading('二、任职情况与工作概述',`述职岗位：${position}。\n本周期整理了 ${selected.length} 项工作记录，覆盖 ${[...new Set(selected.map(x=>x.kind))].join('、')}。以下内容均依据本次选定记录整理。`),
    heading('三、重点工作与个人贡献',selected.map((record,index)=>`### ${index+1}. ${record.title}\n\n时间：${record.date}｜承担角色：${record.role || position}\n\n${record.content}`).join('\n\n')),
    heading('四、主要成果与证明材料',selected.map(record=>`- ${record.title}：${record.result.trim() || '已完成工作记录，具体成果待补充。'}`).join('\n') + '\n\n' + (attachments.length?`关联 ${attachments.length} 份证明材料，详见附件目录。`:'本次选定经历暂无可导出的关联证明材料。')),
    heading('五、经验总结与个人反思',selected.map(record=>`- ${record.title}：${record.reflection.trim() || '后续复盘将补充具体经验与改进方向。'}`).join('\n')),
    heading('六、下一阶段工作计划',options.plan?.trim() || '围绕本周期已完成的工作，继续跟进成果落地；与协作成员完成一次复盘，整理职责、关键步骤和可复用资料，并在下一阶段记录中反馈改进结果。'),
    heading('七、附件目录',attachments.length?attachments.map((doc,index)=>`${index+1}. ${doc.title}（${doc.format}，${doc.date}）${doc.summary ? `：${doc.summary}`:''}`).join('\n'):'暂无关联附件。'),
  ].join('\n\n');
}
