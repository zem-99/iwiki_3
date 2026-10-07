/** A user's account ID also serves as the current session credential. Never send it into a topic iframe. */
function frameComment(value: unknown) {
 if(!value || typeof value !== 'object') throw new Error('讨论返回格式不正确');
 const row=value as Record<string,unknown>;
 return {
  id:row.id,pageId:row.pageId,hash:row.hash,title:row.title,quote:row.quote,content:row.content,
  parentId:row.parentId,anchorJson:row.anchorJson,resolved:row.resolved,commentType:row.commentType,
  createdAt:row.createdAt,updatedAt:row.updatedAt,userName:'Ch1pmunk',
 };
}
export function topicDiscussionForFrame(value: unknown): {comments:ReturnType<typeof frameComment>[]} | {comment:ReturnType<typeof frameComment>} {
 if(!value || typeof value !== 'object') throw new Error('讨论返回格式不正确');
 const result=value as Record<string,unknown>;
 if(Array.isArray(result.comments)) return {comments:result.comments.map(frameComment)};
 if(result.comment) return {comment:frameComment(result.comment)};
 throw new Error('讨论返回格式不正确');
}
