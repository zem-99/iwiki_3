/** Native and topic writes share one authenticated-user sliding window. */
const WRITE_LIMIT = 30;
const WRITE_WINDOW_MS = 60_000;
const recentWrites = new Map<string, number[]>();

export function allowDiscussionWrite(userId: string): boolean {
  const now = Date.now();
  const list = (recentWrites.get(userId) ?? []).filter(time => now - time < WRITE_WINDOW_MS);
  if (list.length >= WRITE_LIMIT) {
    recentWrites.set(userId, list);
    return false;
  }
  list.push(now);
  recentWrites.set(userId, list);
  return true;
}
