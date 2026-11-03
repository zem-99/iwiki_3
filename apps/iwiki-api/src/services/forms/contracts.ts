export const QUESTION_TYPES = ['single', 'multiple', 'text', 'textarea', 'number', 'date', 'rating', 'file'] as const;
export type QuestionType = typeof QUESTION_TYPES[number];

export type FormQuestion = {
  id: string;
  type: QuestionType;
  title: string;
  description: string;
  required: boolean;
  options: string[];
  minSelections?: number;
  maxSelections?: number;
  maxLength?: number;
  min?: number;
  max?: number;
  maxFiles?: number;
  maxSizeMb?: number;
  allowedExtensions?: string[];
};

export type FormSettings = {
  successMessage: string;
  deadline: string | null;
  identityMode: 'anonymous' | 'identified';
  realNameQuestionId: string;
  studentIdQuestionId: string;
};

export type ApprovalNodeInput = { name: string; approverId: string };
export type AttachmentAnswer = { id: string; uploadToken: string; name?: string; size?: number; type?: string };
export type AnswerValue = string | number | string[] | AttachmentAnswer[] | null;
export type Answers = Record<string, AnswerValue>;

export class FormError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = 'FormError';
  }
}

export function fail(status: number, message: string): never {
  throw new FormError(status, message);
}

export function text(value: unknown, label: string, max = 200, required = true): string {
  if (typeof value !== 'string') fail(400, `${label}格式无效`);
  const result = value.trim();
  if (required && !result) fail(400, `请填写${label}`);
  if (result.length > max) fail(400, `${label}不能超过 ${max} 个字符`);
  return result;
}

export function optionalText(value: unknown, label: string, max = 200): string {
  if (value === undefined || value === null) return '';
  return text(value, label, max, false);
}

export function normalizeQuestions(input: unknown): FormQuestion[] {
  if (!Array.isArray(input) || input.length > 100) fail(400, '题目数量应为 0–100 道');
  const ids = new Set<string>();
  return input.map((raw, index) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail(400, `第 ${index + 1} 题格式无效`);
    const q = raw as Record<string, unknown>;
    const id = text(q.id, `第 ${index + 1} 题 ID`, 64);
    if (!/^[A-Za-z0-9_-]+$/.test(id) || ids.has(id)) fail(400, '题目 ID 重复或无效');
    ids.add(id);
    const type = q.type as QuestionType;
    if (!QUESTION_TYPES.includes(type)) fail(400, `第 ${index + 1} 题题型不支持`);
    const question: FormQuestion = {
      id,
      type,
      title: text(q.title, `第 ${index + 1} 题标题`, 500),
      description: optionalText(q.description, '题目说明', 2000),
      required: q.required === true,
      options: [],
    };
    if (type === 'single' || type === 'multiple') {
      if (!Array.isArray(q.options)) fail(400, `${question.title}需要选项`);
      question.options = q.options.map((v) => text(v, '选项', 200));
      if (question.options.length < 2 || question.options.length > 50 || new Set(question.options).size !== question.options.length) {
        fail(400, `${question.title}需要 2–50 个不重复选项`);
      }
    }
    if (type === 'multiple') {
      question.minSelections = boundedInteger(q.minSelections, 0, question.options.length, 0, '最少选择数');
      question.maxSelections = boundedInteger(q.maxSelections, question.minSelections, question.options.length, question.options.length, '最多选择数');
    }
    if (type === 'text' || type === 'textarea') question.maxLength = boundedInteger(q.maxLength, 1, 10000, type === 'text' ? 200 : 2000, '长度上限');
    if (type === 'number') {
      if (q.min !== undefined && q.min !== null && q.min !== '') question.min = finiteNumber(q.min, '最小值');
      if (q.max !== undefined && q.max !== null && q.max !== '') question.max = finiteNumber(q.max, '最大值');
      if (question.min !== undefined && question.max !== undefined && question.min > question.max) fail(400, '数字范围无效');
    }
    if (type === 'file') {
      question.maxFiles = boundedInteger(q.maxFiles, 1, 10, 3, '文件个数上限');
      question.maxSizeMb = boundedInteger(q.maxSizeMb, 1, 20, 10, '单文件大小上限');
      const defaults = ['pdf', 'doc', 'docx', 'png', 'jpg', 'jpeg', 'zip'];
      const supported = new Set(['pdf', 'doc', 'docx', 'ppt', 'pptx', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'zip', 'mp4', 'mov', 'webm']);
      const extensions = Array.isArray(q.allowedExtensions) ? q.allowedExtensions : defaults;
      question.allowedExtensions = [...new Set(extensions.map((v) => String(v).toLowerCase().replace(/^\./, '')))];
      if (!question.allowedExtensions.length || question.allowedExtensions.some((v) => !supported.has(v))) fail(400, '文件格式设置无效');
    }
    return question;
  });
}

function boundedInteger(value: unknown, min: number, max: number, fallback: number, label: string): number {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < min || n > max) fail(400, `${label}应在 ${min}–${max} 之间`);
  return n;
}

function finiteNumber(value: unknown, label: string): number {
  const n = Number(value);
  if (!Number.isFinite(n)) fail(400, `${label}格式无效`);
  return n;
}

export function normalizeSettings(input: unknown, questions: FormQuestion[]): FormSettings {
  const value = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const deadline = value.deadline ? text(value.deadline, '截止时间', 64) : null;
  if (deadline && (!Number.isFinite(Date.parse(deadline)) || Date.parse(deadline) <= Date.now())) fail(400, '截止时间必须晚于当前时间');
  const identityMode = value.identityMode ?? (value.realNameQuestionId || value.studentIdQuestionId ? 'identified' : 'anonymous');
  if (identityMode !== 'anonymous' && identityMode !== 'identified') fail(400, '账号关联方式无效');
  const settings = {
    successMessage: optionalText(value.successMessage, '提交成功提示', 500) || '提交成功，感谢你的填写！',
    deadline,
    identityMode: identityMode as FormSettings['identityMode'],
    realNameQuestionId: optionalText(value.realNameQuestionId, '姓名字段', 64),
    studentIdQuestionId: optionalText(value.studentIdQuestionId, '学号字段', 64),
  };
  for (const key of ['realNameQuestionId', 'studentIdQuestionId'] as const) {
    if (settings[key] && !questions.some((q) => q.id === settings[key] && (q.type === 'text' || q.type === 'textarea'))) {
      fail(400, '实名字段必须对应表单中的填空题');
    }
  }
  return settings;
}

export function normalizeAnswers(questions: FormQuestion[], input: unknown): Answers {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail(400, '答卷格式无效');
  const source = input as Record<string, unknown>;
  if (Object.keys(source).some((key) => !questions.some((q) => q.id === key))) fail(400, '答卷包含不存在的题目');
  const answers: Answers = {};
  for (const q of questions) {
    const raw = source[q.id];
    const empty = raw === undefined || raw === null || raw === '' || (Array.isArray(raw) && raw.length === 0);
    if (q.required && empty) fail(400, `请完成必填题「${q.title}」`);
    if (empty) {
      answers[q.id] = q.type === 'multiple' || q.type === 'file' ? [] : '';
      continue;
    }
    switch (q.type) {
      case 'single':
        answers[q.id] = text(raw, q.title, 200);
        if (!q.options.includes(answers[q.id] as string)) fail(400, `「${q.title}」选项无效`);
        break;
      case 'multiple': {
        if (!Array.isArray(raw) || raw.some((v) => typeof v !== 'string' || !q.options.includes(v))) fail(400, `「${q.title}」选项无效`);
        const values = [...new Set(raw)] as string[];
        if (values.length < (q.minSelections ?? 0) || values.length > (q.maxSelections ?? q.options.length)) fail(400, `「${q.title}」选择数量不符合要求`);
        answers[q.id] = values;
        break;
      }
      case 'text':
      case 'textarea':
        answers[q.id] = text(raw, q.title, q.maxLength ?? 2000);
        break;
      case 'number': {
        const n = typeof raw === 'number' ? raw : Number(raw);
        if (!Number.isFinite(n) || (q.min !== undefined && n < q.min) || (q.max !== undefined && n > q.max)) fail(400, `「${q.title}」数字格式或范围无效`);
        answers[q.id] = n;
        break;
      }
      case 'date':
        answers[q.id] = text(raw, q.title, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(answers[q.id] as string) || !Number.isFinite(Date.parse(`${answers[q.id]}T00:00:00Z`))) fail(400, `「${q.title}」日期无效`);
        break;
      case 'rating': {
        const n = Number(raw);
        if (!Number.isInteger(n) || n < 1 || n > 5) fail(400, `「${q.title}」评分应为 1–5 分`);
        answers[q.id] = n;
        break;
      }
      case 'file': {
        if (!Array.isArray(raw) || raw.length > (q.maxFiles ?? 3)) fail(400, `「${q.title}」附件数量不符合要求`);
        answers[q.id] = raw.map((item) => {
          if (!item || typeof item !== 'object') fail(400, '附件格式无效');
          const value = item as Record<string, unknown>;
          return { id: text(value.id, '附件 ID', 64), uploadToken: optionalText(value.uploadToken, '附件凭证', 128) };
        });
        break;
      }
    }
  }
  return answers;
}

export function displayAnswer(value: AnswerValue | undefined): string {
  if (value === undefined || value === null) return '';
  if (Array.isArray(value)) return value.map((item) => typeof item === 'string' ? item : item.name || item.id).join('、');
  return String(value);
}
