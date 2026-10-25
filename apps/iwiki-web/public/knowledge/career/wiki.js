/* The reading manuscript, source archive and rendering are separate. */
(() => {
'use strict';
const d=window.IWIKI,sources=window.IWIKI_SOURCES,$=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const http=v=>/^https?:\/\//i.test(v||'')?esc(v):'#';
const items=new Map([...d.articles,...d.faqs].map(a=>[a.id,a])), sourceMap=new Map(sources.map(p=>[p.id,p]));
const discussionBridge=window.iwikiDiscussion;
let comments=discussionBridge?[]:d.comments.map(c=>({...c,id:String(c.id)})),serverReplies=[];
let submitting=false;
let active='',all=false,draft=null,toastTimer;
const related=ids=>ids?.length?`<div class="related-reading">${ids.map(id=>`<button class="related-link" data-jump="${esc(id)}">延伸阅读：${esc(items.get(id).title)} ↗</button>`).join('')}</div>`:'';
const refs=rs=>`<div class="source-links"><span>来源</span>${rs.map(r=>`<button data-source="${esc(r.loc)}" data-post="${r.postId}" title="${esc(r.author)} · ${esc(r.date)}">${esc(r.loc)} · ${esc(r.kind)}</button>`).join('')}</div>`;
const paras=a=>a.paragraphs.map((p,n)=>`<p id="${a.id}-p${n+1}" data-anchor="${a.id}-p${n+1}" data-item="${a.id}">${esc(p)}</p>`).join('');
function article(a){return `<article class="article-card" id="${a.id}"><button class="article-trigger" aria-expanded="false" aria-controls="${a.id}-body" aria-label="展开：${esc(a.title)}"><span class="article-title">${esc(a.title)}</span><span class="article-meta">${esc(a.authors.length>2?'多位作者':a.authors.join('、'))} · ${esc(a.refs[0].date)}${a.tags.length?' · '+a.tags.map(t=>`<span class="tag">${esc(t)}</span>`).join(''):''}</span><span class="article-preview">${esc(a.paragraphs[0])}</span><span class="expand-label">阅读全文 ↗</span></button><button class="article-source-preview" data-source="${esc(a.refs[0].loc)}" data-post="${a.refs[0].postId}">原帖与评论 · ${new Set(a.refs.map(r=>r.postId)).size} 篇来源 ↗</button><div class="article-content" id="${a.id}-body" hidden>${a.background?`<div class="article-background" id="${a.id}-bg" data-anchor="${a.id}-bg" data-item="${a.id}">${esc(a.background)}</div>`:''}${paras(a)}${a.note?`<div class="editor-note" id="${a.id}-note" data-anchor="${a.id}-note" data-item="${a.id}">${esc(a.note)}</div>`:''}${a.links.length?`<div class="external-reading">${a.links.map(l=>`<a href="${http(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.title)} ↗</a>`).join(' · ')}</div>`:''}${related(a.related)}${refs(a.refs)}</div></article>`;}
const faq=q=>`<details class="faq" id="${q.id}"><summary>${esc(q.title)}</summary><div class="faq-answer">${paras(q)}${related(q.related)}${refs(q.refs)}</div></details>`;
$('routes').innerHTML=d.routes.map((r,i)=>`<div class="route"><span class="route-step">READING ${String(i+1).padStart(2,'0')}</span><strong>${esc(r.title)}</strong><div class="route-path">${r.steps.map(([id,name])=>`<a href="#${id}" data-jump="${id}">${esc(name)}</a>`).join(' → ')}</div></div>`).join('');
$('outline-links').innerHTML='<a href="#top" data-jump="top" class="active">专题概览</a><a href="#routes" data-jump="routes">阅读路线</a>'+d.sections.map((s,i)=>`<a href="#${s.id}" data-jump="${s.id}"><span class="nav-number">${String(i+1).padStart(2,'0')}</span>${esc(s.title)}</a><a class="nav-sub" href="#${s.id}-articles" data-jump="${s.id}-articles">经验文章 · ${d.articles.filter(a=>a.section===s.id).length}</a><a class="nav-sub" href="#${s.id}-faq" data-jump="${s.id}-faq">常见问题 · ${d.faqs.filter(q=>q.section===s.id).length}</a>`).join('');
$('sections').innerHTML=d.sections.map((s,i)=>{const aa=d.articles.filter(a=>a.section===s.id),qq=d.faqs.filter(q=>q.section===s.id);return `<section id="${s.id}" class="topic-section"><div class="section-heading"><span class="section-number">${String(i+1).padStart(2,'0')}</span><h2>${esc(s.title)}</h2><span class="section-count">${aa.length} 篇 · ${qq.length} 问</span></div><p class="section-intro" id="intro-${s.id}" data-anchor="intro-${s.id}" data-item="${s.id}">${esc(s.intro)}</p><div class="article-grid" id="${s.id}-articles">${aa.map(article).join('')}</div><h3 class="faq-heading" id="${s.id}-faq">常见问题</h3>${qq.map(faq).join('')}</section>`;}).join('');
function setArticle(id,open){const card=$(id);if(!card?.classList.contains('article-card'))return;card.classList.toggle('open',open);const b=card.querySelector('.article-trigger');b.setAttribute('aria-expanded',String(open));b.setAttribute('aria-label',`${open?'收起':'展开'}：${items.get(id).title}`);b.querySelector('.expand-label').textContent=open?'收起文章 ↑':'阅读全文 ↗';$(id+'-body').hidden=!open;}
function openItem(id){const node=$(id);if(node?.classList.contains('article-card'))setArticle(id,true);else if(node?.matches('details'))node.open=true;return node;}
function flash(node){node.classList.remove('target-flash');void node.offsetWidth;node.classList.add('target-flash');}
function jump(id,hash=true){id=d.aliases?.[id]||id;const node=openItem(id)||$(id);if(!node)return;$('outline').classList.remove('open');$('outline-toggle').setAttribute('aria-expanded','false');node.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'});if(hash)location.hash=encodeURIComponent(id);if(items.has(id))flash(node);highlights();}
$('sections').addEventListener('click',e=>{const t=e.target.closest('.article-trigger');if(t){const c=t.closest('.article-card');setArticle(c.id,!c.classList.contains('open'));highlights();}});
$('sections').addEventListener('toggle',highlights,true);
document.addEventListener('click',e=>{const j=e.target.closest('[data-jump]');if(j){e.preventDefault();if($('source-dialog').open)$('source-dialog').close();jump(j.dataset.jump);}const s=e.target.closest('[data-source]');if(s)showSource(Number(s.dataset.post),s.dataset.source);});
$('outline-toggle').onclick=()=>{const open=$('outline').classList.toggle('open');$('outline-toggle').setAttribute('aria-expanded',String(open));if(open)$('layout').classList.remove('comments-open');};
function discussion(open){const mobile=matchMedia('(max-width:1020px)').matches;$('layout').classList.toggle('comments-hidden',!open);$('layout').classList.toggle('comments-open',open&&mobile);$('comments-toggle').setAttribute('aria-expanded',String(open));if(open)$('outline').classList.remove('open');}
$('comments-toggle').onclick=()=>discussion(matchMedia('(max-width:1020px)').matches?!$('layout').classList.contains('comments-open'):$('layout').classList.contains('comments-hidden'));
$('discussion-close').onclick=()=>discussion(false);
if(matchMedia('(max-width:1020px)').matches)discussion(false);
const observer=new IntersectionObserver(entries=>{const v=entries.filter(e=>e.isIntersecting).sort((a,b)=>a.boundingClientRect.top-b.boundingClientRect.top);if(!v.length)return;for(const a of $('outline-links').querySelectorAll('a'))a.classList.toggle('active',a.dataset.jump===v[0].target.id);const a=$('outline-links').querySelector('.active');if(a){const r=a.getBoundingClientRect(),rail=$('outline').getBoundingClientRect();if(r.bottom>rail.bottom-20||r.top<rail.top+20)a.scrollIntoView({block:'nearest'});}},{rootMargin:'-85px 0px -65% 0px',threshold:0});
[$('top'),...document.querySelectorAll('.topic-section')].forEach(s=>observer.observe(s));

// Original forum discussions are archived separately from the simulated sidebar.
function linkedText(text){const pattern=/https?:\/\/[^\s<>"\)]+/g;let end=0,out='',m;while((m=pattern.exec(text))){out+=esc(text.slice(end,m.index));out+=`<a href="${http(m[0])}" target="_blank" rel="noopener noreferrer">${esc(m[0])}</a>`;end=m.index+m[0].length;}return out+esc(text.slice(end));}
const sourceText=(text,loc)=>String(text||'').split('\n').map((line,i)=>`<div class="source-paragraph" id="src-${loc}-L${i+1}"><span class="source-id">${loc}:L${i+1}</span>${linkedText(line)}</div>`).join('');
let directoryTab='cited';
function directory(){
 $('source-title').textContent='原帖目录';const list=sources.filter(p=>directoryTab==='cited'?p.usedBy.length:!p.usedBy.length);
 $('source-body').innerHTML=`<p class="source-intro">正文引用 ${d.citedSourceCount} 篇讨论；主题来源共 ${sources.length} 篇。主帖、评论与回复分别用 P / C / R 标记。图片与站外链接保留原入口。</p><div class="source-tabs"><button data-directory="cited" ${directoryTab==='cited'?'class="selected"':''}>正文引用 · ${d.citedSourceCount}</button><button data-directory="archive" ${directoryTab==='archive'?'class="selected"':''}>其他主题材料 · ${sources.length-d.citedSourceCount}</button></div>${list.map(p=>`<div class="source-item"><button data-post-open="${p.id}">${esc(p.title||'无标题原帖')}</button><div class="source-meta">P${p.id} · ${esc(p.display_author)} · ${esc(p.date.slice(0,10))} · ${p.commentCount} 评论 / ${p.replyCount} 回复${p.restricted?' · 保留原帖入口':''}</div></div>`).join('')}`;$('source-body').scrollTop=0;
}
function openDialog(){if(!$('source-dialog').open)$('source-dialog').showModal();}
$('sources-open').onclick=()=>{directory();openDialog();};
$('source-close').onclick=()=>$('source-dialog').close();
$('source-dialog').addEventListener('click',e=>{if(e.target===$('source-dialog')){const r=e.target.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)e.target.close();}});
$('source-body').addEventListener('click',e=>{if(e.target.closest('[data-back]'))directory();const t=e.target.closest('[data-directory]');if(t){directoryTab=t.dataset.directory;directory();}const p=e.target.closest('[data-post-open]');if(p)showSource(Number(p.dataset.postOpen));});
function showSource(id,loc=''){
 const p=sourceMap.get(id);if(!p)return;$('source-title').textContent=p.title||`P${id}`;
 const body=p.restricted?`<div class="editor-note">${esc(p.restricted)}</div>`:`<h3 id="src-P${id}">主帖 · P${id}</h3>${sourceText(p.text,'P'+id)}${p.attachments.length?`<div class="editor-note">原帖附件：${p.attachments.map((u,i)=>`<a href="${http(u)}" target="_blank" rel="noopener noreferrer">图片 ${i+1} ↗</a>`).join(' · ')}${id===337?'<br>图片顺序请结合作者在评论 C469 中的纠正说明。':''}</div>`:''}<h3>原帖讨论 · ${p.commentCount} 条评论 / ${p.replyCount} 条回复</h3>${p.comments.map(c=>`<section class="source-comment" id="src-C${c.id}"><div class="source-meta">评论 C${c.id} · ${esc(c.display_author)} · ${esc(c.date.slice(0,19))}</div>${sourceText(c.text,'C'+c.id)}${c.replies.map(r=>`<div class="source-reply" id="src-R${r.id}"><div class="source-meta">回复 R${r.id} → C${c.id} · ${esc(r.display_author)}${r.target_name?' → '+esc(r.target_name):''} · ${esc(r.date.slice(0,19))}</div>${sourceText(r.text,'R'+r.id)}</div>`).join('')}</section>`).join('')||'<p class="source-meta">原帖没有评论。</p>'}`;
 $('source-body').innerHTML=`<button class="source-back" data-back>← 返回来源目录</button><div class="source-meta">P${id} · ${esc(p.display_author)} · ${esc(p.date.slice(0,19))}${p.anonymous?' · 匿名主帖':''}</div><a href="${http(p.url)}" target="_blank" rel="noopener noreferrer">在论坛打开原帖 ↗</a><div class="source-related">${p.usedBy.map(a=>`<button data-jump="${a}">${d.faqs.some(q=>q.id===a)?'FAQ':'经验'} · ${esc(items.get(a).title)}</button>`).join('')}</div>${body}`;
 openDialog();$('source-body').scrollTop=0;if(loc)requestAnimationFrame(()=>{const target=$('src-'+loc)||$('src-'+loc+'-L1');if(target){target.scrollIntoView({block:'start'});flash(target);}});
}

// Embedded discussion writes go through the authenticated host bridge.
function toast(text){clearTimeout(toastTimer);$('selection-status').textContent=text;$('selection-status').hidden=false;toastTimer=setTimeout(()=>$('selection-status').hidden=true,3600);}
const anchorOf=node=>(node?.nodeType===Node.ELEMENT_NODE?node:node?.parentElement)?.closest('[data-anchor]');
function captureSelection(){
 if($('source-dialog').open)return;const s=window.getSelection();if(!s?.rangeCount||s.isCollapsed){$('selection-button').hidden=true;return;}
 const r=s.getRangeAt(0),a=anchorOf(r.startContainer),b=anchorOf(r.endContainer);if(!a&&!b){$('selection-button').hidden=true;return;}if(!a||a!==b){$('selection-button').hidden=true;toast('请在同一段正文内选择文字，再添加评论。');return;}
 const prefix=document.createRange();prefix.selectNodeContents(a);prefix.setEnd(r.startContainer,r.startOffset);const text=r.toString(),quote=text.trim();if(!quote){$('selection-button').hidden=true;return;}const start=prefix.toString().length+text.indexOf(quote);draft={anchor:a.id,articleId:a.dataset.item,quote,start,end:start+quote.length};
 const box=r.getBoundingClientRect(),button=$('selection-button');button.hidden=false;button.style.left=Math.max(8,Math.min(box.left,innerWidth-button.offsetWidth-8))+'px';button.style.top=Math.max(65,Math.min(box.bottom+8,innerHeight-button.offsetHeight-8))+'px';
}
document.addEventListener('mouseup',e=>{if(!e.target.closest('#composer,#selection-button,.comment-card'))captureSelection();});
document.addEventListener('keyup',e=>{if(e.key==='Shift'||e.key.startsWith('Arrow'))captureSelection();});
document.addEventListener('touchend',()=>setTimeout(captureSelection,90),{passive:true});
window.addEventListener('scroll',()=>{$('selection-button').hidden=true;},{passive:true});
$('selection-button').onmousedown=e=>e.preventDefault();
$('selection-button').onclick=()=>{if(!draft)return;$('selected-quote').textContent=draft.quote;$('composer').hidden=false;$('selection-button').hidden=true;discussion(true);$('comment-input').focus();};
$('comment-cancel').onclick=()=>{if(submitting)return;$('composer').hidden=true;$('comment-input').value='';draft=null;};
$('comment-submit').onclick=async()=>{
 const text=$('comment-input').value.trim();if(!text){$('comment-input').focus();toast('写下你的补充或疑问。');return;}if(!draft||submitting)return;
 const selection={...draft},type=$('comment-type').value==='question'?'question':'comment';
 submitting=true;$('comment-submit').disabled=true;$('comment-cancel').disabled=true;
 try{
  let c;
  if(discussionBridge){
   const target=items.get(selection.articleId)||d.sections.find(s=>s.id===selection.articleId);
   if(!/^[a-z][a-z0-9-]*$/.test(selection.articleId)||!target)throw new Error('请选择正文中的文字。');
   const result=await discussionBridge.create({hash:'#'+selection.articleId,title:target.title,quote:selection.quote,content:text,commentType:type,anchorJson:JSON.stringify(selection)});
   if(!result.comment)throw new Error('发布未成功，请重试。');c=mapComment(result.comment);
  }else c={...selection,id:'local-'+Date.now(),author:'Ch1pmunk',text,time:new Date().toLocaleString('zh-CN'),type,simulated:false,resolved:false};
  comments.unshift(c);active=c.id;all=false;$('composer').hidden=true;$('comment-input').value='';draft=null;window.getSelection()?.removeAllRanges();renderComments();highlights();
  if(discussionBridge)try{await loadDiscussion();}catch{toast('已发布，讨论列表暂时无法刷新。');return;}
  $('comment-'+c.id)?.scrollIntoView({block:'nearest'});toast(type==='question'?'提问已发布到 QA 广场。':'评论已发布。');
 }catch(error){toast(error.message||'发布失败，请重试。');}
 finally{submitting=false;$('comment-submit').disabled=false;$('comment-cancel').disabled=false;}
};
const commentAuthor=()=> 'Ch1pmunk';
function mapComment(c){
 let a={};try{const value=JSON.parse(c.anchorJson||'{}');if(value&&typeof value==='object'&&!Array.isArray(value))a=value;}catch{}
 const articleId=typeof a.articleId==='string'&&(items.has(a.articleId)||d.sections.some(s=>s.id===a.articleId))?a.articleId:String(c.hash||'').replace(/^#/,'');
 let anchor=typeof a.anchor==='string'?$(a.anchor):null;
 if(!anchor?.matches('[data-anchor]')||anchor.dataset.item!==articleId)anchor=null;
 if(!anchor&&items.has(articleId))anchor=[...$(articleId).querySelectorAll('[data-anchor]')].find(n=>c.quote&&n.textContent.includes(c.quote));
 const quote=String(c.quote||''),start=Number.isInteger(a.start)&&a.start>=0?a.start:anchor?.textContent.indexOf(quote)??0;
 return {id:String(c.id),articleId,anchor:anchor?.id||'',quote,start,end:start+quote.length,text:c.content,time:c.createdAt?new Date(c.createdAt).toLocaleString('zh-CN'):'',type:c.commentType,resolved:!!c.resolved};
}
let discussionLoad=0;
async function loadDiscussion(){
 const version=++discussionLoad,data=await discussionBridge.list();if(version!==discussionLoad)return;const rows=Array.isArray(data.comments)?data.comments:[];
 serverReplies=rows.filter(c=>c.parentId!=null&&c.parentId!=='');comments=rows.filter(c=>c.parentId==null||c.parentId==='').map(mapComment);renderComments();highlights();
}
function repliesFor(id,seen=new Set()){
 if(seen.has(id))return '';seen.add(id);
 return serverReplies.filter(r=>String(r.parentId)===id).map(r=>`<div class="source-reply"><div class="source-meta">Ch1pmunk · ${esc(r.createdAt?new Date(r.createdAt).toLocaleString('zh-CN'):'')}</div><p class="comment-text">${esc(r.content)}</p>${repliesFor(String(r.id),new Set(seen))}</div>`).join('');
}
function renderComments(){
 $('discussion-count').textContent=comments.length;$('pending-tab').textContent='待讨论 · '+comments.filter(c=>!c.resolved).length;$('all-tab').textContent='全部 · '+comments.length;$('pending-tab').classList.toggle('active',!all);$('all-tab').classList.toggle('active',all);
 $('comment-list').innerHTML=comments.filter(c=>all||!c.resolved).map(c=>`<article class="comment-card ${c.id===active?'active':''}" id="comment-${esc(c.id)}"><div class="comment-byline">${c.type==='question'?'<img class="comment-avatar" src="../../default-avatars/4.jpg" alt="Ch1pmunk 的头像" loading="lazy">':`<span class="comment-avatar">${esc(commentAuthor(c).slice(-1))}</span>`}<span>${esc(commentAuthor(c))}</span></div><button class="comment-quote" data-comment-jump="${esc(c.id)}" aria-label="定位引用文字：${esc(c.quote)}">${esc(c.quote)}</button>${c.type==='question'?'<span class="tag">提问</span>':''}<p class="comment-text">${esc(c.text)}</p>${repliesFor(c.id)}${c.time?`<span class="comment-time">${esc(c.time)}</span> · `: ''}<button class="comment-state" data-resolve="${esc(c.id)}">${c.resolved?'✓ 已解决 · 重新打开':'标记解决'}</button></article>`).join('')||'<div class="empty-discussion">当前没有待讨论内容。<br>选择正文中的文字可以补充。</div>';
}
$('pending-tab').onclick=()=>{all=false;renderComments();};$('all-tab').onclick=()=>{all=true;renderComments();};
$('comment-list').addEventListener('click',async e=>{
 const j=e.target.closest('[data-comment-jump]');if(j){const c=comments.find(c=>c.id===j.dataset.commentJump);if(!c)return;openItem(c.articleId);active=c.id;renderComments();highlights();const p=$(c.anchor)||$(c.articleId);if(p){p.scrollIntoView({block:'center',behavior:'smooth'});flash(p);}if(matchMedia('(max-width:1020px)').matches)discussion(false);}
 const r=e.target.closest('[data-resolve]');if(r){const c=comments.find(c=>c.id===r.dataset.resolve);if(!c||r.disabled)return;r.disabled=true;
  try{if(discussionBridge){await discussionBridge.resolve(c.id,!c.resolved);await loadDiscussion();}else{c.resolved=!c.resolved;renderComments();highlights();}}catch(error){toast(error.message||'暂时无法更新讨论状态。');}finally{r.disabled=false;}
 }
});
function rangeFor(c){
 const p=$(c.anchor);if(!p||!p.getClientRects().length||p.textContent.slice(c.start,c.end)!==c.quote)return null;const walker=document.createTreeWalker(p,NodeFilter.SHOW_TEXT);let pos=0,node,first,last,so,eo;
 while((node=walker.nextNode())){const next=pos+node.textContent.length;if(!first&&c.start>=pos&&c.start<next){first=node;so=c.start-pos;}if(c.end>pos&&c.end<=next){last=node;eo=c.end-pos;break;}pos=next;}if(!first||!last)return null;const range=document.createRange();range.setStart(first,so);range.setEnd(last,eo);return range;
}
function highlights(){if(!window.CSS?.highlights||typeof Highlight==='undefined')return;CSS.highlights.set('wiki-comments',new Highlight(...comments.filter(c=>!c.resolved).map(rangeFor).filter(Boolean)));const c=comments.find(c=>c.id===active&&!c.resolved),r=c&&rangeFor(c);CSS.highlights.set('wiki-active',new Highlight(...(r?[r]:[])));}
$('sections').addEventListener('click',e=>{
 const p=e.target.closest('[data-anchor]');if(!p||!window.getSelection()?.isCollapsed)return;let node,offset;if(document.caretPositionFromPoint){const v=document.caretPositionFromPoint(e.clientX,e.clientY);node=v?.offsetNode;offset=v?.offset;}else if(document.caretRangeFromPoint){const r=document.caretRangeFromPoint(e.clientX,e.clientY);node=r?.startContainer;offset=r?.startOffset;}if(!node||!p.contains(node))return;const r=document.createRange();r.selectNodeContents(p);r.setEnd(node,offset);const at=r.toString().length,c=comments.find(c=>!c.resolved&&c.anchor===p.id&&at>=c.start&&at<c.end);if(c){active=c.id;all=false;discussion(true);renderComments();highlights();$('comment-'+c.id)?.scrollIntoView({block:'nearest'});}
});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){$('outline').classList.remove('open');$('outline-toggle').setAttribute('aria-expanded','false');$('selection-button').hidden=true;if(matchMedia('(max-width:1020px)').matches)discussion(false);}});
window.addEventListener('hashchange',()=>jump(decodeURIComponent(location.hash.slice(1)),false));
renderComments();if(discussionBridge)loadDiscussion().catch(error=>toast(error.message||'讨论暂时无法加载。'));if(location.hash)requestAnimationFrame(()=>jump(decodeURIComponent(location.hash.slice(1)),false));
})();
