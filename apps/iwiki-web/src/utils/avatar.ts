import { appPath } from './app-path';

/** OAuth 返回的头像 URL，原样用于 img src */
export function normalizeAvatarUrl(url?: string | null): string | undefined {
  const direct = url?.trim();
  if (!direct) return undefined;
  if (direct.startsWith('//')) return `https:${direct}`;
  return direct;
}

/** SSE Market's defaultAvatarFor(0): the existing anonymous-user image. */
export const ANONYMOUS_QUESTION_AVATAR = '/default-avatars/4.jpg';

/** Keep profile photos for replies and ordinary comments; anonymize only aliased questions. */
export function commentAvatarUrl(comment: {
  userName: string;
  commentType?: string;
  parentId?: string | null;
  avatarUrl?: string;
}): string | undefined {
  if (!comment.parentId && comment.commentType === 'question' && comment.userName === 'Ch1pmunk') {
    return appPath(ANONYMOUS_QUESTION_AVATAR);
  }
  return normalizeAvatarUrl(comment.avatarUrl);
}
