import { completeChat } from '../code-wiki-llm.js';
import { EMPTY_AWARDS, type ActivityAwards, type ActivityLink, type ParsedActivity } from './contracts.js';

function stringValue(value: unknown, max = 20000): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function nullableDate(value: unknown): string | null {
  const text = stringValue(value, 80);
  if (!text) return null;
  const time = Date.parse(text);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function nullableYear(value: unknown): number | null {
  const year = Number(value);
  return Number.isInteger(year) && year >= 2000 && year <= 2200 ? year : null;
}

function awardsValue(value: unknown): ActivityAwards {
  const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const count = (key: string) => Math.max(0, Math.min(9999, Math.floor(Number(raw[key])) || 0));
  return { national: count('national'), provincial: count('provincial'), school: count('school'), summary: stringValue(raw.summary, 1000) };
}

function linksValue(value: unknown): ActivityLink[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 20).flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const raw = item as Record<string, unknown>;
    const url = stringValue(raw.url, 2000);
    if (!/^https?:\/\//i.test(url)) return [];
    return [{ label: stringValue(raw.label, 100) || '相关链接', url }];
  });
}

function activityValue(value: unknown): ParsedActivity {
  const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const aliases = Array.isArray(raw.aliases) ? raw.aliases.map((item) => stringValue(item, 80)).filter(Boolean).slice(0, 20) : [];
  const title = stringValue(raw.title, 300);
  const seriesName = stringValue(raw.seriesName, 300) || title;
  if (raw.isActivity !== false && !title) throw new Error('模型返回的活动缺少标题');
  const startsAt = nullableDate(raw.startsAt);
  const startMonth = Number(stringValue(raw.startsAt, 80).match(/^\d{4}-(\d{2})-/)?.[1]);
  const typicalMonth = Number(raw.typicalMonth) >= 1 && Number(raw.typicalMonth) <= 12
    ? Math.floor(Number(raw.typicalMonth))
    : startMonth >= 1 && startMonth <= 12 ? startMonth : null;
  return {
    isActivity: raw.isActivity !== false,
    title,
    seriesName,
    aliases,
    startsAt,
    endsAt: nullableDate(raw.endsAt),
    editionYear: nullableYear(raw.editionYear),
    typicalMonth,
    summary: stringValue(raw.summary, 30000),
    awards: raw.awards ? awardsValue(raw.awards) : { ...EMPTY_AWARDS },
    links: linksValue(raw.links),
  };
}

function jsonValue(text: string): Record<string, unknown> {
  const fenced = text.trim().match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)?.[1] ?? text;
  const start = fenced.indexOf('{');
  const end = fenced.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('模型未返回活动 JSON');
  return JSON.parse(fenced.slice(start, end + 1)) as Record<string, unknown>;
}

export function parseActivityJson(text: string): ParsedActivity {
  return activityValue(jsonValue(text));
}

export function parseActivitiesJson(text: string): ParsedActivity[] {
  const raw = jsonValue(text);
  if (!Array.isArray(raw.activities)) return [activityValue(raw)];
  if (raw.activities.length > 20) throw new Error('单条消息最多解析 20 个活动');
  return raw.activities.map(activityValue);
}

export async function extractActivities(text: string, messageTime: Date): Promise<ParsedActivity[]> {
  const answer = await completeChat([
    {
      role: 'system',
      content: '你是高校行政活动通知解析器。只输出一个 JSON 对象，不要 Markdown，不要解释，格式为 {"activities": [...]}。同一条消息包含多个独立活动、竞赛、项目或征集通知时，必须逐项拆分为多个数组元素，不得合并；没有活动时返回空数组。每个活动字段：isActivity(boolean)、title、seriesName、aliases(string[])、startsAt、endsAt、editionYear、typicalMonth、summary、awards({national,provincial,school,summary})、links({label,url}[])。isActivity 仅对竞赛、项目、活动、报名、征集等通知为 true；普通聊天、无关公告为 false。seriesName 是跨届稳定的活动正式名称，不含年份和“通知”等字样。日期用 ISO 8601；没有明确日期则为 null，不得猜测。讲座等只有举办时间、没有报名截止时间的活动，startsAt 填举办时间，endsAt 必须为 null。缺少年份时可结合消息时间推断，但不得虚构。typicalMonth 为通常开始月份，未知为 null。editionYear 为该届年份，未知为 null。summary 只保留该活动对应的要求、对象、材料和链接等实用信息，不要把其他活动的内容混入。awards 仅提取原文明确给出的往届获奖数量或概要，没有则全部为 0 和空字符串。links 只保留原文 URL。aliases 提取“大创”等常见简称，不要生成含金量或难度评价。',
    },
    {
      role: 'user',
      content: `消息时间：${messageTime.toISOString()}\n消息正文：\n${text.slice(0, 30000)}`,
    },
  ]);
  return parseActivitiesJson(answer);
}
