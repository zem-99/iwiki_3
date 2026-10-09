export type Section = 'plans' | 'methods' | 'notices' | 'media';
export interface FileDto {
    id: string;
    name: string;
    type: string;
    size: number;
    sha256: string;
    previewable: boolean;
}
export interface Item {
    id: string;
    section: Section;
    title: string;
    body: string;
    activityType: string | null;
    hostId: string | null;
    departmentId: string | null;
    methodTypeId: string | null;
    activityId: string | null;
    activityDate: string | null;
    files: FileDto[];
    packageFile: FileDto | null;
    authorName: string;
    createdAt: string;
    updatedAt: string;
    version: number;
}
export interface Activity {
    id: string;
    name: string;
    description: string;
    activityType: string;
    hostId: string;
    departmentId: string | null;
    activityDate: string;
    version: number;
    coverFile: FileDto | null;
}
export class OrganizationError extends Error {
    constructor(public status: number, message: string) { super(message); }
}
export function fail(status: number, message: string): never { throw new OrganizationError(status, message); }
export function object(input: unknown, allowed: string[]): Record<string, unknown> {
    if (!input || typeof input !== 'object' || Array.isArray(input))
        fail(400, '请求必须是对象');
    const data = input as Record<string, unknown>;
    if (Object.keys(data).some(key => !allowed.includes(key)))
        fail(400, '包含不支持的字段');
    return data;
}
export function text(value: unknown, label: string, max: number, required = true): string {
    if (value === undefined && !required)
        return '';
    if (typeof value !== 'string' || value.length > max || (required && !value.trim()))
        fail(400, `${label}无效`);
    return value.trim();
}
export function nullableId(value: unknown): string | null { if (value === undefined || value === null || value === '')
    return null; if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(value))
    fail(400, 'ID 无效'); return value; }
export function version(value: unknown): number { if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1)
    fail(400, '需要有效的 expectedVersion'); return value; }
export function year(value: unknown): number { if (typeof value !== 'number' || !Number.isInteger(value) || value < 1900 || value > 2200)
    fail(400, '年份无效'); return value; }
export function date(value: unknown): string { if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)
    fail(400, '活动日期无效'); year(Number(value.slice(0, 4))); return value; }
