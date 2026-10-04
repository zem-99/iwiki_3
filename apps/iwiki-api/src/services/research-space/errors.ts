export const RESEARCH_ERROR_CODES = [
  'VALIDATION_ERROR',
  'AUTH_REQUIRED',
  'FORBIDDEN',
  'NOT_FOUND',
  'VERSION_CONFLICT',
  'INVALID_TRANSITION',
  'PROFESSOR_USER_CONFLICT',
  'DOCUMENT_BINDING_CONFLICT',
  'DOCUMENT_SOFT_DELETED',
  'IDEMPOTENCY_CONFLICT',
  'IMPORT_INVALID',
  'DOCUMENT_PERMISSION_SYNC_FAILED',
  'SYNC_FAILED',
  'INTERNAL_ERROR',
] as const;

export type ResearchErrorCode = (typeof RESEARCH_ERROR_CODES)[number];

export interface ResearchApiError {
  error: string;
  code: ResearchErrorCode;
  details?: Record<string, unknown>;
  requestId?: string;
}

const DEFAULT_STATUS_BY_CODE: Record<ResearchErrorCode, number> = {
  VALIDATION_ERROR: 400,
  AUTH_REQUIRED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VERSION_CONFLICT: 409,
  INVALID_TRANSITION: 409,
  PROFESSOR_USER_CONFLICT: 409,
  DOCUMENT_BINDING_CONFLICT: 409,
  DOCUMENT_SOFT_DELETED: 409,
  IDEMPOTENCY_CONFLICT: 409,
  IMPORT_INVALID: 422,
  DOCUMENT_PERMISSION_SYNC_FAILED: 503,
  SYNC_FAILED: 503,
  INTERNAL_ERROR: 500,
};

export class ResearchSpaceError extends Error {
  readonly status: number;
  readonly code: ResearchErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(
    code: ResearchErrorCode,
    message: string,
    options: { status?: number; details?: Record<string, unknown>; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'ResearchSpaceError';
    this.code = code;
    this.status = options.status ?? DEFAULT_STATUS_BY_CODE[code];
    this.details = options.details;
  }
}

export function toResearchApiError(error: ResearchSpaceError, requestId?: string): ResearchApiError {
  return {
    error: error.message,
    code: error.code,
    ...(error.details === undefined ? {} : { details: error.details }),
    ...(requestId === undefined ? {} : { requestId }),
  };
}

export function validationError(message: string, details?: Record<string, unknown>): ResearchSpaceError {
  return new ResearchSpaceError('VALIDATION_ERROR', message, { details });
}
