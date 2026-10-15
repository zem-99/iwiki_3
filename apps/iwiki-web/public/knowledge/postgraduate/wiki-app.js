'use strict';
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const escapeHTML=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const data=window.WIKI_DATA,articles=data.articles,sourceMap=new Map(window.WIKI_SOURCES.map(s=>[s.id,s]));
const uniqueSources=refs=>[...new Set(refs.map(r=>r[0]))];
function refsHTML(refs){return uniqueSources(refs).map(id=>{const s=sourceMap.get(id),ref=refs.find(r=>r[0]===id);return `<button class="source-reference" data-source="${id}" data-block="P${String(ref[1]).padStart(3,'0')}">${escapeHTML(s.author)} · ${s.date.slice(0,10)} · 原帖与评论 ↗</button>`;}).join('');}
function articleHTML(a){
  const s=sourceMap.get(a.source),context=data.bios[a.source],minutes=Math.max(1,Math.ceil(a.paragraphs.join('').length/350));
  const table=a.table?`<div class="article-table-scroll"><table class="article-table"><thead><tr>${a.table.headers.map(h=>`<th scope="col">${escapeHTML(h)}</th>`).join('')}</tr></thead><tbody>${a.table.rows.map((r,i)=>`<tr>${r.map((c,j)=>`<td data-anchor="${a.id}-cell-${i}-${j}">${escapeHTML(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`:'';
  return `<article class="experience-card" id="${a.id}"><div class="article-top"><span class="article-tag">${escapeHTML(a.tag||'经验整理')}</span><span class="article-reading-time">约 ${minutes} 分钟</span></div><h3 class="article-heading"><button class="article-title-button" aria-expanded="false" aria-controls="body-${a.id}" data-expand="${a.id}">${escapeHTML(a.title)}</button></h3><div class="article-byline"><span class="article-author-avatar">${escapeHTML([...s.author][0])}</span><span>${escapeHTML(s.author)}</span><span>·</span><span>${s.date.slice(0,10)} 发布</span></div>${context?`<p class="article-context article-extra">${escapeHTML(context)}</p>`:''}<div class="article-body" id="body-${a.id}">${a.paragraphs.map((p,i)=>`<p data-anchor="${a.id}-p${i}">${escapeHTML(p)}</p>`).join('')}</div><div class="article-extra">${table}${(a.images||[]).map(([url,caption])=>`<figure class="article-figure"><a href="${url}" target="_blank" rel="noopener"><img src="${url}" alt="${escapeHTML(caption)}" loading="lazy"></a><figcaption>${escapeHTML(caption)} · 点击查看原图</figcaption></figure>`).join('')}${(a.links||[]).map(([title,url])=>`<a class="article-resource" href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(title)} ↗</a>`).join('')}${(a.notes||[]).map((p,i)=>`<p class="article-editor-note" data-anchor="${a.id}-note-${i}">${escapeHTML(p)}</p>`).join('')}<div class="article-provenance"><span>依据原帖重构${a.credit?' · '+escapeHTML(a.credit):''}</span>${refsHTML(a.refs)}</div></div><div class="article-bottom"><button class="expand-article" data-expand="${a.id}" aria-expanded="false" aria-controls="body-${a.id}"><span class="expand-label">展开阅读</span><span class="expand-arrow">⌄</span></button><button class="article-source-link" data-source="${a.source}">原帖与评论 ↗</button></div></article>`;
}
function faqHTML(q){return `<details class="faq-item" id="${q.id}"><summary>${escapeHTML(q.q)}</summary><div class="faq-answer">${q.paragraphs.map((p,i)=>`<p data-anchor="${q.id}-p${i}">${escapeHTML(p)}</p>`).join('')}${q.related.map(id=>`<button class="faq-related" data-related="${id}">《${escapeHTML(articles.find(a=>a.id===id).title)}》 ↗</button>`).join('')}<div class="faq-origin">${refsHTML(q.refs)}</div></div></details>`;}
function statisticsHTML(){return `<div class="timeline">${data.statistics.map(s=>`<div class="timeline-item" id="${s.id}"><div class="timeline-year">${s.year.replace(' 级','')}<span>级本科生</span></div><div class="timeline-point"></div><div class="timeline-card"><div class="timeline-card-top"><h3>软件工程学院 · 保研去向</h3><span>${sourceMap.get(s.source).date.slice(0,10)} 发布</span></div><div class="stat-values"><div><strong>${s.total}<span>人</span></strong><span>成功保研</span></div><div><strong>${s.base??'—'}${s.base?'<span>人</span>':''}</strong><span>${s.base?'本科总人数':'总人数未提供'}</span></div><div><strong>${s.rate??'—'}${s.rate===null?'':'<span>%</span>'}</strong><span>${s.rate===null?'不计算比例':'保研率'}</span></div></div><div class="destination-list">${s.destinations.map(([name,count])=>`<span>${name}<b>${count} 人</b></span>`).join('')}</div>${s.notes.map((n,i)=>`<p class="stat-note" data-anchor="${s.id}-note-${i}">${escapeHTML(n)}</p>`).join('')}<div class="timeline-source">${refsHTML(s.refs)}</div></div></div>`).join('')}</div>`;}
function readingRoutesHTML(){return data.readingRoutes.map(r=>`<div class="reading-route"><a class="route-start" href="#${r.steps[0][0]}"><span class="route-stage">${escapeHTML(r.stage)}</span><strong>${escapeHTML(r.title)}<span aria-hidden="true">↗</span></strong></a><ol class="route-steps" aria-label="${escapeHTML(r.title)}的建议阅读顺序">${r.steps.map(([id,label])=>`<li><a href="#${id}">${escapeHTML(label)}</a></li>`).join('')}</ol></div>`).join('');}
function sectionHTML(s,i){const group=articles.filter(a=>a.group===s.id),faqs=data.faqs.filter(q=>q.group===s.id);return `<section class="topic-section" id="${s.id}" data-section><div class="section-heading"><span class="section-number">${String(i+1).padStart(2,'0')}</span><h2>${escapeHTML(s.title)}</h2><span class="section-description">${escapeHTML(s.description)}</span></div><p class="section-intro" data-anchor="intro-${s.id}">${escapeHTML(s.intro)}</p>${group.length?`<div class="subsection-label" id="${s.id}-experiences"><span>经验与资料</span><span>${group.length} 篇 <i>·</i> 点击展开全文</span></div><div class="experience-grid">${group.map(articleHTML).join('')}</div>`:''}${s.id==='statistics'?statisticsHTML():''}${faqs.length?`<div class="faq-block" id="${s.id}-faq"><div class="faq-heading"><span class="faq-icon">?</span><h3>相关问题</h3><span>FAQ · ${faqs.length}</span></div>${faqs.map(faqHTML).join('')}</div>`:''}</section>`;}
$('.outline nav').innerHTML='<a class="outline-link active" href="#top"><span class="outline-dot"></span>专题首页</a><a class="outline-link" href="#reading-guide"><span class="outline-dot"></span>从哪里开始读</a>'+data.sections.map((s,i)=>{const count=articles.filter(a=>a.group===s.id).length,faqCount=data.faqs.filter(q=>q.group===s.id).length;return `<a class="outline-link" href="#${s.id}"><span class="nav-number">${String(i+1).padStart(2,'0')}</span>${escapeHTML(s.title)}</a>${count?`<a class="outline-sub" href="#${s.id}-experiences">经验文章 <span>${count}</span></a>`:''}${faqCount?`<a class="outline-sub" href="#${s.id}-faq">常见问题 <span>${faqCount}</span></a>`:''}`;}).join('');
$('#opening-section').innerHTML=sectionHTML(data.sections[0],0);
$('#reading-routes').innerHTML=readingRoutesHTML();
$('#content-sections').innerHTML=data.sections.slice(1).map((s,i)=>sectionHTML(s,i+1)).join('');

let toastTimer;
function toast(message){$('#toast').textContent=message;$('#toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').hidden=true,3000);}
function updateExpandAll(){const all=articles.every(a=>document.getElementById(a.id).classList.contains('expanded'));$('#expand-all').setAttribute('aria-pressed',String(all));$('#expand-all').textContent=all?'收起全部':'展开全部';}
function toggleArticle(id,force){const card=document.getElementById(id);if(!card)return;const expanded=force??!card.classList.contains('expanded');card.classList.toggle('expanded',expanded);card.querySelectorAll('[data-expand]').forEach(b=>b.setAttribute('aria-expanded',String(expanded)));card.querySelector('.expand-label').textContent=expanded?'收起文章':'展开阅读';updateExpandAll();requestAnimationFrame(updateHighlights);}
function showRelated(id){toggleArticle(id,true);const card=document.getElementById(id);card.scrollIntoView({behavior:'smooth',block:'start'});card.classList.add('anchor-focus');setTimeout(()=>card.classList.remove('anchor-focus'),1900);}
document.addEventListener('click',e=>{const expand=e.target.closest('[data-expand]'),related=e.target.closest('[data-related]'),source=e.target.closest('[data-source]');if(expand)toggleArticle(expand.dataset.expand);if(related)showRelated(related.dataset.related);if(source)openSource(source.dataset.source,source.dataset.block);});
$('#expand-all').addEventListener('click',()=>{const expanded=$('#expand-all').getAttribute('aria-pressed')!=='true';articles.forEach(a=>toggleArticle(a.id,expanded));});
$('#save-button').addEventListener('click',()=>{const saved=$('#save-button').getAttribute('aria-pressed')!=='true';$('#save-button').setAttribute('aria-pressed',String(saved));$('#save-button').innerHTML=saved?'<span>★</span>已收藏':'<span>☆</span>收藏';toast(saved?'已收藏':'已取消收藏');});
$('#copy-link').addEventListener('click',async()=>{try{await navigator.clipboard.writeText(location.href);toast('页面链接已复制，此地址可在本机打开。');}catch{toast('请复制地址栏中的页面链接。');}});

// Complete source snapshots retain author, dates, all comments, links and images.
const sourceDialog=$('#source-dialog');let sourceReturnFocus=null;
function openSource(id,block){
  if(!sourceDialog.open)sourceReturnFocus=document.activeElement;
  const source=sourceMap.get(id);
  $('#source-dialog-title').textContent=source?source.title:`原帖目录 · ${WIKI_SOURCES.length} 篇`;
  if(!source){$('#source-content').innerHTML=`<p class="source-library-meta">2024—2026 年发布 · ${WIKI_SOURCES.reduce((sum,s)=>sum+s.commentCount,0)} 条评论与回复 · 历史归档 2026.10.05，23级统计补录于 2026.10.14</p><div class="source-library">${WIKI_SOURCES.map(s=>`<button data-source="${s.id}"><strong>${escapeHTML(s.title)}</strong><span>${escapeHTML(s.author)} · ${s.date.slice(0,10)} · ${s.commentCount} 条评论与回复</span></button>`).join('')}</div>`;}
  else{
    const related=articles.filter(a=>a.refs.some(r=>r[0]===id));
    $('#source-content').innerHTML=`<div class="source-original-meta"><button id="back-to-sources">← 全部原帖</button><a href="${source.url}" target="_blank" rel="noopener noreferrer">前往集市原帖 ↗</a></div><p class="source-library-meta">${escapeHTML(source.author)} · ${source.date} · ${source.commentCount} 条评论与回复</p>${related.length?`<details class="source-related"><summary>本帖整理出的 ${related.length} 篇主题文章</summary>${related.map(a=>`<button data-source-related="${a.id}">${escapeHTML(a.title)} ↗</button>`).join('')}</details>`:''}<div class="source-original">${source.blocks.filter(b=>Number(b.id.slice(1))>=10).map(b=>{
      const isMarker=/^(评论 \d+|回复 \d+\.\d+|评论及楼中楼回复)/.test(b.text),isTime=/^\d{4}-\d{2}-\d{2}.*(?:评论|回复)编号/.test(b.text);
      const links=b.links.filter(l=>/^https?:\/\//.test(l.url));
      return `<div id="source-${source.id}-${b.id}" class="source-block ${isMarker?'source-comment-marker':''} ${isTime?'source-comment-time':''}">${b.text?`<p>${escapeHTML(b.text)}</p>`:''}${links.map(l=>`<a href="${escapeHTML(l.url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(l.text||l.url)} ↗</a>`).join('')}${b.images.map(url=>`<a class="source-image" href="${url}" target="_blank" rel="noopener"><img src="${url}" alt="${escapeHTML(source.title)}的原帖附图" loading="lazy"></a>`).join('')}</div>`;
    }).join('')}</div>`;
    $('#back-to-sources').addEventListener('click',()=>openSource());
    $$('[data-source-related]').forEach(b=>b.addEventListener('click',()=>{closeSource();showRelated(b.dataset.sourceRelated);}));
  }
  if(!sourceDialog.open)sourceDialog.showModal();
  sourceDialog.scrollTop=0;
  if(block)requestAnimationFrame(()=>{const target=document.getElementById(`source-${id}-${block}`);target?.scrollIntoView({block:'start'});target?.classList.add('source-target');});
}
function closeSource(){sourceDialog.close();sourceReturnFocus?.focus({preventScroll:true});}
$('#source-directory').addEventListener('click',()=>openSource());
$('#close-source').addEventListener('click',closeSource);
sourceDialog.addEventListener('click',e=>{if(e.target===sourceDialog){const r=sourceDialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeSource();}});

const responsiveComments=matchMedia('(max-width:1020px)');
function commentsOpen(open){if(responsiveComments.matches){document.body.classList.toggle('comments-mobile-open',open);document.body.classList.remove('comments-hidden');}else{document.body.classList.toggle('comments-hidden',!open);document.body.classList.remove('comments-mobile-open');}$('#toggle-comments').setAttribute('aria-expanded',String(open));}
$('#toggle-comments').addEventListener('click',()=>commentsOpen($('#toggle-comments').getAttribute('aria-expanded')!=='true'));
$('#close-comments').addEventListener('click',()=>commentsOpen(false));
responsiveComments.addEventListener('change',()=>{document.body.classList.remove('comments-mobile-open','comments-hidden');$('#toggle-comments').setAttribute('aria-expanded',String(!responsiveComments.matches));});
$('#toggle-comments').setAttribute('aria-expanded',String(!responsiveComments.matches));
$('.mobile-outline-toggle').addEventListener('click',()=>{const open=document.body.classList.toggle('outline-mobile-open');$('.mobile-outline-toggle').setAttribute('aria-expanded',String(open));});
$$('.outline a').forEach(a=>a.addEventListener('click',()=>{document.body.classList.remove('outline-mobile-open');$('.mobile-outline-toggle').setAttribute('aria-expanded','false');}));
const observedSections=$$('[data-section]');
let lastSection='';
function updateOutline(){let current='top';for(const section of observedSections)if(section.getBoundingClientRect().top<190)current=section.id;$$('.outline-link').forEach(a=>a.classList.toggle('active',a.getAttribute('href')===`#${current}`));if(current!==lastSection){lastSection=current;const active=$('.outline-link.active'),outline=$('.outline');if(active&&outline.offsetHeight){const ar=active.getBoundingClientRect(),or=outline.getBoundingClientRect();if(ar.bottom>or.bottom-20||ar.top<or.top+15)outline.scrollTo({top:outline.scrollTop+ar.top-or.top-70,behavior:'smooth'});}}}
window.addEventListener('scroll',updateOutline,{passive:true});

// Presentation comments are fictional and stay separate from the source archive.
function makeDemoComments(){return (window.WIKI_DEMO_COMMENTS||[]).map((seed,i)=>{const anchor=$(`[data-anchor="${seed.anchor}"]`),start=anchor?.textContent.indexOf(seed.quote)??-1;if(start<0)return null;return {...seed,id:String(i+1),start,end:start+seed.quote.length,simulated:true};}).filter(Boolean);}
const discussionBridge=window.iwikiDiscussion;
let serverReplies=[],submitting=false;
let comments=discussionBridge?[]:makeDemoComments(),activeComment=null,filter='open',candidateSelection=null,pendingSelection=null,highlightRanges=[];
const commentAuthor=()=> 'Ch1pmunk';
function commentAnchor(id){return $$('[data-anchor]').find(n=>n.dataset.anchor===id);}
function mapComment(c){
 let a={};try{const value=JSON.parse(c.anchorJson||'{}');if(value&&typeof value==='object'&&!Array.isArray(value))a=value;}catch{}
 const articleId=typeof a.articleId==='string'?a.articleId:String(c.hash||'').replace(/^#/,'');
 let anchor=typeof a.anchor==='string'?commentAnchor(a.anchor):null;
 const target=/^[a-z][a-z0-9-]*$/.test(articleId)?document.getElementById(articleId):null;
 if(!target||!target.matches('.experience-card,.faq-item,.topic-section')||anchor&&!target.contains(anchor))anchor=null;
 if(!anchor&&target)anchor=[...target.querySelectorAll('[data-anchor]')].find(n=>c.quote&&n.textContent.includes(c.quote));
 const quote=String(c.quote||''),start=Number.isInteger(a.start)&&a.start>=0?a.start:anchor?.textContent.indexOf(quote)??0;
 return {id:String(c.id),articleId,anchor:anchor?.dataset.anchor||'',quote,start,end:start+quote.length,message:c.content,date:c.createdAt?new Date(c.createdAt).toLocaleString('zh-CN'):'',type:c.commentType,resolved:!!c.resolved};
}
let discussionLoad=0;
async function loadDiscussion(){
 const version=++discussionLoad,data=await discussionBridge.list();if(version!==discussionLoad)return;const rows=Array.isArray(data.comments)?data.comments:[];
 serverReplies=rows.filter(c=>c.parentId!=null&&c.parentId!=='');comments=rows.filter(c=>c.parentId==null||c.parentId==='').map(mapComment);renderComments();updateHighlights();
}
function repliesFor(id,seen=new Set()){
 if(seen.has(id))return '';seen.add(id);
 return serverReplies.filter(r=>String(r.parentId)===id).map(r=>`<div class="comment-message"><div class="comment-date">Ch1pmunk · ${escapeHTML(r.createdAt?new Date(r.createdAt).toLocaleString('zh-CN'):'')}</div><p>${escapeHTML(r.content)}</p>${repliesFor(String(r.id),new Set(seen))}</div>`).join('');
}
function renderComments(){
  const visible=comments.filter(c=>filter==='all'||!c.resolved);
  $('#comment-list').innerHTML=visible.length?visible.map(c=>`<article class="comment-card ${c.id===activeComment?'active':''} ${c.resolved?'resolved':''}" data-comment="${escapeHTML(c.id)}" tabindex="0" aria-label="定位评论：${escapeHTML(c.quote)}"><blockquote class="comment-quote">${escapeHTML(c.quote)}</blockquote><div class="comment-author-row">${c.type==='question'?'<img class="comment-avatar" src="../../default-avatars/4.jpg" alt="Ch1pmunk 的头像" loading="lazy">':`<span class="comment-avatar">${escapeHTML([...commentAuthor(c)][0])}</span>`}<div><div class="comment-author">${escapeHTML(commentAuthor(c))}</div><div class="comment-date">${escapeHTML(c.date)}</div></div>${c.resolved?'<span class="resolved-badge">已解决</span>':''}</div>${c.type==='question'?'<span class="demo-comment-badge">提问</span>':''}<p class="comment-message">${escapeHTML(c.message)}</p>${repliesFor(c.id)}<div class="comment-actions"><span>点击定位到正文</span><button class="resolve-comment" data-resolve="${escapeHTML(c.id)}">${c.resolved?'重新打开':'标记解决'}</button></div></article>`).join(''):'<div class="comments-empty">暂无待讨论评论。<br>可以划选正文，留下补充或疑问。</div>';
  $$('.comment-count').forEach(el=>el.textContent=comments.length);$('#open-count').textContent=comments.filter(c=>!c.resolved).length;
  $$('[data-comment]').forEach(card=>{card.addEventListener('click',e=>{if(!e.target.closest('[data-resolve]'))focusComment(card.dataset.comment,true);});card.addEventListener('keydown',e=>{if(e.target===card&&(e.key==='Enter'||e.key===' ')){e.preventDefault();focusComment(card.dataset.comment,true);}});});
  $$('[data-resolve]').forEach(button=>button.addEventListener('click',async e=>{e.stopPropagation();const c=comments.find(c=>c.id===button.dataset.resolve);if(!c||button.disabled)return;button.disabled=true;try{if(discussionBridge){await discussionBridge.resolve(c.id,!c.resolved);await loadDiscussion();}else{c.resolved=!c.resolved;renderComments();updateHighlights();}}catch(error){toast(error.message||'暂时无法更新讨论状态。');}finally{button.disabled=false;}}));
}
function rangeForComment(c){
  const anchor=commentAnchor(c.anchor);if(!anchor)return null;
  const walker=document.createTreeWalker(anchor,NodeFilter.SHOW_TEXT);let node,offset=0,startNode,endNode,startOffset,endOffset;
  while(node=walker.nextNode()){const next=offset+node.textContent.length;if(!startNode&&c.start>=offset&&c.start<=next){startNode=node;startOffset=c.start-offset;}if(c.end>=offset&&c.end<=next){endNode=node;endOffset=c.end-offset;break;}offset=next;}
  if(!startNode||!endNode)return null;const range=document.createRange();range.setStart(startNode,startOffset);range.setEnd(endNode,endOffset);return range.toString()===c.quote?range:null;
}
function updateHighlights(){
  highlightRanges=comments.filter(c=>!c.resolved).map(c=>({c,range:rangeForComment(c)})).filter(item=>item.range);
  if(!globalThis.Highlight||!CSS.highlights)return;
  CSS.highlights.set('discussion',new Highlight(...highlightRanges.map(item=>item.range)));const active=highlightRanges.find(item=>item.c.id===activeComment);CSS.highlights.set('active-discussion',new Highlight(...(active?[active.range]:[])));
}
function focusComment(id,scrollDocument){
  const c=comments.find(c=>c.id===id);if(!c)return;activeComment=id;if(c.resolved&&filter==='open')setFilter('all');commentsOpen(true);renderComments();
  const anchor=commentAnchor(c.anchor),article=anchor?.closest('.experience-card'),details=anchor?.closest('details');if(article)toggleArticle(article.id,true);if(details)details.open=true;
  if(scrollDocument&&anchor){anchor.scrollIntoView({behavior:'smooth',block:'center'});anchor.classList.add('anchor-focus');setTimeout(()=>anchor.classList.remove('anchor-focus'),1900);}
  updateHighlights();const card=$$('[data-comment]').find(n=>n.dataset.comment===id);if(card){const scroll=$('.comments-scroll');scroll.scrollTo({top:scroll.scrollTop+card.getBoundingClientRect().top-scroll.getBoundingClientRect().top-8,behavior:'smooth'});}
}
function setFilter(value){filter=value;$$('[data-filter]').forEach(b=>{const active=b.dataset.filter===value;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));});renderComments();}
$$('[data-filter]').forEach(b=>b.addEventListener('click',()=>setFilter(b.dataset.filter)));
function hideSelectionToolbar(){$('#selection-toolbar').hidden=true;}
function inspectSelection(){
  const selection=window.getSelection();if(!selection||selection.isCollapsed||selection.rangeCount===0){hideSelectionToolbar();return;}
  const range=selection.getRangeAt(0),startElement=range.startContainer.nodeType===1?range.startContainer:range.startContainer.parentElement,endElement=range.endContainer.nodeType===1?range.endContainer:range.endContainer.parentElement;
  const startAnchor=startElement.closest('[data-anchor]'),endAnchor=endElement.closest('[data-anchor]');
  if(!startAnchor||startAnchor!==endAnchor||!startAnchor.closest('.document')){hideSelectionToolbar();if(startAnchor&&endAnchor&&startAnchor!==endAnchor)toast('请在同一段正文内划选文字。');return;}
  const before=range.cloneRange();before.selectNodeContents(startAnchor);before.setEnd(range.startContainer,range.startOffset);const raw=range.toString();if(!raw.trim()){hideSelectionToolbar();return;}
  candidateSelection={articleId:startAnchor.closest('.experience-card,.faq-item,.topic-section')?.id,anchor:startAnchor.dataset.anchor,start:before.toString().length,end:before.toString().length+raw.length,quote:raw};
  const rect=range.getBoundingClientRect(),toolbar=$('#selection-toolbar');toolbar.hidden=false;toolbar.style.left=`${Math.min(Math.max(8,rect.left+rect.width/2-toolbar.offsetWidth/2),innerWidth-toolbar.offsetWidth-8)}px`;toolbar.style.top=`${Math.max(64,rect.top-toolbar.offsetHeight-9)}px`;
}
$('.document').addEventListener('mouseup',()=>setTimeout(inspectSelection,0));
document.addEventListener('selectionchange',()=>{if(!getSelection()||getSelection().isCollapsed)hideSelectionToolbar();});
$('.document').addEventListener('keyup',e=>{if(e.shiftKey||e.key==='Shift')inspectSelection();});
document.addEventListener('touchend',()=>setTimeout(inspectSelection,100));
document.addEventListener('pointerdown',e=>{if(!e.target.closest('.selection-toolbar')&&!e.target.closest('.document'))hideSelectionToolbar();});
window.addEventListener('scroll',hideSelectionToolbar,{passive:true});
$('#selection-comment').addEventListener('mousedown',e=>e.preventDefault());
$('#selection-comment').addEventListener('click',()=>{if(!candidateSelection)return;pendingSelection={...candidateSelection};commentsOpen(true);$('#selected-quote').textContent=pendingSelection.quote;$('#comment-composer').hidden=false;$('#submit-comment').disabled=!$('#comment-input').value.trim();hideSelectionToolbar();getSelection()?.removeAllRanges();$('#comment-composer').scrollIntoView({block:'nearest',behavior:'smooth'});$('#comment-input').focus({preventScroll:true});});
$('#comment-input').addEventListener('input',()=>$('#submit-comment').disabled=submitting||!$('#comment-input').value.trim());
function cancelComment(){if(submitting)return;$('#comment-composer').hidden=true;$('#comment-input').value='';pendingSelection=null;hideSelectionToolbar();}
$('#cancel-comment').addEventListener('click',cancelComment);
$('#submit-comment').addEventListener('click',async()=>{
 const message=$('#comment-input').value.trim();if(!message||!pendingSelection||submitting)return;
 const selection={...pendingSelection},type=$('#comment-type').value==='question'?'question':'comment';
 submitting=true;$('#submit-comment').disabled=true;$('#cancel-comment').disabled=true;
 try{
  let c;
  if(discussionBridge){
   const target=document.getElementById(selection.articleId);if(!/^[a-z][a-z0-9-]*$/.test(selection.articleId)||!target)throw new Error('请选择正文中的文字。');
   const title=target.querySelector('h2,h3')?.textContent||document.title;
   const result=await discussionBridge.create({hash:'#'+selection.articleId,title,quote:selection.quote,content:message,commentType:type,anchorJson:JSON.stringify(selection)});
   if(!result.comment)throw new Error('发布未成功，请重试。');c=mapComment(result.comment);
  }else c={id:'local-'+Date.now(),...selection,author:'Ch1pmunk',date:new Date().toLocaleString('zh-CN'),message,type,resolved:false};
  comments.push(c);activeComment=c.id;submitting=false;cancelComment();setFilter('open');updateHighlights();
  if(discussionBridge)try{await loadDiscussion();}catch{toast('已发布，讨论列表暂时无法刷新。');return;}
  focusComment(c.id,false);toast(type==='question'?'提问已发布到 QA 广场。':'评论已发布。');
 }catch(error){toast(error.message||'发布失败，请重试。');}
 finally{submitting=false;$('#submit-comment').disabled=!$('#comment-input').value.trim();$('#cancel-comment').disabled=false;}
});
$('.document').addEventListener('click',e=>{if(getSelection()?.toString()||e.target.closest('button,a'))return;for(const item of highlightRanges)if([...item.range.getClientRects()].some(r=>e.clientX>=r.left&&e.clientX<=r.right&&e.clientY>=r.top&&e.clientY<=r.bottom)){focusComment(item.c.id,false);break;}});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!sourceDialog.open){hideSelectionToolbar();cancelComment();document.body.classList.remove('outline-mobile-open');$('.mobile-outline-toggle').setAttribute('aria-expanded','false');if(responsiveComments.matches)commentsOpen(false);}});
window.addEventListener('resize',()=>{hideSelectionToolbar();updateHighlights();});
renderComments();updateHighlights();updateOutline();
if(discussionBridge)loadDiscussion().catch(error=>toast(error.message||'讨论暂时无法加载。'));
// A shared link to an article opens its full text; a FAQ link opens its answer.
function activateHashTarget(){if(!location.hash)return;let id;try{id=decodeURIComponent(location.hash.slice(1));}catch{return;}const target=document.getElementById(id);if(target?.classList.contains('experience-card'))toggleArticle(target.id,true);if(target?.classList.contains('faq-item'))target.open=true;requestAnimationFrame(()=>target?.scrollIntoView({block:'start'}));}
window.addEventListener('hashchange',activateHashTarget);
activateHashTarget();
