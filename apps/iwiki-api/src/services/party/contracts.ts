import { randomUUID } from "node:crypto";

/** 党务板块错误：与 heritage 同款 fail-fast 风格，路由层统一转 HTTP 响应。 */
export class PartyError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function fail(status: number, message: string): never {
  throw new PartyError(status, message);
}
export const id = () => randomUUID();
export const now = () => new Date().toISOString();

export const POLITICAL_STATUSES = [
  "共青团员",
  "入党积极分子",
  "发展对象",
  "预备党员",
] as const;
export type PoliticalStatus = (typeof POLITICAL_STATUSES)[number];

export const MILESTONE_TYPES = [
  "提交申请书",
  "入党谈话",
  "确定为入党积极分子",
  "确定为发展对象",
  "确定为预备党员",
] as const;
export type MilestoneType = (typeof MILESTONE_TYPES)[number];

/** 时间节点记录通过审核后，成员政治面貌推进到的阶段（其余节点不改变面貌）。 */
export const MILESTONE_STAGE: Partial<Record<MilestoneType, PoliticalStatus>> = {
  确定为入党积极分子: "入党积极分子",
  确定为发展对象: "发展对象",
  确定为预备党员: "预备党员",
};

export const RECORD_TYPES = ["milestone", "study", "volunteer"] as const;
export type RecordType = (typeof RECORD_TYPES)[number];

export const ACTIVITY_CATEGORIES = ["实践学习", "理论学习", "其他"] as const;
export type ActivityCategory = (typeof ACTIVITY_CATEGORIES)[number];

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
  if (typeof value !== "string" || value.length > max || (!empty && !value.trim()))
    fail(400, "文字内容为空或超出长度限制");
  return value.trim();
}
export function nullable(value: unknown, max = 200): string | null {
  // 选填字段：空串/纯空白视同未填，而不是误报“文字内容为空”（2026-11 测试反馈：备注与补充说明）。
  if (value == null || (typeof value === "string" && !value.trim())) return null;
  return text(value, max);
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
    new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) !== d
  )
    fail(400, "日期格式无效");
  return d;
}
/** 学时/志愿时长：正数，最多一位小数，单条上限 1000，防止误录污染统计。 */
export function hours(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value))
    fail(400, "时长必须为数字");
  const rounded = Math.round(value * 10) / 10;
  if (rounded <= 0 || rounded > 1000) fail(400, "时长需大于 0 且不超过 1000");
  return rounded;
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
