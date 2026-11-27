import { Router } from 'express';
import type { Request, Response } from 'express';
import { db } from '../db/init.js';
import { authMiddleware } from '../middleware/auth.js';
import {
  canEditPage,
  canViewPage,
  getGrantedPageIds,
  getSpaceRow,
  mapPage,
  mapSpace,
} from '../services/permission.js';
import { isPlatformAdmin } from '../services/platform-admin.js';
import { isSpaceInOrganization } from '../services/organization.js';
import {
  diffAddedMentions,
  notifyCommentMentionsInBackground,
} from '../services/comment-mentions.js';
import {
  commentsEnabledForPage,
  countAnnotations,
  countComments,
  createAnnotation,
  createComment,
  deleteAnnotation,
  deleteComment,
  getAnnotation,
  getComment,
  getPageCommentLimits,
  listComments,
  listVisibleAnnotations,
  setPageCommentLimits,
  updateAnnotationBody,
  updateComment,
} from '../services/page-comments.js';
import type { Page } from '../types.js';
import { parseCommentType } from '../services/discussion-input.js';
import { allowDiscussionWrite as allowWrite } from '../services/discussion-rate-limit.js';
import topicRoutes from './topics.js';

const router = Router();

const MAX_COMMENT_LENGTH = 8000;
const MAX_ANNOTATION_BODY = 4000;
const MAX_QUOTE_LENGTH = 2000;

function tooManyWrites(res: Response) {
  res.status(429).json({ error: '操作过于频繁，请稍后再试' });
}

/** 取文档并校验可见性；不可见时已写响应并返回 null */
function loadViewablePage(req: Request, res: Response): Page | null {
  const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(req.params.pageId) as
    | Parameters<typeof mapPage>[0]
    | undefined;
  if (!row) {
    res.status(404).json({ error: '页面不存在' });
    return null;
  }
  const page = mapPage(row);
  const spaceRow = getSpaceRow(page.spaceId);
  if (!spaceRow) {
    res.status(404).json({ error: '空间不存在' });
    return null;
  }
  // 组织隔离：别的组织的文档一律当不存在（个人空间在所有组织可见）
  if (!isSpaceInOrganization(spaceRow.id, req.organizationId)) {
    res.status(404).json({ error: '页面不存在' });
    return null;
  }
  const userId = req.user!.id;
  if (!canViewPage(page, mapSpace(spaceRow), userId, getGrantedPageIds(userId), req.user!.role)) {
    res.status(403).json({ error: '无权查看该文档' });
    return null;
  }
  return page;
}

/** 评论/批注本身没有组织字段，按所属文档所在空间判断当前组织 */
function pageInCurrentOrg(pageId: string, orgId: string | undefined): boolean {
  const row = db.prepare('SELECT space_id FROM pages WHERE id = ?').get(pageId) as
    | { space_id: string }
    | undefined;
  return Boolean(row) && isSpaceInOrganization(row!.space_id, orgId);
}

// 评论列表 + 批注。批注可见性：发布者（文档创建者）的批注全员可见，
// 其他阅读者的批注仅本人可见（服务端过滤，前端拿不到别人的）。
/** 评论可用性判断所需的查看者信息（作者/编辑者可在未发布文档上评论） */
function viewerContext(
  page: ReturnType<typeof mapPage>,
  userId: string,
  role?: string
): { id: string; canEdit: boolean } {
  const spaceRow = getSpaceRow(page.spaceId);
  return {
    id: userId,
    canEdit: Boolean(spaceRow) && canEditPage(page, mapSpace(spaceRow!), userId, role),
  };
}

router.get('/pages/:pageId/comments', authMiddleware, (req, res) => {
  const page = loadViewablePage(req, res);
  if (!page) return;
  const viewerId = req.user!.id;
  const limits = getPageCommentLimits(page.id);
  const comments = listComments(page.id, limits.maxComments);
  const annotations = listVisibleAnnotations(
    page.id,
    viewerId,
    page.editorId,
    limits.maxAnnotations
  );
  res.json({
    enabled: commentsEnabledForPage(page, viewerContext(page, viewerId, req.user!.role)),
    publisherId: page.editorId,
    comments: comments.items,
    annotations: annotations.items,
    truncated: { comments: comments.truncated, annotations: annotations.truncated },
    limits,
    usage: { comments: countComments(page.id), annotations: countAnnotations(page.id) },
  });
});

/** 仅批注（评论列表未打开时用于渲染文档高亮） */
router.get('/pages/:pageId/annotations', authMiddleware, (req, res) => {
  const page = loadViewablePage(req, res);
  if (!page) return;
  const viewerId = req.user!.id;
  const limits = getPageCommentLimits(page.id);
  const annotations = listVisibleAnnotations(page.id, viewerId, page.editorId, limits.maxAnnotations);
  res.json({
    publisherId: page.editorId,
    annotations: annotations.items,
    truncated: annotations.truncated,
  });
});

/** 读取评论/批注上限（作者或平台管理员） */
router.get('/pages/:pageId/comment-limits', authMiddleware, (req, res) => {
  const page = loadViewablePage(req, res);
  if (!page) return;
  const userId = req.user!.id;
  if (page.editorId !== userId && !isPlatformAdmin(userId)) {
    res.status(403).json({ error: '只有文档作者或平台管理员可以查看该设置' });
    return;
  }
  res.json({
    limits: getPageCommentLimits(page.id),
    usage: { comments: countComments(page.id), annotations: countAnnotations(page.id) },
  });
});

/** 调整评论/批注上限（作者或平台管理员；超出允许范围会被夹到边界值） */
router.put('/pages/:pageId/comment-limits', authMiddleware, (req, res) => {
  const page = loadViewablePage(req, res);
  if (!page) return;
  const userId = req.user!.id;
  if (page.editorId !== userId && !isPlatformAdmin(userId)) {
    res.status(403).json({ error: '只有文档作者或平台管理员可以调整该设置' });
    return;
  }
  const body = req.body as { maxComments?: unknown; maxAnnotations?: unknown };
  const limits = setPageCommentLimits(page.id, body, userId);
  res.json({
    limits,
    usage: { comments: countComments(page.id), annotations: countAnnotations(page.id) },
  });
});

/** 发表评论：正式文档对读者开放；作者/编辑者对自己的文档随时可用 */
router.post('/pages/:pageId/comments', authMiddleware, (req, res) => {
  const page = loadViewablePage(req, res);
  if (!page) return;
  if (!commentsEnabledForPage(page, viewerContext(page, req.user!.id, req.user!.role))) {
    res.status(403).json({ error: '该文档未发布或非公开，暂不支持评论' });
    return;
  }
  if (!allowWrite(req.user!.id)) {
    tooManyWrites(res);
    return;
  }
  // 硬上限：达到上限后不能再发（作者可在评论区调整上限）
  const limits = getPageCommentLimits(page.id);
  if (countComments(page.id) >= limits.maxComments) {
    res.status(403).json({
      error: `该文档评论数已达上限（${limits.maxComments} 条），请联系作者在评论区调整上限`,
    });
    return;
  }
  const content = String((req.body as { content?: unknown })?.content ?? '').trim();
  if (!content) {
    res.status(400).json({ error: '评论内容不能为空' });
    return;
  }
  if (content.length > MAX_COMMENT_LENGTH) {
    res.status(400).json({ error: `评论过长（上限 ${MAX_COMMENT_LENGTH} 字）` });
    return;
  }
  // 楼中楼：只允许回复顶层评论（最多两级），避免无限嵌套
  const parentIdRaw = (req.body as { parentId?: unknown })?.parentId;
  let parentId: string | null = null;
  if (typeof parentIdRaw === 'string' && parentIdRaw.trim()) {
    const parent = getComment(parentIdRaw.trim());
    if (!parent || parent.page_id !== page.id) {
      res.status(404).json({ error: '被回复的评论不存在' });
      return;
    }
    if (parent.parent_id) {
      res.status(400).json({ error: '只支持两级评论，请回复顶层评论' });
      return;
    }
    parentId = parent.id;
  }
  const commentType = parseCommentType((req.body as { commentType?: unknown })?.commentType);
  if (!commentType) {
    res.status(400).json({ error: '评论类型无效' });
    return;
  }
  const comment = createComment(page.id, req.user!.id, content, parentId, commentType);
  // 被 @ 的人收邮件：发信失败不影响评论本身
  notifyCommentMentionsInBackground({
    page,
    commentId: comment.id,
    content,
    authorId: req.user!.id,
    authorName: req.user!.name,
    isReply: Boolean(parentId),
  });
  res.status(201).json({ comment });
});

/** 修改评论：仅作者本人（平台管理员可代为修改） */
router.put('/comments/:commentId', authMiddleware, (req, res) => {
  const comment = getComment(req.params.commentId);
  if (!comment) {
    res.status(404).json({ error: '评论不存在' });
    return;
  }
  if (!pageInCurrentOrg(comment.page_id, req.organizationId)) {
    res.status(404).json({ error: '评论不存在' });
    return;
  }
  if (comment.user_id !== req.user!.id && !isPlatformAdmin(req.user!.id)) {
    res.status(403).json({ error: '只能修改自己的评论' });
    return;
  }
  const content = String((req.body as { content?: unknown })?.content ?? '').trim();
  if (!content) {
    res.status(400).json({ error: '评论内容不能为空' });
    return;
  }
  if (content.length > MAX_COMMENT_LENGTH) {
    res.status(400).json({ error: `评论过长（上限 ${MAX_COMMENT_LENGTH} 字）` });
    return;
  }
  const previousContent = comment.content;
  const updated = updateComment(comment.id, content);
  // 编辑后新增的 @ 才发信：避免只改错别字就给同一个人重复发邮件
  const addedMentions = diffAddedMentions(previousContent, content);
  if (addedMentions.length) {
    const pageRow = db.prepare('SELECT * FROM pages WHERE id = ?').get(comment.page_id) as
      | Parameters<typeof mapPage>[0]
      | undefined;
    if (pageRow) {
      notifyCommentMentionsInBackground({
        page: mapPage(pageRow),
        commentId: updated.id,
        content,
        authorId: req.user!.id,
        authorName: req.user!.name,
        isReply: Boolean(comment.parent_id),
        mentions: addedMentions,
      });
    }
  }
  res.json({ comment: updated });
});

/** 删除评论：仅作者本人或平台管理员（其下的批注随外键级联删除） */
router.delete('/comments/:commentId', authMiddleware, (req, res) => {
  const comment = getComment(req.params.commentId);
  if (!comment) {
    res.status(404).json({ error: '评论不存在' });
    return;
  }
  if (!pageInCurrentOrg(comment.page_id, req.organizationId)) {
    res.status(404).json({ error: '评论不存在' });
    return;
  }
  if (comment.user_id !== req.user!.id && !isPlatformAdmin(req.user!.id)) {
    res.status(403).json({ error: '只能删除自己的评论' });
    return;
  }
  deleteComment(comment.id);
  res.json({ ok: true });
});

/** 新增批注：commentId 为空表示批注文档正文，否则批注该条评论 */
router.post('/pages/:pageId/annotations', authMiddleware, (req, res) => {
  const page = loadViewablePage(req, res);
  if (!page) return;
  const body = req.body as {
    quote?: unknown;
    prefix?: unknown;
    suffix?: unknown;
    startOffset?: unknown;
    endOffset?: unknown;
    body?: unknown;
    commentId?: unknown;
    anchorJson?: unknown;
  };
  const quote = String(body.quote ?? '').trim();
  if (!quote) {
    res.status(400).json({ error: '缺少被批注的文本' });
    return;
  }
  if (!allowWrite(req.user!.id)) {
    tooManyWrites(res);
    return;
  }
  const limits = getPageCommentLimits(page.id);
  if (countAnnotations(page.id) >= limits.maxAnnotations) {
    res.status(403).json({
      error: `该文档批注数已达上限（${limits.maxAnnotations} 条），请联系作者在评论区调整上限`,
    });
    return;
  }
  if (quote.length > MAX_QUOTE_LENGTH) {
    res.status(400).json({ error: `批注文本过长（上限 ${MAX_QUOTE_LENGTH} 字）` });
    return;
  }
  // 锚点批注（body 为空）：内容在锚定的评论里，这里只负责「这段文字上有条评论」
  const annotationBody = String(body.body ?? '').trim();
  if (annotationBody.length > MAX_ANNOTATION_BODY) {
    res.status(400).json({ error: `批注过长（上限 ${MAX_ANNOTATION_BODY} 字）` });
    return;
  }
  const anchorJson =
    typeof body.anchorJson === 'string' && body.anchorJson.trim() ? body.anchorJson : '';

  const commentId =
    typeof body.commentId === 'string' && body.commentId.trim() ? body.commentId.trim() : null;
  if (commentId) {
    const comment = getComment(commentId);
    if (!comment || comment.page_id !== page.id) {
      res.status(404).json({ error: '被批注的评论不存在' });
      return;
    }
  } else if (!annotationBody) {
    // 不锚定评论的批注必须带内容；锚点批注（body 为空）只允许挂在评论上
    res.status(400).json({ error: '批注内容不能为空' });
    return;
  }

  const viewerId = req.user!.id;
  const annotation = createAnnotation(
    {
      pageId: page.id,
      commentId,
      userId: viewerId,
      quote,
      prefix: String(body.prefix ?? '').slice(0, 200),
      suffix: String(body.suffix ?? '').slice(0, 200),
      startOffset: Number(body.startOffset ?? -1),
      endOffset: Number(body.endOffset ?? -1),
      body: annotationBody,
      anchorJson,
    },
    page.editorId,
    viewerId
  );
  res.status(201).json({ annotation });
});

/** 修改批注内容：仅本人或平台管理员 */
router.put('/annotations/:annotationId', authMiddleware, (req, res) => {
  const annotation = getAnnotation(req.params.annotationId);
  if (!annotation) {
    res.status(404).json({ error: '批注不存在' });
    return;
  }
  if (!pageInCurrentOrg(annotation.page_id, req.organizationId)) {
    res.status(404).json({ error: '批注不存在' });
    return;
  }
  if (annotation.user_id !== req.user!.id && !isPlatformAdmin(req.user!.id)) {
    res.status(403).json({ error: '只能修改自己的批注' });
    return;
  }
  const body = String((req.body as { body?: unknown })?.body ?? '').trim();
  if (!body) {
    res.status(400).json({ error: '批注内容不能为空' });
    return;
  }
  if (body.length > MAX_ANNOTATION_BODY) {
    res.status(400).json({ error: `批注过长（上限 ${MAX_ANNOTATION_BODY} 字）` });
    return;
  }
  const pageRow = db.prepare('SELECT editor_id FROM pages WHERE id = ?').get(annotation.page_id) as
    | { editor_id: string }
    | undefined;
  res.json({
    annotation: updateAnnotationBody(
      annotation.id,
      body,
      pageRow?.editor_id ?? '',
      req.user!.id
    ),
  });
});

/** 删除批注：仅本人或平台管理员 */
router.delete('/annotations/:annotationId', authMiddleware, (req, res) => {
  const annotation = getAnnotation(req.params.annotationId);
  if (!annotation) {
    res.status(404).json({ error: '批注不存在' });
    return;
  }
  if (!pageInCurrentOrg(annotation.page_id, req.organizationId)) {
    res.status(404).json({ error: '批注不存在' });
    return;
  }
  if (annotation.user_id !== req.user!.id && !isPlatformAdmin(req.user!.id)) {
    res.status(403).json({ error: '只能取消自己的批注' });
    return;
  }
  deleteAnnotation(annotation.id);
  res.json({ ok: true });
});

router.use(topicRoutes);

export default router;
