export type KnowledgeTopic = 'research' | 'postgraduate' | 'career';

/** Delivered pages can only navigate within their own document anchors. */
export function normalizeTopicHash(topic: KnowledgeTopic, value: unknown): string {
  const fallback = topic === 'research' ? '#/directions' : '#top';
  if (typeof value !== 'string' || value.length > 500) return fallback;
  const pattern = topic === 'research'
    ? /^#\/(?:(?:directions|teachers|meetings|groups|competitions|teams|admin-settings)|projects(?:\?(?:project|recruitment)=[a-zA-Z0-9_.%~-]+)?|(?:direction|teacher|paper|course)\/[a-zA-Z0-9_.%~-]+(?:\?comment=[a-zA-Z0-9_.%~-]+)?)$/
    : /^#[a-zA-Z][a-zA-Z0-9_-]*$/;
  return pattern.test(value) ? value : fallback;
}
