import { apiUrl } from '@/config/api-base';
import { getToken } from './auth-token';

export type ModuleFeedbackInput = {
  module: string;
  message: string;
  context: Record<string, string>;
};

export async function submitModuleFeedback(input: ModuleFeedbackInput): Promise<{ id: string }> {
  const token = getToken();
  if (!token) throw new Error('请先登录后再提交反馈');
  const response = await fetch(apiUrl('/feedback'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(input),
  });
  const body = await response.json().catch(() => ({})) as { id?: string; error?: string };
  if (!response.ok || !body.id) throw new Error(body.error || '反馈提交失败，请稍后重试');
  return { id: body.id };
}
