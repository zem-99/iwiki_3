import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ResearchSpaceError, toResearchApiError } from './errors.js';
import { buildPageResult, parsePagination } from './pagination.js';
import { isEnumValue, RECRUITMENT_STATUSES } from './status.js';

test('pagination applies frozen defaults and builds the empty response shape', () => {
  const pagination = parsePagination({});
  assert.deepEqual(pagination, { page: 1, pageSize: 20, limit: 20, offset: 0 });
  assert.deepEqual(buildPageResult([], 0, pagination), {
    items: [],
    total: 0,
    page: 1,
    pageSize: 20,
    totalPages: 0,
  });
});

test('pagination validates bounds instead of silently accepting malformed values', () => {
  assert.deepEqual(parsePagination({ page: '3', pageSize: '25' }), {
    page: 3,
    pageSize: 25,
    limit: 25,
    offset: 50,
  });
  assert.throws(() => parsePagination({ page: '0' }), (error: unknown) => {
    assert.ok(error instanceof ResearchSpaceError);
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.equal(error.status, 400);
    return true;
  });
  assert.throws(() => parsePagination({ pageSize: '101' }), /pageSize 不能超过 100/);
});

test('research errors keep the compatible error field and stable machine code', () => {
  const error = new ResearchSpaceError('VERSION_CONFLICT', '版本已变化', {
    details: { expectedVersion: 1, actualVersion: 2 },
  });
  assert.equal(error.status, 409);
  assert.deepEqual(toResearchApiError(error, 'request-1'), {
    error: '版本已变化',
    code: 'VERSION_CONFLICT',
    details: { expectedVersion: 1, actualVersion: 2 },
    requestId: 'request-1',
  });
});

test('frozen recruitment enum accepts only contract values', () => {
  assert.equal(isEnumValue(RECRUITMENT_STATUSES, 'published'), true);
  assert.equal(isEnumValue(RECRUITMENT_STATUSES, 'reopened'), false);
});
