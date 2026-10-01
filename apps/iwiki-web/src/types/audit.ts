/** 操作审计日志条目（与后端 AuditLog 对应） */
export interface AuditLog {
  id: string;
  userId: string;
  userName: string;
  method: string;
  path: string;
  action: string;
  targetType: string;
  targetId: string;
  status: number;
  ip: string;
  detail: string;
  durationMs: number;
  createdAt: string;
}

export interface AuditActionOption {
  action: string;
  count: number;
}

export interface AuditUserOption {
  userId: string;
  userName: string;
  count: number;
}
