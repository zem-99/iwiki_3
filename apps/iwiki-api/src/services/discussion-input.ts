import type { KnowledgeTopic, PageComment } from '../types.js';

export function parseCommentType(value: unknown): PageComment['commentType'] | null {
  if (value === undefined) return 'comment';
  return value === 'comment' || value === 'question' ? value : null;
}

export function isKnowledgeTopic(value: string): value is KnowledgeTopic {
  return value === 'research' || value === 'postgraduate' || value === 'career';
}

/** Same anchor grammar as the frontend; writes reject rather than silently redirect. */
export function isTopicHash(topic: KnowledgeTopic, value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 500) return false;
  if(topic === 'research') { try { decodeURIComponent(value); } catch { return false; } }
  return (topic === 'research'
    ? /^#\/(direction|teacher|paper|course)\/[a-zA-Z0-9_.%~-]+(?:\?comment=[a-zA-Z0-9_.%~-]+)?$/
    : /^#[a-zA-Z][a-zA-Z0-9_-]*$/).test(value);
}

export function parseAnchorJson(value: unknown): string | null {
  if (value === undefined || value === '') return '';
  if (typeof value !== 'string' || value.length > 4000) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const input = parsed as Record<string, unknown>;
    const clean: Record<string, string | number> = {};
    for (const key of ['anchor', 'articleId']) {
      if (!Object.prototype.hasOwnProperty.call(input, key)) continue;
      const field = input[key];
      if (typeof field !== 'string' || !/^[a-zA-Z0-9_-]{1,200}$/.test(field)) return null;
      clean[key] = field;
    }
    for (const key of ['start', 'end']) {
      if (!Object.prototype.hasOwnProperty.call(input, key)) continue;
      const field = input[key];
      if (typeof field !== 'number' || !Number.isInteger(field) || field < 0 || field > 10_000_000) return null;
      clean[key] = field;
    }
    if (typeof clean.start === 'number' && typeof clean.end === 'number' && clean.end < clean.start) return null;
    return JSON.stringify(clean);
  } catch { return null; }
}
