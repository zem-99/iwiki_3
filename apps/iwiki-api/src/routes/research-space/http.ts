import type { Request, Response } from 'express';
import { ResearchSpaceError, toResearchApiError } from '../../services/research-space/errors.js';

export function sendResearchError(error: unknown, _req: Request, res: Response): void {
  if (error instanceof ResearchSpaceError) {
    res.status(error.status).json(toResearchApiError(error));
    return;
  }
  console.error('[research-space] request failed', error);
  res.status(500).json({ error: '科研空间请求失败', code: 'INTERNAL_ERROR' });
}

export function oneQuery(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new ResearchSpaceError('VALIDATION_ERROR', `${field} 只能提供一次`, { details: { field } });
  return value;
}

export function booleanQuery(value: unknown, field: string): boolean | undefined {
  const raw = oneQuery(value, field);
  if (raw === undefined || raw === '') return undefined;
  if (raw === 'true' || raw === '1') return true;
  if (raw === 'false' || raw === '0') return false;
  throw new ResearchSpaceError('VALIDATION_ERROR', `${field} 必须是 true 或 false`, { details: { field } });
}
