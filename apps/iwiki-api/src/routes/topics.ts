import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.js';
import { isPlatformAdmin } from '../services/platform-admin.js';
import { allowDiscussionWrite } from '../services/discussion-rate-limit.js';
import { isKnowledgeTopic, isTopicHash, parseAnchorJson, parseCommentType } from '../services/discussion-input.js';
import {
  TOPIC_DISCUSSION_LIMIT, countTopicDiscussions, createTopicDiscussion, getTopicDiscussion,
  listTopicDiscussions, setTopicDiscussionResolved, topicCommentForClient,
} from '../services/topic-discussions.js';
import { listQaQuestions, queryQaQuestions, QA_QUESTION_LIMIT, validQaDirectorySelector } from '../services/qa-questions.js';
import { db } from '../db/init.js';
import { searchQaQuestions } from '../services/qa-search.js';
import { listPublicResearchMeetings } from '../services/research-meetings.js';

const router = Router();

// Authenticated integration points. Only public meeting schedules are available today.
router.get('/topics/research/modules/:module', authMiddleware, (req, res) => {
  const titles: Record<string,string> = {meetings:'组会橱窗',groups:'科研组',materials:'科研宣传资料'};
  const id = req.params.module;
  if (!Object.hasOwn(titles,id)) { res.status(404).json({error:'科研栏目不存在'}); return; }
  const items = id === 'meetings' ? listPublicResearchMeetings(db) : [];
  res.json({module:{id,title:titles[id],status:id === 'meetings' ? 'available' : 'reserved',items}});
});

router.get(['/qa/questions', '/qa/search'], authMiddleware, async (req, res, next) => {
  const searching = req.path === '/qa/search';
  if (!searching && !Object.keys(req.query).length) {
    res.json({ questions: listQaQuestions(req.user!.id, req.user!.role), limit: QA_QUESTION_LIMIT }); return;
  }
  const q=req.query.q ?? '',status=req.query.status ?? 'all';
  const theme=req.query.theme ?? '',group=req.query.group ?? '',scene=req.query.scene ?? '';
  const numeric=(key:string,fallback:number) => req.query[key]===undefined ? fallback : typeof req.query[key]==='string' && /^\d+$/.test(req.query[key] as string) ? Number(req.query[key]) : NaN;
  const offset=numeric('offset',0),limit=numeric('limit',20);
  if (Object.keys(req.query).some(key=>!['q','status','offset','limit','theme','group','scene'].includes(key)) || typeof q!=='string' || q.length>500 || (searching && !q.trim())
    || !validQaDirectorySelector('theme',theme) || !validQaDirectorySelector('group',group) || !validQaDirectorySelector('scene',scene)
    || !['all','open','answered'].includes(String(status)) || typeof status!=='string'
    || !Number.isSafeInteger(offset) || offset<0 || !Number.isSafeInteger(limit) || limit<1 || limit>100) {
    res.status(400).json({error:'问题筛选或分页字段无效'});return;
  }
  const options = {q:q.trim(),offset,limit,status:status as 'all'|'open'|'answered',theme,group,scene};
  try {
    res.json(searching ? await searchQaQuestions(req.user!.id,req.user!.role,options) : queryQaQuestions(req.user!.id,req.user!.role,options));
  } catch (error) { next(error); }
});

router.get('/topics/:topic/discussions', authMiddleware, (req, res) => {
  if (!isKnowledgeTopic(req.params.topic)) {
    res.status(400).json({ error: '专题不存在' });
    return;
  }
  res.json({ comments: listTopicDiscussions(req.params.topic).map(topicCommentForClient) });
});

router.post('/topics/:topic/discussions', authMiddleware, (req, res) => {
  const topic = req.params.topic;
  if (!isKnowledgeTopic(topic)) {
    res.status(400).json({ error: '专题不存在' });
    return;
  }
  const body = req.body as Record<string, unknown> | null | undefined;
  const hash = body?.hash;
  const commentType = parseCommentType(body?.commentType);
  const anchorJson = parseAnchorJson(body?.anchorJson);
  if (!isTopicHash(topic, hash) || !commentType || anchorJson === null) {
    res.status(400).json({ error: '讨论类型、定位或锚点无效' });
    return;
  }
  if (typeof body?.content !== 'string' || !body.content.trim() || body.content.trim().length > 8000) {
    res.status(400).json({ error: '讨论内容不能为空，且不能超过 8000 字' });
    return;
  }
  if ((body.quote !== undefined && typeof body.quote !== 'string') || (typeof body.quote === 'string' && body.quote.length > 2000)) {
    res.status(400).json({ error: '引用无效或超过 2000 字' });
    return;
  }
  if ((body.title !== undefined && typeof body.title !== 'string') || (typeof body.title === 'string' && body.title.trim().length > 200)) {
    res.status(400).json({ error: '标题无效或超过 200 字' });
    return;
  }
  if (body.parentId !== undefined && body.parentId !== null && typeof body.parentId !== 'string') {
    res.status(400).json({ error: '回复目标无效' });
    return;
  }
  const parentId = typeof body.parentId === 'string' ? body.parentId.trim() || null : null;
  const parent = parentId ? getTopicDiscussion(parentId) : undefined;
  if (parentId && (!parent || parent.pageId !== topic)) {
    res.status(404).json({ error: '被回复的讨论不存在' });
    return;
  }
  if (parent && (parent.parentId || parent.hash !== hash)) {
    res.status(400).json({ error: '只支持回复同一文档内的顶层讨论' });
    return;
  }
  const title = parent?.title ?? (typeof body.title === 'string' ? body.title.trim() : '');
  if (!title) {
    res.status(400).json({ error: '标题不能为空' });
    return;
  }
  if (!allowDiscussionWrite(req.user!.id)) {
    res.status(429).json({ error: '操作过于频繁，请稍后再试' });
    return;
  }
  if (countTopicDiscussions(topic) >= TOPIC_DISCUSSION_LIMIT) {
    res.status(403).json({ error: '该专题讨论数已达上限' });
    return;
  }
  const comment = createTopicDiscussion({
    topic, hash, title, content: body.content.trim(), quote: typeof body.quote === 'string' ? body.quote : '',
    anchorJson, parentId, userId: req.user!.id, commentType,
  });
  res.status(201).json({ comment:topicCommentForClient(comment) });
});

router.patch('/topics/:topic/discussions/:id', authMiddleware, (req, res) => {
  if (!isKnowledgeTopic(req.params.topic)) {
    res.status(400).json({ error: '专题不存在' });
    return;
  }
  const comment = getTopicDiscussion(req.params.id);
  if (!comment || comment.pageId !== req.params.topic) {
    res.status(404).json({ error: '讨论不存在' });
    return;
  }
  if (comment.userId !== req.user!.id && !isPlatformAdmin(req.user!.id)) {
    res.status(403).json({ error: '只能修改自己的讨论' });
    return;
  }
  const resolved = (req.body as { resolved?: unknown } | undefined)?.resolved;
  if (typeof resolved !== 'boolean') {
    res.status(400).json({ error: '解决状态无效' });
    return;
  }
  if (!allowDiscussionWrite(req.user!.id)) {
    res.status(429).json({ error: '操作过于频繁，请稍后再试' });
    return;
  }
  res.json({ comment: topicCommentForClient(setTopicDiscussionResolved(comment.id, resolved)) });
});

export default router;
