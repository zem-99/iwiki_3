import { apiUrl } from '@/config/api-base';
import { getToken } from '@/services/auth-token';
import type { ApprovalDetail, ApprovalNode, ApprovalTask, FormAnswers, FormDetail, FormPermissions, FormQuestion, FormResponse, FormSettings, FormSummary, FormTemplate, ManagementField, PublicForm, Receipt, ResponseDetail, TargetData } from '@/types/form';

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  const token = getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.body && !(options.body instanceof Blob) && !(options.body instanceof ArrayBuffer)) headers.set('Content-Type', 'application/json');
  let response: Response;
  try { response = await fetch(apiUrl(`/forms${path}`), { ...options, headers }); }
  catch { throw new Error('网络连接失败，请检查网络后重试'); }
  const data = await response.json().catch(() => ({})) as { error?: string };
  if (!response.ok) throw new Error(data.error || `请求失败 (${response.status})`);
  return data as T;
}

function jsonBody(value: unknown): RequestInit { return { body: JSON.stringify(value) }; }
const id = encodeURIComponent;

async function download(path: string): Promise<void> {
  const headers = new Headers();
  const token = getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch(apiUrl(`/forms${path}`), { headers });
  if (!response.ok) {
    const data = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(data.error || '导出失败');
  }
  const disposition = response.headers.get('Content-Disposition') ?? '';
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  const name = encoded ? decodeURIComponent(encoded) : '表单导出.xlsx';
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}

export const formApi = {
  templates: () => request<FormTemplate[]>('/templates'),
  list: () => request<FormSummary[]>('/'),
  users: (q = '') => request<{ id: string; name: string }[]>(`/users?q=${id(q)}`),
  create: (input: { title: string; description?: string; template: string; businessType?: string; businessId?: string }) => request<FormDetail>('/', { method: 'POST', ...jsonBody(input) }),
  detail: (formId: string) => request<FormDetail>(`/${id(formId)}`),
  update: (formId: string, input: { title: string; description: string; mode: string; questions: FormQuestion[]; settings: FormSettings; approvalNodes: ApprovalNode[]; businessType: string; businessId: string }) => request<FormDetail>(`/${id(formId)}`, { method: 'PUT', ...jsonBody(input) }),
  publish: (formId: string) => request<{ version: number; shareToken: string; status: string }>(`/${id(formId)}/publish`, { method: 'POST' }),
  status: (formId: string, status: string) => request<{ status: string }>(`/${id(formId)}/status`, { method: 'POST', ...jsonBody({ status }) }),
  duplicate: (formId: string) => request<FormDetail>(`/${id(formId)}/duplicate`, { method: 'POST' }),
  archive: (formId: string) => request<{ ok: boolean }>(`/${id(formId)}/archive`, { method: 'POST' }),
  addCollaborator: (formId: string, userId: string) => request<FormDetail['collaborators']>(`/${id(formId)}/collaborators`, { method: 'POST', ...jsonBody({ userId }) }),
  updateCollaborator: (formId: string, userId: string, permissions: FormPermissions) => request<FormDetail['collaborators']>(`/${id(formId)}/collaborators/${id(userId)}`, { method: 'PUT', ...jsonBody({ permissions }) }),
  removeCollaborator: (formId: string, userId: string) => request<{ ok: boolean }>(`/${id(formId)}/collaborators/${id(userId)}`, { method: 'DELETE' }),
  responses: (formId: string, params: Record<string, string> = {}) => request<{ items: FormResponse[]; fields: ManagementField[]; questions: FormQuestion[]; total: number }>(`/${id(formId)}/responses?${new URLSearchParams(params)}`),
  response: (formId: string, responseId: string) => request<ResponseDetail>(`/${id(formId)}/responses/${id(responseId)}`),
  addField: (formId: string, input: { name: string; type: string; options: string[]; defaultValue: string; position: string | number }) => request<ManagementField[]>(`/${id(formId)}/fields`, { method: 'POST', ...jsonBody(input) }),
  updateManagement: (formId: string, responseIds: string[], fieldId: string, value: string) => request<{ items: FormResponse[]; fields: ManagementField[]; questions: FormQuestion[]; total: number }>(`/${id(formId)}/responses/batch`, { method: 'POST', ...jsonBody({ responseIds, fieldId, value }) }),
  statistics: (formId: string) => request<Record<string, any>>(`/${id(formId)}/statistics`),
  exportResponses: (formId: string, params: Record<string, string> = {}) => download(`/${id(formId)}/export?${new URLSearchParams(params)}`),
  targets: (formId: string, status = '') => request<TargetData>(`/${id(formId)}/targets?status=${id(status)}`),
  importTargets: async (formId: string, file: File) => request<TargetData>(`/${id(formId)}/targets/import`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name) }, body: file }),
  exportTargets: (formId: string) => download(`/${id(formId)}/targets/export`),
  publicForm: (token: string) => request<PublicForm>(`/public/${id(token)}`),
  uploadPublic: (token: string, questionId: string, file: File, context?: { responseId: string; receiptToken: string }) => {
    const params = new URLSearchParams({ questionId });
    if (context) { params.set('responseId', context.responseId); params.set('receiptToken', context.receiptToken); }
    return request<{ id: string; uploadToken: string; name: string; type: string; size: number }>(`/public/${id(token)}/uploads?${params}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name) }, body: file });
  },
  submit: (token: string, answers: FormAnswers, idempotencyKey: string) => request<{ id: string; receiptToken?: string; queryCode?: string; duplicate: boolean; approvalStatus: string; successMessage?: string }>(`/public/${id(token)}/submissions`, { method: 'POST', ...jsonBody({ answers, idempotencyKey }) }),
  queryReceipt: (responseId: string, queryCode: string) => request<{ receiptToken: string }>('/receipt/query', { method: 'POST', ...jsonBody({ responseId, queryCode }) }),
  receipt: (responseId: string, token: string) => request<Receipt>(`/receipt/${id(responseId)}?token=${id(token)}`),
  updateReceipt: (responseId: string, token: string, answers: FormAnswers) => request<Receipt>(`/receipt/${id(responseId)}?token=${id(token)}`, { method: 'PUT', ...jsonBody({ answers }) }),
  approvals: (box: 'todo' | 'done') => request<ApprovalTask[]>(`/approvals?box=${box}`),
  approval: (responseId: string) => request<ApprovalDetail>(`/approvals/${id(responseId)}`),
  processApproval: (responseId: string, action: string, comment: string) => request<ApprovalDetail>(`/approvals/${id(responseId)}`, { method: 'POST', ...jsonBody({ action, comment }) }),
  applications: () => request<{ id: string; formId: string; formTitle: string; mode: string; approvalStatus: string; currentNode: number | null; createdAt: string; updatedAt: string }[]>('/applications'),
  applicationReceipt: (responseId: string) => request<{ receiptToken: string }>(`/applications/${id(responseId)}/receipt`),
};
