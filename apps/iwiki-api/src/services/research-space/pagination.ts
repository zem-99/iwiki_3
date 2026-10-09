import { validationError } from './errors.js';
import type { PageResult } from './types.js';

export const DEFAULT_PAGE = 1;
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

export interface Pagination {
  page: number;
  pageSize: number;
  limit: number;
  offset: number;
}

type QueryValue = string | string[] | undefined;

function oneValue(value: QueryValue, field: string): string | undefined {
  if (Array.isArray(value)) {
    if (value.length !== 1) throw validationError(`${field} 只能提供一次`, { field });
    return value[0];
  }
  return value;
}

function parseInteger(value: QueryValue, field: string, fallback: number): number {
  const raw = oneValue(value, field);
  if (raw === undefined || raw.trim() === '') return fallback;
  if (!/^\d+$/.test(raw)) throw validationError(`${field} 必须是正整数`, { field });
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw validationError(`${field} 必须是正整数`, { field });
  }
  return parsed;
}

export function parsePagination(query: { page?: QueryValue; pageSize?: QueryValue }): Pagination {
  const page = parseInteger(query.page, 'page', DEFAULT_PAGE);
  const pageSize = parseInteger(query.pageSize, 'pageSize', DEFAULT_PAGE_SIZE);
  if (pageSize > MAX_PAGE_SIZE) {
    throw validationError(`pageSize 不能超过 ${MAX_PAGE_SIZE}`, { field: 'pageSize', max: MAX_PAGE_SIZE });
  }
  return { page, pageSize, limit: pageSize, offset: (page - 1) * pageSize };
}

export function buildPageResult<T>(items: T[], total: number, pagination: Pick<Pagination, 'page' | 'pageSize'>): PageResult<T> {
  if (!Number.isSafeInteger(total) || total < 0) throw new RangeError('total must be a non-negative safe integer');
  return {
    items,
    total,
    page: pagination.page,
    pageSize: pagination.pageSize,
    totalPages: total === 0 ? 0 : Math.ceil(total / pagination.pageSize),
  };
}
