import { nanoid } from 'nanoid';
import type { FormQuestion } from './contracts.js';

export const FORM_TEMPLATES = [
  { id: 'blank', name: '空白表单', description: '从零开始创建，自由添加题目' },
  { id: 'survey', name: '调查问卷模板', description: '满意度、意见建议与信息收集' },
  { id: 'registration', name: '报名申请模板', description: '姓名、学号、年级与申请理由' },
  { id: 'approval', name: '流程审批模板', description: '申请信息、材料与顺序审批' },
  { id: 'quiz', name: '课程测试模板', description: '无自动判分' },
] as const;

export type FormTemplateId = typeof FORM_TEMPLATES[number]['id'];

export function templateQuestions(template: string): FormQuestion[] {
  const question = (type: FormQuestion['type'], title: string, extra: Partial<FormQuestion> = {}): FormQuestion => ({ id: nanoid(10), type, title, description: '', required: false, options: [], ...extra });
  if (template === 'survey') return [
    question('single', '你的总体满意度如何？', { required: true, options: ['非常满意', '满意', '一般', '不满意'] }),
    question('rating', '请为本次体验评分', { required: true }),
    question('multiple', '哪些方面值得保留？', { options: ['内容质量', '组织安排', '参与体验', '其他'] }),
    question('textarea', '你还有哪些意见或建议？', { maxLength: 2000 }),
  ];
  if (template === 'registration') return [
    question('text', '姓名', { required: true, maxLength: 50 }),
    question('text', '学号', { required: true, maxLength: 30 }),
    question('text', '年级', { required: true, maxLength: 30 }),
    question('single', '意向方向', { options: ['方向一', '方向二', '服从安排'] }),
    question('textarea', '申请理由', { required: true, maxLength: 2000 }),
  ];
  if (template === 'approval') return [
    question('text', '姓名', { required: true, maxLength: 50 }),
    question('text', '学号', { required: true, maxLength: 30 }),
    question('text', '申请事项', { required: true, maxLength: 200 }),
    question('textarea', '申请说明', { required: true, maxLength: 2000 }),
    question('date', '期望办理日期', { required: true }),
    question('file', '证明材料', { maxFiles: 3, maxSizeMb: 10 }),
  ];
  if (template === 'quiz') return [
    question('single', '单选题', { required: true, options: ['选项 A', '选项 B', '选项 C', '选项 D'] }),
    question('multiple', '多选题', { options: ['选项 A', '选项 B', '选项 C', '选项 D'] }),
    question('textarea', '简答题', { maxLength: 2000 }),
  ];
  return [];
}

export function templateMode(template: string): 'collect' | 'manage' | 'approval' {
  if (template === 'approval') return 'approval';
  if (template === 'registration') return 'manage';
  return 'collect';
}
