import { randomUUID } from "node:crypto";
export type Role = "member" | "department_leader" | "organization_leader";
export type Visibility = "private" | "organization" | "public";
export class HeritageError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function fail(status: number, message: string): never {
  throw new HeritageError(status, message);
}
export const id = () => randomUUID();
export const now = () => new Date().toISOString();
export function object(value: unknown, keys: string[]): Record<string, any> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !keys.includes(k))
  )
    fail(400, "请求包含无效字段，请检查后重试");
  return value as Record<string, any>;
}
export function text(value: unknown, max = 200, empty = false): string {
  if (
    typeof value !== "string" ||
    value.length > max ||
    (!empty && !value.trim())
  )
    fail(400, "文字内容为空或超出长度限制");
  return value.trim();
}
export function nullable(value: unknown): string | null {
  return value == null ? null : text(value);
}
export function version(value: unknown): number {
  if (!Number.isSafeInteger(value) || Number(value) < 1)
    fail(400, "需要有效版本，请刷新后重试");
  return value as number;
}
export function date(value: unknown): string {
  const d = text(value, 10);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(d) ||
    Number.isNaN(Date.parse(d)) ||
    new Date(d).toISOString().slice(0, 10) !== d
  )
    fail(400, "日期格式无效");
  return d;
}
export function choice<T extends string>(
  value: unknown,
  values: readonly T[],
): T {
  if (!values.includes(value as T)) fail(400, "选项无效");
  return value as T;
}
export function page(query: Record<string, unknown>, allowed: string[] = []) {
  object(query, ["limit", "offset", ...allowed]);
  const parse = (v: unknown, fallback: number, min: number, max: number) => {
    if (v === undefined) return fallback;
    if (
      typeof v !== "string" ||
      !/^\d+$/.test(v) ||
      Number(v) < min ||
      Number(v) > max
    )
      fail(400, "分页参数无效");
    return Number(v);
  };
  return {
    limit: parse(query.limit, 50, 1, 100),
    offset: parse(query.offset, 0, 0, 100000),
  };
}

/** Student admission cohort, deliberately independent of the appointment academic year. */
export function admissionYear(value: unknown): number {
  if (!Number.isInteger(value) || Number(value) < 1900 || Number(value) > 2200)
    fail(400, '请填写有效的四位入学年级');
  return value as number;
}
