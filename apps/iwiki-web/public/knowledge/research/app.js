(() => {
  'use strict';
  const D = window.RESEARCH_DATA;
  const $ = (s, root = document) => root.querySelector(s);
  const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const icon = name => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const typeLabels = {direction:'研究方向',teacher:'导师',paper:'论文解读',course:'课程'};
  const collection = {direction:D.directions,teacher:D.teachers,paper:D.papers,course:D.courses};
  const getEntity = (kind,id) => collection[kind]?.[id];
  const keyOf = (kind,id) => `${kind}:${id}`;
  const href = (kind,id) => `#/${kind}/${encodeURIComponent(id)}`;
  const link = (kind,id,text) => getEntity(kind,id) ? `<a class="entity-link" href="${href(kind,id)}" data-entity="${keyOf(kind,id)}">${esc(text || getEntity(kind,id).name)}</a>` : esc(text || id);
  const external = (url,text) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text)} ${icon('external')}</a>`;
  const source = id => D.sources[id] ? external(D.sources[id].url,D.sources[id].label) : '';
  const iconFor = kind => ({direction:'network',teacher:'user',paper:'file',course:'book'}[kind]);
  function readStore(name,fallback) { try { return JSON.parse(localStorage.getItem(`iwiki-research-v1:${name}`)) ?? fallback; } catch { return fallback; } }
  function saveStore(name,value) { try { localStorage.setItem(`iwiki-research-v1:${name}`,JSON.stringify(value)); } catch { toast('当前浏览器无法保存本地记录。'); } }
  const seedDiscussions = [
    {id:'demo-blockchain-1',page:'direction:blockchain',anchor:'blockchain-definition',quote:'研究如何发现区块链系统中的漏洞',start:0,type:'question',author:'软件工程大二学生',sample:true,text:'我还没有学过机器学习，可以先从图算法和转账数据开始了解这个方向吗？',answer:'可以。先理解账户、交易和地址关系怎样组成图，再补分类、异常检测等基础。',resolved:true,date:'展示示例'},
    {id:'demo-blockchain-2',page:'direction:blockchain',anchor:'blockchain-question-0-0',quote:'先把想得到的结果说清楚',start:0,type:'question',author:'2027级推免生',sample:true,text:'智能反欺诈和区块链安全有什么区别？它们使用的数据会一样吗？',answer:'两者会共享交易、地址和合约等数据，但问题目标不同：安全研究可能定位漏洞或攻击路径，反欺诈更关注可疑账户、资金网络和风险识别。实际论文还要继续核对标签、时间范围与评价指标。',resolved:true,date:'展示示例'},
    {id:'demo-blockchain-3',page:'direction:blockchain',anchor:'blockchain-question-1-0',quote:'研究通常从现有方法的一个限制出发',start:0,type:'question',author:'数据科学本科生',sample:true,text:'如果模型把一个地址判为高风险，怎样判断它不是只记住了训练数据？',answer:'可以检查时间外测试、不同数据集迁移、简单基线、消融实验和错误案例。高风险评分仍是分析线索，不等同于对真实身份或违法行为的最终认定。',resolved:false,date:'展示示例'},
    {id:'demo-wu-1',page:'teacher:wu',anchor:'official-wu-block-006',quote:'本科实习生和交流生',start:0,type:'question',author:'中大软件工程本科生',sample:true,text:'本科生想提前接触这个课题组，通常应该先准备哪些能力？',answer:'从公开方向看，可以先准备程序设计、数据结构、机器学习或图学习基础，并尝试复现一篇相关论文。官网只说明招收本科实习生和交流生，具体年级、任务与名额需要按页面联系方式进一步确认。',resolved:true,date:'展示示例'},
    {id:'demo-wu-2',page:'teacher:wu',anchor:'official-wu-block-002',quote:'区块链数据共享平台Xblock',start:0,type:'question',author:'信息安全方向学生',sample:true,text:'如果更喜欢做系统和工程开发，而不是纯算法，还有适合参与的研究问题吗？',answer:'公开资料中既有链上安全、交易图分析，也提到 Xblock 平台开发。工程能力可以用于数据管线、分析工具和实验系统，但实际选题仍要结合课题组当前项目与导师安排。',resolved:false,date:'展示示例'},
    {id:'demo-wu-3',page:'teacher:wu',anchor:'official-wu-block-009',quote:'组内气氛融洽，活动丰富',start:0,type:'comment',author:'准备申请的同学',sample:true,text:'希望后续能补充组会频率、本科生通常怎样参与，以及不同研究方向由哪些同学负责。',answer:'这是很适合在交流时继续询问的问题。',resolved:false,date:'展示示例'}
  ];
  let discussions = window.iwikiDiscussion ? [] : readStore('discussions',seedDiscussions);
  if(!Array.isArray(discussions)) discussions = seedDiscussions;
  discussions = discussions.filter(d=>d && d.id!=='example-1' && typeof d.id==='string' && typeof d.page==='string' && typeof d.text==='string' && typeof d.quote==='string');
  if(!window.iwikiDiscussion) seedDiscussions.forEach(example=>{if(!discussions.some(d=>d.id===example.id))discussions.push(example);});
  let notes = readStore('notes',{}); if(!notes || typeof notes!=='object' || Array.isArray(notes)) notes={};
  let favorites = readStore('favorites',[]); if(!Array.isArray(favorites)) favorites=[];
  const materials = {};
  let current = {kind:'directions',id:''}, contextTab='discussion', paperFilter='all';
  let selected = null, commentDraft = null, activeComment = null, observer, toastTimer, previewTimer;
  let pptDeck = null, slideIndex = 0;
  const baseEdges=[];
  function edge(from,to,label,reverse) { if(!baseEdges.some(e=>e.from===from&&e.to===to&&e.label===label)) baseEdges.push({from,to,label,reverse}); }
  Object.entries(D.teachers).forEach(([id,t])=>t.directions.forEach(d=>edge(keyOf('teacher',id),keyOf('direction',d),'研究方向','相关导师')));
  Object.entries(D.directions).forEach(([id,d])=>d.papers.forEach(p=>edge(keyOf('direction',id),keyOf('paper',p),'代表工作','收录于')));
  Object.entries(D.papers).forEach(([id,p])=>p.teachers.forEach(t=>edge(keyOf('paper',id),keyOf('teacher',t),'共同作者','代表论文')));
  Object.entries(D.courses).forEach(([id,c])=>{c.teachers.forEach(t=>edge(keyOf('course',id),keyOf('teacher',t),'任课教师','讲授课程'));c.directions.forEach(d=>edge(keyOf('course',id),keyOf('direction',d),'关联方向','学习基础'));});
  function ensureMention(from,to,label='正文提及',reverse='被提及于') {
    if(!baseEdges.some(e=>(e.from===from&&e.to===to)||(e.from===to&&e.to===from)))edge(from,to,label,reverse);
  }
  Object.entries(D.papers).forEach(([id,p])=>p.directions.forEach(d=>ensureMention(keyOf('paper',id),keyOf('direction',d),'关联方向','相关论文')));
  Object.entries(D.directions).forEach(([id,d])=>[...d.questions,...d.prerequisites,...d.learning].forEach(r=>{
    const from=keyOf('direction',id);
    if(r.related)ensureMention(from,keyOf('direction',r.related),'关联方向','被提及于');
    if(r.course)ensureMention(from,keyOf('course',r.course),'学习入口','学习基础');
    if(r.paper)ensureMention(from,keyOf('paper',r.paper));
  }));
  function allEdges() {
    const edges=[...baseEdges];
    Object.entries(notes).forEach(([from,text])=>{
      if(typeof text!=='string') return;
      for(const match of text.matchAll(/\[\[(direction|teacher|paper|course):([a-z0-9-]+)(?:\|[^\]]+)?\]\]/g)) {
        if(getEntity(match[1],match[2])) edges.push({from,to:keyOf(match[1],match[2]),label:'正文提及',reverse:'被提及于'});
      }
    });
    return edges;
  }
  function related(key) {
    const result=[];
    allEdges().forEach(e=>{
      if(e.from===key) result.push({key:e.to,label:e.label});
      if(e.to===key) result.push({key:e.from,label:e.reverse});
    });
    return result.filter((r,i,a)=>a.findIndex(x=>x.key===r.key&&x.label===r.label)===i);
  }
  function splitKey(key) { const [kind,id]=key.split(':');return {kind,id}; }
  function currentKey() { return keyOf(current.kind,current.id); }
  const directionTeachers = id => Object.entries(D.teachers).filter(([teacher,t])=>t.directions.includes(id)||D.directions[id].papers.some(p=>D.papers[p].teachers.includes(teacher))).map(([key])=>key);
  Object.entries(D.directions).forEach(([id])=>directionTeachers(id).forEach(teacher=>ensureMention(keyOf('teacher',teacher),keyOf('direction',id),'相关成果领域','有相关成果的导师')));
  Object.entries(D.papers).forEach(([id,p])=>(p.citations||[]).forEach(c=>(D.teachers[c.teacher].directionAliases||[]).forEach(([dir,label])=>{if(c.block.text.includes(label))ensureMention(keyOf('paper',id),keyOf('direction',dir));})));
  for(const [kind,items] of [['teacher',D.teachers],['direction',D.directions]])Object.entries(items).forEach(([id,item])=>{
    for(const pid of item.papers){const p=D.papers[pid],owner=keyOf(kind,id);
      p.teachers.forEach(t=>{if(owner!==keyOf('teacher',t))ensureMention(owner,keyOf('teacher',t),'收录成果作者','成果收录于');});
      (p.citations||[]).forEach(c=>(D.teachers[c.teacher].directionAliases||[]).forEach(([dir,label])=>{if(c.block.text.includes(label)&&owner!==keyOf('direction',dir))ensureMention(owner,keyOf('direction',dir));}));
    }
  });
  function para(id,text,classes='prose') { return `<p class="${classes} annotatable" data-anchor="${esc(id)}">${text}</p>`; }
  function section(id,number,title,body,aside='') { return `<section class="doc-section" id="${id}" data-section><div class="section-heading"><span class="number">${number}</span><h2>${title}</h2>${aside?`<span class="section-aside">${aside}</span>`:''}</div>${body}</section>`; }
  function docTop() { return `<div class="document-topline"><span class="doc-type">${icon('file')}万能文档 VT <span>· ${typeLabels[current.kind]}</span></span><div class="doc-actions"><button data-action="favorite" aria-pressed="${favorites.includes(currentKey())}">${icon('star')}收藏</button><button data-action="share">${icon('link')}分享</button><button data-action="edit">${icon('edit')}编辑</button></div></div>`; }
  function meta(reading) { return `<div class="doc-meta"><span class="editor-dot">编</span><span>公开资料整理</span><span class="separator">·</span><span>${D.updated}</span><span class="separator">·</span><span>${reading}</span></div>`; }
  function hero(d) { return `<header class="hero"><div class="eyebrow"><span class="type-badge ${d.color||''}">${typeLabels[current.kind]}</span><span>${esc(d.english||'SCHOOL OF SOFTWARE ENGINEERING')}</span></div><h1>${esc(d.name)}</h1><p class="hero-subtitle">${esc(d.subtitle||d.definition||'')}</p>${meta('约 6 分钟阅读')}</header>`; }
  function footer(ids) { return `<footer class="doc-footer"><details><summary>${icon('link')}资料来源 ${icon('chevron')}</summary><ol class="source-list">${[...new Set(ids)].filter(id=>D.sources[id]).map(id=>`<li>${source(id)}</li>`).join('')}</ol><p>中文解读依据标注的公开资料整理，引用原文可进一步核对。</p></details><p class="footer-note">资料会持续变化。发现过时或不准确的内容，可以划线评论或提问。</p></footer>`; }
  const categories={classic:'经典基础',recent:'近期进展',local:'学院成果'};
  function guideBody(id) {
    const p=D.papers[id],g=p.digest;
    if(!g)return '';
    const block=(label,text,k)=>`<div class="guide-part"><h4>${label}</h4>${para(`guide-${id}-${k}`,esc(text),'guide-prose')}</div>`;
    return '<div class="guide-status">摘要导读</div>'
      +block('解决什么问题',g.problem,'problem')+block('作者怎么做',g.approach,'approach')+block('结论与适用边界',g.conclusion,'conclusion')
      +`<div class="source-line">整理依据：${esc(p.basis)} · ${source(p.source)}</div>`;
  }
  function originalBlock(teacher,block) {
    const aliases=[...(D.teachers[teacher].directionAliases||[])].sort((a,b)=>b[1].length-a[1].length);
    const escapeReg=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    let text='';let cursor=0;
    const pattern=aliases.length?new RegExp(aliases.map(a=>escapeReg(a[1])).join('|'),'g'):null;
    if(pattern){for(const m of block.text.matchAll(pattern)){text+=esc(block.text.slice(cursor,m.index));text+=link('direction',aliases.find(a=>a[1]===m[0])[0],m[0]);cursor=m.index+m[0].length;}}
    text+=esc(block.text.slice(cursor));
    if(/SSE\d{3,4}/.test(block.text))text=text.replace(/(?=SSE\d{3,4})/g,'<br>').replace(/^<br>/,'');
    const images=(block.images||[]).map(img=>`<figure class="official-image"><img src="${img.url.includes('screenshot-20240314')?'media/su-contact.png':esc(img.url)}" alt="${esc(img.alt||'官网资料图片')}"><figcaption>${external(img.url,'官网原始图片')}${img.title?' · '+esc(img.title):''}</figcaption></figure>`).join('');
    const resources=(block.links||[]).length?`<div class="official-links">${block.links.map(l=>external(l.url,l.label)).join('')}</div>`:'';
    return `<div class="official-block ${block.heading?'official-subheading':''}" data-source-block="${teacher}:${block.id}">${block.text?para(`official-${teacher}-${block.id}`,text,'official-text'):''}${resources}${images}</div>`;
  }
  function originalGroup(teacher,key) {
    const t=D.teachers[teacher],groups=t.sourceGroups.filter(g=>g.key===key);if(!groups.length)return '';
    return `<div class="official-group">${groups.flatMap(g=>g.blockIds).map(id=>originalBlock(teacher,t.official.blocks.find(b=>b.id===id))).join('')}</div>`;
  }
  function choosePreview(ids,preferred=[]) {
    const ordered=[...new Set([...preferred.filter(id=>ids.includes(id)),...ids])],chosen=[],topics=new Set(),fields=new Set();
    const pick=id=>{const p=D.papers[id];chosen.push(id);topics.add(p.topic||p.directions[0]);fields.add((p.topic||p.directions[0])+':'+p.facet);};
    for(const id of ordered){const p=D.papers[id];if(!topics.has(p.topic||p.directions[0]))pick(id);if(chosen.length===3)break;}
    for(const id of ordered){if(chosen.length>=3)break;const p=D.papers[id],field=(p.topic||p.directions[0])+':'+p.facet;if(!chosen.includes(id)&&!fields.has(field))pick(id);}
    for(const id of ordered){if(chosen.length>=3)break;if(!chosen.includes(id))chosen.push(id);}
    return chosen;
  }
  function paperCitation(id) {
    const p=D.papers[id];
    return p.citations?.length?`<details class="citation-detail"><summary>官网完整著录 · 作者、年份、会议与标注</summary>${p.citations.map(c=>originalBlock(c.teacher,c.block)).join('')}</details>`:'';
  }
  function paperTitleCard(id) {
    const p=D.papers[id];
    return `<article class="paper-card paper-title-card" id="paper-card-${id}" data-reading-mode="title"><div class="paper-top"><span>${esc(p.venue)} · ${esc(p.year)}</span><span class="facet-label">仅题名</span></div><h3>${link('paper',id,p.translatedTitle||p.title)}</h3><div class="paper-original">${esc(p.original)}</div>${paperCitation(id)}</article>`;
  }
  function paperCard(id) {
    const p=D.papers[id];if(!p.digest)return paperTitleCard(id);
    return `<article class="paper-card" id="paper-card-${id}" data-reading-mode="digest"><div class="paper-top"><span class="paper-category ${p.category}">${categories[p.category]}</span><span>${esc(p.venue)} · ${esc(p.year)}</span>${p.facet?`<span class="facet-label">${esc(p.facet)}</span>`:''}</div><h3><a href="${href('paper',id)}" data-entity="paper:${id}">${esc(p.title)}</a></h3><div class="paper-original">${esc(p.original)}</div>${para(`summary-${id}`,esc(p.summary),'paper-summary')}<div class="paper-expanded" id="expanded-${id}" hidden>${guideBody(id)}</div>${paperCitation(id)}<div class="paper-bottom"><button data-action="expand-paper" data-paper="${id}" aria-expanded="false">展开摘要导读 ${icon('chevron')}</button><a href="${href('paper',id)}">进入论文文档 ${icon('arrow')}</a>${external(D.sources[p.source].url,'摘要来源')}${p.pdf?`<button data-action="pdf" data-paper="${id}">文档内预览 ${icon('file')}</button>`:''}${p.teachers.length?`<span class="author-link">${p.teachers.map(t=>link('teacher',t)).join('、')}</span>`:''}</div></article>`;
  }
  function paperList(ids,filterable=true) {
    const filtered=ids.filter(id=>!filterable||paperFilter==='all'||D.papers[id].category===paperFilter);
    const t=!filterable?D.teachers[current.id]:null;
    return `${filterable?`<div class="paper-tabs" role="group" aria-label="代表工作筛选">${['all','classic','recent','local'].map(f=>`<button data-filter-paper="${f}" class="${f===paperFilter?'active':''}" aria-pressed="${f===paperFilter}">${f==='all'?'全部':categories[f]}<span>${f==='all'?ids.length:ids.filter(id=>D.papers[id].category===f).length}</span></button>`).join('')}</div>`:''}<div id="paper-list">${foldedPapers(filtered,t?.previewPapers||[],t?.selectedPapers||null)}</div>`;
  }
  function foldedPapers(ids,preferred=[],selectedIds=null) {
    const digestIds=ids.filter(id=>selectedIds?selectedIds.includes(id):Boolean(D.papers[id].digest));
    const pool=selectedIds?digestIds:(digestIds.length>=3?digestIds:ids);
    const preview=!selectedIds&&digestIds.length<3
      ? [...digestIds,...choosePreview(ids.filter(id=>!digestIds.includes(id)))].slice(0,3)
      : choosePreview(pool,[...preferred,...digestIds]);
    const rest=digestIds.filter(id=>!preview.includes(id));
    const archive=ids.filter(id=>!digestIds.includes(id)&&!preview.includes(id));
    const folded=(label,items,render,extra='')=>items.length?`<details class="all-papers ${extra}"><summary><span>${icon('file')}${label}</span>${icon('chevron')}</summary><div class="all-papers-body">${items.map(render).join('')}</div></details>`:'';
    const note=selectedIds?'':`<div class="paper-reading-note">从经典思路到学院成果，选择一项具体工作开始读。</div>`;
    return `${note}<div class="paper-preview-list">${preview.map(paperCard).join('')}</div><div class="paper-folded-lists">${folded(`展开其余 ${rest.length} 篇精选导读`,rest,paperCard,'selected-papers')}${folded(`其他论著 · ${archive.length} 项中文题名`,archive,paperTitleCard,'title-archive')}${ids.length<3?'<div class="source-status">当前收录不足三项，不用无关工作凑数。</div>':''}</div>`;
  }
  function teacherCard(id,direction) { const t=D.teachers[id];const declared=t.directions.includes(direction),focus=declared?(t.research.filter(r=>r.direction===direction).map(r=>r.name).join('、')||t.focus):'官网列示成果涉及此主题。'; return `<a class="teacher-card" href="${href('teacher',id)}" data-entity="teacher:${id}"><div class="teacher-card-top"><img class="teacher-photo" src="${t.photo}" alt="${esc(t.name)}"><div><h3>${t.name}</h3><div class="teacher-title">${t.title} · 软件工程学院</div></div>${icon('arrow')}</div><p class="teacher-focus">${esc(focus)}</p><div class="teacher-card-meta">${declared?'官网研究方向':'相关成果'} · ${t.papers.length} 项官网论著完整收录</div></a>`; }
  function directionDocument(id) {
    const d=D.directions[id];
    const example=`<div class="example"><div class="example-label">${icon('help')}举个例子</div><h3>${esc(d.example.title)}</h3>${para(`${id}-example`,esc(d.example.text))}<div class="example-flow">${d.example.steps.map((step,i)=>`${i?icon('arrow'):''}<span>${step}</span>`).join('')}</div>${d.example.caption?`<div class="caption">${esc(d.example.caption)}</div>`:''}</div>`;
    const questionPapers=choosePreview(d.papers);
    const questions=d.questions.map((q,i)=>{
      const paperId=q.paper||questionPapers[i]||questionPapers[0],paper=D.papers[paperId],digest=paper?.digest;
      const parts=[
        ['问题边界',q.text],
        ['关键难点',digest?.problem||d.intro],
        ['一种研究路径',digest?.approach||`先明确${d.name}的输入、输出与约束，再建立可复现的基线并逐步比较。`],
        ['怎样判断是否解决',digest?.conclusion||'在相同数据和任务条件下比较基线、错误案例、运行成本与适用范围，不能只看单一分数。']
      ];
      return `<details class="research-question"${i===0?' open':''}><summary><span class="question-mark">${String(i+1).padStart(2,'0')}</span><div><strong>${esc(q.title)}</strong><small>${esc(q.term)} · 展开查看问题边界、方法与证据</small></div>${icon('chevron')}</summary><div class="question-body"><div class="question-depth-grid">${parts.map(([label,text],j)=>`<article class="question-depth"><h4>${label}</h4>${para(`${id}-question-${i}-${j}`,esc(text),'question-depth-text')}</article>`).join('')}</div><div class="question-links">${paper?link('paper',paperId,`用《${paper.name}》作为具体案例`):''}${q.related?link('direction',q.related,'比较相邻研究方向'):''}</div></div></details>`;
    }).join('');
    const prerequisites=`<div class="prerequisite-list">${d.prerequisites.map(p=>`<div class="prerequisite"><div class="prerequisite-top"><strong>${p.course?link('course',p.course,p.name):p.related?link('direction',p.related,p.name):esc(p.name)}</strong><span>${esc(p.level)}</span></div><p>${esc(p.why)}</p></div>`).join('')}</div>`;
    const learning=`<div class="learning-steps">${d.learning.map((l,i)=>`<div class="learning-step"><span class="step-number">${i+1}</span><div><h3>${esc(l.name)}</h3><small>${esc(l.type)}</small></div><p>${esc(l.description)}</p>${l.course?link('course',l.course,'打开课程知识页'):l.paper?link('paper',l.paper,'阅读中文解读'):external(l.url,'打开学习材料')}</div>`).join('')}</div>`;
    return docTop()+hero(d)
      +section('overview','01','认识这个方向',para(`${id}-definition`,esc(d.definition),'definition')+para(`${id}-intro`,esc(d.intro))+example)
      +section('questions','02','这个方向有哪些研究问题',`<p class="section-lead">研究问题不只是一个问句。每个切入点都从问题边界、关键难点、研究路径和验证证据四层展开，并连接一项具体工作帮助理解。</p><div class="question-list">${questions}</div>`,`${d.questions.length} 个切入点`)
      +section('works','03','看看代表工作',`<p class="section-lead">从基础思路到近期方法，再看看学院老师的实际工作。</p>${paperList(d.papers)}`)
      +section('learning','04','从哪里开始学',`<p class="section-lead">先建立基本印象，再按想解决的问题补充知识。</p>${prerequisites}${learning}${materialsBlock()}`)
      +section('people','05','学院里面谁在做',`<div class="teacher-grid">${directionTeachers(id).map(t=>teacherCard(t,id)).join('')}</div><div class="section-tail">${icon('network')}由导师与研究方向的关系聚合，点击进入导师文档。</div>`)
      +customNotes()+continueExploring()+footer(d.sources);
  }
  function materialsBlock() {
    const files=materials[currentKey()]||[];
    return `<div class="materials-bar"><strong>文档材料</strong><button class="text-button" data-action="upload">${icon('plus')}添加材料</button></div><div class="materials-grid">${files.map((f,i)=>`<button class="material-card" data-action="material" data-index="${i}">${f.type.startsWith('image/')?`<img src="${f.url}" alt="${esc(f.name)}">`:`<span class="file-icon ${/ppt/i.test(f.name)?'ppt':''}">${/\.pdf$/i.test(f.name)?'PDF':/\.pptx?$/i.test(f.name)?'PPT':/\.mp4|\.webm$/i.test(f.name)?'视频':'文本'}</span>`}<strong>${esc(f.name)}</strong><small>${(f.size/1024/1024).toFixed(2)} MB · 点击预览</small></button>`).join('')}<button class="material-card material-add" data-action="upload">${icon('plus')}<span>添加海报 / PPT / PDF</span><small>在文档里一起阅读</small></button></div>`;
  }
  const fixedTeacherGroups=new Set(['intro','research','admission','training','works']);
  const resumeSummaries={biography:'任职经历与职业发展时间线',projects:'主持或参与的科研及产学合作项目',service:'期刊、会议与专业学会服务经历',teaching:'承担课程、教学工作与教学获奖情况',news:'课题组近期论文与学术进展',other:'教师公开的个人兴趣与其他信息',links:'个人主页、学术主页与公开平台'};
  function resumeCard(teacher,group) {
    const t=D.teachers[teacher],blocks=group.blockIds.map(id=>t.official.blocks.find(b=>b.id===id));
    const preview=resumeSummaries[group.key]||'教师官网公开的补充履历信息';
    return `<details class="resume-card"><summary><span class="resume-card-icon">${icon(group.key==='projects'?'file':group.key==='service'?'user':'book')}</span><span class="resume-card-copy"><strong>${esc(group.title)}</strong><em>${esc(preview)}</em></span>${icon('chevron')}</summary><div class="resume-card-body">${originalGroup(teacher,group.key)}</div></details>`;
  }
  function researchDirectionGrid(t) {
    return `<div class="research-direction-grid">${t.directionLabels.map((r,i)=>{const d=D.directions[r.direction];return `<a class="research-direction-card" href="${href('direction',r.direction)}" data-entity="direction:${r.direction}"><span class="direction-index">${String(i+1).padStart(2,'0')}</span><h3>${esc(r.label)}</h3><p>${esc(d?.definition||'打开方向文档，查看研究问题、代表工作和学习入口。')}</p><span class="direction-click">${icon('cursor')}点击查看 ${icon('arrow')}</span></a>`;}).join('')}</div>`;
  }
  function teacherDocument(id) {
    const t=D.teachers[id];
    const personHero=`<header class="hero teacher-identity"><div class="document-hero-person"><img class="portrait-large" src="${t.photo}" alt="${esc(t.name)}"><div><div class="identity-line"><h1>${t.name}</h1><span>${esc(t.title)}</span></div><div class="email-row"><a href="mailto:${t.email}">${t.email}</a><button data-action="copy-email" data-email="${t.email}">复制</button></div></div></div></header>`;
    const worksGroup=t.sourceGroups.find(g=>g.key==='works');
    const remainingWorks=worksGroup.blockIds.filter(block=>!t.papers.some(pid=>D.papers[pid].citations.some(c=>c.teacher===id&&c.block.id===block)));
    const extraGroups=t.sourceGroups.filter(g=>!fixedTeacherGroups.has(g.key));
    const courses=t.courses.length?`<div class="profile-courses"><strong>承担课程</strong><div>${t.courses.map(c=>link('course',c)).join('')}</div></div>`:'';
    const resume=`<div class="profile-introduction">${originalGroup(id,'intro')}${t.official.fields.map((f,i)=>para(`official-field-${id}-${i}`,esc(f.text),'official-text')).join('')}${courses}</div>${extraGroups.length?`<div class="resume-summary"><h3>更多履历</h3><p>点击卡片查看完整信息</p></div><div class="resume-card-grid">${extraGroups.map(g=>resumeCard(id,g)).join('')}</div>`:'<p class="empty-state">官网暂无其他简历信息。</p>'}`;
    const recruitment=`<div class="recruitment-grid"><article class="profile-info-card"><div class="profile-info-heading"><span>01</span><h3>招生与联系</h3></div>${t.sourceGroups.some(g=>g.key==='admission')?originalGroup(id,'admission'):'<p class="empty-state">暂无</p>'}</article><article class="profile-info-card"><div class="profile-info-heading"><span>02</span><h3>学生培养情况</h3></div>${t.sourceGroups.some(g=>g.key==='training')?originalGroup(id,'training'):'<p class="empty-state">暂无</p>'}</article></div>${materialsBlock()}`;
    return docTop()+personHero
      +section('research','01','研究方向',researchDirectionGrid(t))
      +section('resume','02','个人简历',resume)
      +section('recruitment','03','招生与学生培养',recruitment)
      +section('works','04','相关著作',`${remainingWorks.map(block=>originalBlock(id,t.official.blocks.find(b=>b.id===block))).join('')}${paperList(t.papers,false)}${t.supplementalPapers.length?`<details class="all-papers"><summary>补充阅读 · 非本页独立论著清单 ${icon('chevron')}</summary><div class="all-papers-body">${t.supplementalPapers.map(paperTitleCard).join('')}</div></details>`:''}`)
      +customNotes()+continueExploring()+footer([t.source,...t.papers.map(p=>D.papers[p].source)]);
  }
  function paperDocument(id) {
    const p=D.papers[id];
    return docTop()+`<header class="hero"><div class="eyebrow"><span class="type-badge">论文解读</span><span>${categories[p.category]} · ${p.venue} · ${p.year}</span></div><h1>${esc(p.digest?p.title:(p.translatedTitle||p.title))}</h1><div class="paper-original">${esc(p.original)}</div>${meta('解读依据：'+p.basis)}</header>`
      +section('overview','01',p.digest?'摘要导读':'中文题名与官网著录',guideBody(id)+(p.digest?`<div class="paper-reason">选读理由：${esc(p.selectionReason)}</div>`:'')+paperCitation(id))
      +section('materials','02','原始资料与附件',`<div class="question-links">${external(D.sources[p.source].url,'原始资料')}${p.code?external(p.code,'作者代码'):''}${p.pdf?`<button class="text-button" data-action="pdf" data-paper="${id}">${icon('file')}在文档内预览 PDF</button><a class="text-button" href="${p.pdf}" download>${icon('download')}下载原文 PDF</a>`:''}</div>${p.pdf?`<details class="research-question" style="margin-top:20px"><summary><span class="question-mark">${icon('file')}</span><div><strong>原文 PDF</strong><small>点击展开，直接在文档中阅读</small></div>${icon('chevron')}</summary><div style="padding:0 14px 15px"><object class="pdf-reader" data="${p.pdf}" type="application/pdf">${external(p.pdf,'打开 PDF')}</object></div></details>`:''}${p.note?`<p class="source-status">${esc(p.note)}</p>`:''}${materialsBlock()}`)
      +section('related','03','关联的方向与老师',`<div class="direction-chips">${p.directions.map(d=>`<a class="direction-chip" href="${href('direction',d)}" data-entity="direction:${d}">${icon('network')}${D.directions[d].name}</a>`).join('')}</div>${p.teachers.length?`<div class="teacher-grid" style="margin-top:20px">${p.teachers.map(t=>teacherCard(t,p.directions[0])).join('')}</div>`:`<p class="source-line">这项工作作为领域阅读材料收录，关联的学院导师暂无。</p>`}`)
      +customNotes()+continueExploring()+footer([p.source,...p.teachers.map(t=>D.teachers[t].source)]);
  }
  function courseDocument(id) {
    const c=D.courses[id];
    return docTop()+`<header class="hero"><div class="eyebrow"><span class="type-badge">课程知识页</span><span>LEARNING RESOURCE</span></div><h1>${esc(c.name)}</h1><p class="hero-subtitle">${esc(c.definition)}</p>${meta('课程与研究方向关联')}</header>`
      +section('overview','01','这门课与研究的联系',para(`${id}-description`,esc(c.description))+`<div class="question-links">${external(c.url,id==='algorithms'?'查看开放课程':'查看课程出处')}</div>`)
      +section('people','02','任课教师',`<div class="teacher-grid">${c.teachers.map(t=>teacherCard(t,c.directions[0])).join('')}</div>`)
      +section('related','03','用到这些知识的方向',`<div class="direction-chips">${c.directions.map(d=>`<a class="direction-chip" href="${href('direction',d)}" data-entity="direction:${d}">${icon('link')}${D.directions[d].name}</a>`).join('')}</div>`)
      +section('materials','04','课程资料',materialsBlock())
      +customNotes()+continueExploring()+footer([c.source]);
  }
  function markdown(text) {
    return String(text).split('\n').map((line,i)=>{
      let s=esc(line);
      s=s.replace(/\[\[(direction|teacher|paper|course):([a-z0-9-]+)(?:\|([^\]]+))?\]\]/g,(_,kind,id,label)=>link(kind,id,label?label.replace(/&amp;/g,'&'):null));
      s=s.replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>');
      if(s.startsWith('## ')) return `<h3>${s.slice(3)}</h3>`;
      if(s.startsWith('- ')) return para(`custom-line-${i}`,`• ${s.slice(2)}`);
      return s?para(`custom-line-${i}`,s):'';
    }).join('');
  }
  function customNotes() { const text=notes[currentKey()];return typeof text==='string'&&text.trim()?section('supplement','+','文档补充',`<div class="custom-content">${markdown(text)}</div>`):''; }
  function continueExploring() {
    const priorities={teacher:{direction:0,paper:1,course:2,teacher:3},direction:{direction:0,course:1,teacher:2,paper:3},paper:{direction:0,teacher:1,course:2,paper:3},course:{direction:0,teacher:1,paper:2,course:3}}[current.kind];
    const seen=new Set(),candidates=related(currentKey()).filter(r=>r.key!==currentKey()).sort((a,b)=>(priorities[splitKey(a.key).kind]??9)-(priorities[splitKey(b.key).kind]??9)).filter(r=>{if(seen.has(r.key))return false;seen.add(r.key);return true;}),items=[];
    Object.keys(priorities).sort((a,b)=>priorities[a]-priorities[b]).forEach(kind=>{const match=candidates.find(r=>splitKey(r.key).kind===kind);if(match&&items.length<4)items.push(match);});
    for(const candidate of candidates){if(items.length===4)break;const kind=splitKey(candidate.key).kind;if(!items.includes(candidate)&&items.filter(r=>splitKey(r.key).kind===kind).length<2)items.push(candidate);}
    if(!items.length)return '';
    const reasons={direction:'继续理解这个主题解决什么问题、有哪些代表工作以及怎样入门。',teacher:'查看这位老师的研究方向、招生信息与代表成果。',paper:'通过一项具体工作理解研究问题、方法和结论边界。',course:'补充理解相关研究所需要的课程与基础知识。'};
    const actions={direction:'进入方向文档',teacher:'查看导师文档',paper:'阅读论文解读',course:'打开课程知识页'};
    return `<section class="continue-exploring" aria-labelledby="continue-title"><div class="continue-heading"><div><span>NEXT</span><h2 id="continue-title">继续探索</h2></div><p>根据当前内容整理的下一步阅读，不展示无解释的关系清单。</p></div><div class="continue-grid">${items.map(r=>{const {kind,id}=splitKey(r.key),e=getEntity(kind,id);return `<a class="continue-card" href="${href(kind,id)}" data-entity="${r.key}"><span class="continue-type">${icon(iconFor(kind))}${typeLabels[kind]}</span><h3>${esc(e.name)}</h3><p>${esc(reasons[kind])}</p><strong>${actions[kind]} ${icon('arrow')}</strong></a>`;}).join('')}</div></section>`;
  }
  /* 「科研组」「科研宣传资料」为早期规划预留栏目，尚无确定的数据、权限与发布流程，
     空入口会误导使用者，故不再展示（后端预留接口保留，见 docs/research/portal-navigation.md）。 */
  const portalSections = [
    {id:'directions',title:'研究方向',icon:'network'},
    {id:'teachers',title:'导师资料',icon:'user'},
    {id:'meetings',title:'组会橱窗',icon:'message'}
  ];
  const isPortal = () => portalSections.some(section=>section.id===current.kind);
  let moduleRequest = 0;
  function renderDirectoryResults(query='') {
    const kind=current.kind==='teachers'?'teacher':'direction',needle=query.toLowerCase();
    const rows=Object.entries(collection[kind]).filter(([id,item])=>[item.name,item.definition,item.title,...(kind==='direction'?directionTeachers(id).map(t=>D.teachers[t].name):[])].join(' ').toLowerCase().includes(needle));
    $('#research-directory-count').textContent=`${rows.length} ${kind==='teacher'?'位导师':'个方向'}`;
    $('#research-directory-results').innerHTML=rows.length?rows.map(([id,item],index)=>{
      const official=kind==='direction'&&Object.values(D.teachers).some(t=>t.directions.includes(id));
      const people=kind==='direction'?directionTeachers(id).map(t=>D.teachers[t].name).join(' · '):item.title;
      return `<a class="research-directory-row" href="${href(kind,id)}"><span class="directory-symbol">${kind==='teacher'?`<img src="${esc(item.photo)}" alt="">`:icon(item.icon||'network')}</span><div class="directory-copy"><div class="directory-title"><h2>${esc(item.name)}</h2>${kind==='direction'?`<span class="directory-badge">${official?'公开研究方向':'相关成果领域'}</span>`:''}</div><p>${esc(item.definition||item.subtitle||item.focus||item.title||'')}</p><div class="directory-meta"><span>${esc(people)}</span><span>${item.papers.length} 篇收录成果</span></div></div><span class="directory-arrow">${icon('arrow')}</span></a>`;
    }).join(''):'<div class="directory-empty" role="status">没有找到相关内容，可以换一个关键词。</div>';
  }
  function directoryDocument() {
    const teachers=current.kind==='teachers';
    return `<header class="directory-header"><span class="directory-eyebrow">RESEARCH & PROJECTS</span><h1>${teachers?'导师资料':'研究方向'}</h1><p>${teachers?'从公开资料了解导师，继续阅读研究方向与代表成果。':'从一个方向开始，了解研究问题、代表工作与入门路径。'}</p></header><div class="directory-toolbar"><label class="directory-search">${icon('search')}<input id="research-directory-search" type="search" aria-label="搜索${teachers?'导师':'研究方向'}" placeholder="${teachers?'搜索导师姓名、职称':'搜索方向、关键词或导师'}"></label><span id="research-directory-count" role="status"></span></div><div id="research-directory-results" class="research-directory"></div>`;
  }
  function reservedDocument(id) {
    const section=portalSections.find(section=>section.id===id);
    return `<header class="directory-header"><span class="directory-eyebrow">RESEARCH & PROJECTS</span><h1>${section.title}</h1></header><section class="research-reserved"><span class="reserved-symbol">${icon(section.icon)}</span><h2>内容正在准备</h2><p>这里将汇集${section.title}的内容。</p><div id="research-module-status" role="status">正在读取栏目…</div><a class="text-button" href="#/directions">浏览研究方向 ${icon('arrow')}</a></section>`;
  }
  function meetingDocument() {
    return `<header class="directory-header"><span class="directory-eyebrow">RESEARCH & PROJECTS</span><h1>组会橱窗</h1><p>查看已公布的课题组组会安排和线上入会方式。</p></header><div id="research-meetings" class="research-directory"></div><div id="research-module-status" role="status">正在读取栏目…</div>`;
  }
  function meetingRow(item) {
    const safeJoinUrl=/^https?:\/\//i.test(item.joinUrl||'') ? item.joinUrl : '';
    const joinLink=safeJoinUrl?external(safeJoinUrl,'进入会议'):'';
    const people=[item.professorName,item.subgroupName].filter(Boolean).join(' · ');
    const note=item.joinNote||item.audienceNote;
    const upcoming=item.validFrom>new Date().toISOString().slice(0,10)?`<span>${esc(item.validFrom)} 起</span>`:'';
    return `<article class="research-directory-row research-meeting-row"><span class="directory-symbol">${icon('message')}</span><div class="directory-copy"><div class="directory-title"><h2>${esc(item.title)}</h2><span class="directory-badge">${esc(item.groupName)}</span></div>${note?`<p>${esc(note)}</p>`:''}<div class="directory-meta"><span>星期${'一二三四五六日'[item.weekday-1]} ${esc(item.startTime)}–${esc(item.endTime)}</span>${upcoming}${people?`<span>${esc(people)}</span>`:''}</div><div class="meeting-actions">${joinLink}${item.meetingCode?`<button class="text-button" type="button" data-action="copy-meeting-code" data-code="${esc(item.meetingCode)}">${icon('link')}复制会议号</button>`:''}</div></div></article>`;
  }
  function renderMeetings(items) {
    $('#research-meetings').innerHTML=items.length?items.map(meetingRow).join(''):'<div class="directory-empty" role="status">当前没有已公布的组会。</div>';
  }
  async function loadResearchModule(id) {
    const request=++moduleRequest;
    try {
      const response=window.iwikiResearch?await window.iwikiResearch.loadModule(id):{module:{id,status:'available',items:[]}};
      if(request!==moduleRequest||current.kind!==id)return;
      if(response.module?.id!==id||response.module?.status!=='available'||!Array.isArray(response.module.items))throw new Error('栏目数据异常');
      if(id==='meetings')renderMeetings(response.module.items);
      $('#research-module-status').textContent='';
    } catch {
      if(request!==moduleRequest||current.kind!==id)return;
      $('#research-module-status').innerHTML='暂时无法读取栏目，请稍后重试。 <button class="text-button" data-action="retry-module">重新加载</button>';
    }
  }
  function renderNavigation() {
    const active=isPortal()?current.kind:current.kind==='teacher'?'teachers':'directions';
    $('#module-navigation').innerHTML=portalSections.map(section=>`<a class="research-module-link ${active===section.id?'active':''}" href="#/${section.id}" ${active===section.id?'aria-current="page"':''}>${icon(section.icon)}<span>${section.title}</span></a>`).join('');
    $('#document-outline').hidden=isPortal();
    const sections=[...document.querySelectorAll('[data-section]')];
    $('#outline').innerHTML=sections.map((s,i)=>`<button class="outline-link ${i===0?'active':''}" data-scroll="${s.id}"><span>${String(i+1).padStart(2,'0')}</span>${esc($('h2',s).textContent)}</button>`).join('');
    $('#mobile-outline').innerHTML='<button class="mobile-outline-link" data-action="navigation" aria-label="打开导航">☰ 目录</button>'+sections.map((s,i)=>`<button class="mobile-outline-link ${i===0?'active':''}" data-scroll="${s.id}"><span>${String(i+1).padStart(2,'0')}</span>${esc($('h2',s).textContent)}</button>`).join('');
    $('#qa-count').textContent=discussions.filter(d=>d.type==='question').length;
    observer?.disconnect();
    observer=new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting){document.querySelectorAll('.outline-link,.mobile-outline-link').forEach(a=>a.classList.toggle('active',a.dataset.scroll===entry.target.id));}},{rootMargin:'-10% 0px -65% 0px',threshold:0});
    sections.forEach(s=>observer.observe(s));
  }
  function relationItem(r) {
    const {kind,id}=splitKey(r.key), e=getEntity(kind,id);
    if(!e) return '';
    return `<a class="context-link" href="${href(kind,id)}" data-entity="${r.key}">${icon(iconFor(kind))}<div>${esc(e.name)}<small>${esc(r.label)} · ${typeLabels[kind]}</small></div></a>`;
  }
  function renderContext() {
    if(isPortal()) { $('#context-panel').innerHTML='';return; }
    const key=currentKey(),own=discussions.filter(d=>d.page===key);
    const body=`<p class="discussion-tip">划选正文中的一段文字，可以补充评论或提出问题。问题也会进入 QA 广场。</p>${own.length?own.map(discussionCard).join(''):`<div class="context-empty">这篇文档还没有讨论。<br>可以从你最想了解的那一段开始。</div>`}<button class="text-button" data-action="general-question">${icon('plus')}对当前文档提问</button>`;
    $('#context-panel').innerHTML=`<div class="context-panel-heading">${icon('message')}<strong>提问与讨论</strong><span>${own.length}</span><button class="icon-button context-close" data-action="context" aria-label="关闭讨论栏">×</button></div>${body}`;
  }
  async function loadDiscussions() {
    if(!window.iwikiDiscussion) return;
    const {comments} = await window.iwikiDiscussion.list();
    discussions = comments.filter(c=>!c.parentId).map(c=>{
      let anchor = {}; try { const parsed=JSON.parse(c.anchorJson||'{}'); if(parsed && typeof parsed==='object' && !Array.isArray(parsed)) anchor=parsed; } catch {}
      const route = c.hash.match(/^#\/(direction|teacher|paper|course)\/([^?]+)/);
      let page=''; try { if(route)page=`${route[1]}:${decodeURIComponent(route[2])}`; } catch {}
      return { ...anchor, id:c.id, page, hash:c.hash, title:c.title, quote:c.quote, type:c.commentType, text:c.content, author:'Ch1pmunk', sample:false, date:new Date(c.createdAt).toLocaleDateString('zh-CN'), resolved:c.resolved, answer:comments.filter(r=>r.parentId===c.id).map(r=>r.content).join('\n\n') };
    });
    renderContext(); renderNavigation(); applyHighlights();
  }
  function discussionCard(d) { return `<article class="discussion-card ${activeComment===d.id?'active':''}" data-comment-id="${esc(d.id)}"><div class="discussion-top"><span>${esc('Ch1pmunk')}</span>${d.type==='question'?'<span class="question-badge">问题</span>':''}<small>${d.sample?'示例':esc(d.date)}</small></div><button class="discussion-quote" data-action="locate-comment" data-id="${esc(d.id)}">${esc(d.quote)}</button><p class="discussion-text">${esc(d.text)}</p>${d.answer?`<div class="discussion-reply">${d.sample?'示例回答':'回答'}：${esc(d.answer)}</div>`:''}<div class="discussion-actions"><button data-action="answer" data-id="${esc(d.id)}">${d.answer?'补充回答':'回答'}</button><button data-action="resolve" data-id="${esc(d.id)}">${d.resolved?'重新打开':'标记解决'}</button></div></article>`; }
  function parseRoute() {
    const [path,query='']=location.hash.replace(/^#/,'').split('?');
    const parts=path.split('/').filter(Boolean);let id;
    try { id=decodeURIComponent(parts[1]||''); } catch { id=''; }
    return {kind:parts[0]||'directions',id,params:new URLSearchParams(query)};
  }
  function renderRoute() {
    const route=parseRoute(), changed=current.kind!==route.kind||current.id!==route.id;
    moduleRequest++;
    if(portalSections.some(section=>section.id===route.kind)&&!route.id) {
      current={kind:route.kind,id:''};selected=null;activeComment=null;
      document.body.classList.add('portal-view');document.body.classList.remove('navigation-open','context-open');
      $('#selection-toolbar').hidden=true;$('#entity-preview').hidden=true;
      document.title=`${portalSections.find(section=>section.id===route.kind).title} · iWiki`;
      $('#document').innerHTML=route.kind==='meetings'?meetingDocument():['directions','teachers'].includes(route.kind)?directoryDocument():reservedDocument(route.kind);
      renderNavigation();renderContext();
      if(['directions','teachers'].includes(route.kind))renderDirectoryResults();else void loadResearchModule(route.kind);
      if(changed)window.scrollTo({top:0,behavior:'instant'});
      return;
    }
    document.body.classList.remove('portal-view');
    if(!getEntity(route.kind,route.id)) {
      $('#document').innerHTML=`<div class="empty-state">这个文档还未收录。<br><a class="entity-link" href="#/directions">返回研究方向</a></div>`;return;
    }
    current={kind:route.kind,id:route.id};paperFilter='all';
    if(changed) { activeComment=null;selected=null;contextTab='discussion'; }
    $('#selection-toolbar').hidden=true;$('#entity-preview').hidden=true;
    document.title=`${getEntity(current.kind,current.id).name} · iWiki`;
    $('#document').innerHTML=({direction:directionDocument,teacher:teacherDocument,paper:paperDocument,course:courseDocument}[current.kind])(current.id);
    document.body.classList.remove('navigation-open');
    renderNavigation();renderContext();applyHighlights();
    if(changed) window.scrollTo({top:0,behavior:'instant'});
    requestAnimationFrame(()=>{
      if(route.params.get('comment')) locateComment(route.params.get('comment'));
      else if(route.params.get('section')) scrollToSection(route.params.get('section'));
    });
  }
  function scrollToSection(id) { const node=document.getElementById(id);if(node)node.scrollIntoView({behavior:'smooth',block:'start'}); }
  function toast(message) { const t=$('#toast');t.textContent=message;t.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.hidden=true,3500); }
  function openDialog(title,body) { const d=$('#main-dialog');$('#dialog-title').textContent=title;$('#dialog-body').innerHTML=body;if(!d.open)d.showModal(); }
  function closeDialog() { $('#main-dialog').close();commentDraft=null; }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text);toast('已复制'); }
    catch { openDialog('复制内容',`<textarea class="editor-textarea" readonly>${esc(text)}</textarea><p class="editor-help">选择文字后复制即可。</p>`); }
  }
  function openSearch() {
    openDialog('搜索知识',`<input class="dialog-input" id="knowledge-search" placeholder="搜索方向、老师、论文或课程…" aria-label="搜索方向、老师、论文或课程"><div id="search-results"></div>`);
    renderSearch('');$('#knowledge-search').focus();
  }
  function renderSearch(query) {
    const result=[];
    Object.entries(collection).forEach(([kind,items])=>Object.entries(items).forEach(([id,e])=>{
      if(!query||[e.name,e.title,e.original,e.definition,e.focus].join(' ').toLowerCase().includes(query.toLowerCase()))result.push({kind,id,e});
    }));
    $('#search-results').innerHTML=result.length?result.slice(0,18).map(({kind,id,e})=>`<a class="search-result" href="${href(kind,id)}">${icon(iconFor(kind))}<span>${esc(e.name)}${kind==='paper'?`<div class="paper-original">${esc(e.title)}</div>`:''}</span><small>${typeLabels[kind]}</small></a>`).join(''):'<div class="empty-state">没有找到相关文档，可以换一个关键词。</div>';
  }
  function openQA() {
    if(window.iwikiDiscussion) { window.iwikiDiscussion.openQa(); return; }
    const qs=discussions.filter(d=>d.type==='question');
    openDialog('QA 广场',`<p class="editor-help">来自文档阅读中的问题，点击可以回到原文上下文。</p><div role="group" class="comment-types"><button data-qa-filter="all" class="active">全部</button><button data-qa-filter="open">未解决</button><button data-qa-filter="resolved">已解决</button></div><div id="qa-list">${qaEntries(qs)}</div>`);
  }
  function qaEntries(qs) { return qs.length?qs.map(d=>{const {kind,id}=splitKey(d.page);const e=getEntity(kind,id);return `<article class="qa-entry"><h3>${esc(d.text)}</h3><small>${esc(e?.name||'文档')} · ${d.resolved?'已解决':'待讨论'}${d.sample?' · 阅读示例':''}</small><a href="${href(kind,id)}?comment=${encodeURIComponent(d.id)}">回到原文 ${icon('arrow')}</a></article>`;}).join(''):'<div class="empty-state">这里暂时没有问题。</div>'; }
  function openEditor() {
    const key=currentKey();
    openDialog('编辑文档补充',`<label class="dialog-label" for="markdown-editor">正文补充 · Markdown</label><textarea class="editor-textarea" id="markdown-editor" placeholder="## 补充说明\n在这里添加正文或相关知识…">${esc(notes[key]||'')}</textarea><p class="editor-help">支持 ## 小标题、**强调**、列表和实体链接。<br>例如 [[teacher:wu|吴嘉婧]] 或 [[direction:blockchain|区块链安全]]，保存后会同时建立反向引用。补充保存在当前浏览器。</p><div class="dialog-footer"><button class="secondary-button" data-action="close-dialog">取消</button><button class="primary-button" data-action="save-editor">保存补充</button></div>`);
  }
  function openComment(type) {
    if(!selected) {
      const anchor=$('[data-anchor]',$('#document'));
      if(!anchor)return;
      selected={page:currentKey(),anchor:anchor.dataset.anchor,quote:anchor.textContent,start:0};
    }
    commentDraft={...selected,type};
    $('#selection-toolbar').hidden=true;
    openDialog(type==='question'?'针对这段内容提问':'添加划线评论',`<div class="comment-types"><button data-comment-type="comment" class="${type==='comment'?'active':''}">普通评论</button><button data-comment-type="question" class="${type==='question'?'active':''}">提出问题</button></div><blockquote class="quote-box">${esc(commentDraft.quote)}</blockquote><textarea class="editor-textarea" id="comment-text" maxlength="2000" placeholder="写下你想补充的内容或问题…" aria-label="评论或问题内容"></textarea><div class="dialog-footer"><span class="editor-help" style="margin-right:auto">提问会进入 QA 广场</span><button class="primary-button" data-action="submit-comment">发布</button></div>`);
    $('#comment-text').focus();
  }
  async function submitComment() {
    const text=$('#comment-text').value.trim();
    if(!text){toast('先写下评论或问题。');return;}
    const button=$('[data-action="submit-comment"]'); if(button.disabled)return; button.disabled=true;
    try {
      let id;
      if(window.iwikiDiscussion) {
        const {kind, id:entityId}=splitKey(commentDraft.page);
        const result=await window.iwikiDiscussion.create({hash:href(kind,entityId),title:getEntity(kind,entityId)?.name||'科研与项目',quote:commentDraft.quote.slice(0,2000),content:text,commentType:commentDraft.type,anchorJson:JSON.stringify({anchor:commentDraft.anchor,start:commentDraft.start})});
        id=result.comment.id; discussions.push({...commentDraft,id,text,hash:href(kind,entityId),title:getEntity(kind,entityId)?.name||'科研与项目',author:'Ch1pmunk',sample:false,date:new Date(result.comment.createdAt).toLocaleDateString('zh-CN'),resolved:false});
      } else {
        const now=new Date();id=`local-${now.getTime()}-${Math.random().toString(36).slice(2,6)}`;
        discussions.push({...commentDraft,id,text,author:'Ch1pmunk',sample:false,date:now.toLocaleDateString('zh-CN'),resolved:false});saveStore('discussions',discussions);
      }
      activeComment=id;closeDialog();window.getSelection()?.removeAllRanges();selected=null;
      window.CSS?.highlights?.delete('wiki-selection');contextTab='discussion';document.body.classList.add('context-open');renderContext();renderNavigation();applyHighlights();toast('已发布。');
      if(window.iwikiDiscussion) try { await loadDiscussions(); } catch { toast('已发布，讨论列表暂时无法刷新。'); }
    } catch(e) { toast(e.message||'发布失败，请重试'); }
    finally { button.disabled=false; }
  }
  function makeRange(anchor,start,length) {
    const walker=document.createTreeWalker(anchor,NodeFilter.SHOW_TEXT);const nodes=[];let n,total=0;
    while((n=walker.nextNode())){nodes.push({n,start:total,end:total+n.textContent.length});total+=n.textContent.length;}
    if(start<0||start+length>total)return null;
    const first=nodes.find(x=>x.end>start),last=nodes.find(x=>x.end>=start+length);
    if(!first||!last)return null;
    const range=new Range();range.setStart(first.n,start-first.start);range.setEnd(last.n,start+length-last.start);return range;
  }
  function rangeForDiscussion(d) {
    const anchor=[...document.querySelectorAll('[data-anchor]')].find(a=>a.dataset.anchor===d.anchor);
    if(!anchor)return null;
    const text=anchor.textContent;let start=Number(d.start)||0;
    if(text.slice(start,start+d.quote.length)!==d.quote)start=text.indexOf(d.quote);
    return start<0?null:makeRange(anchor,start,d.quote.length);
  }
  function applyHighlights() {
    if(!CSS.highlights||typeof Highlight==='undefined')return;
    const ranges=discussions.filter(d=>d.page===currentKey()).map(rangeForDiscussion).filter(Boolean);
    CSS.highlights.set('wiki-discussions',new Highlight(...ranges));
    const active=discussions.find(d=>d.id===activeComment);const r=active?.page===currentKey()?rangeForDiscussion(active):null;
    CSS.highlights.set('wiki-active',new Highlight(...(r?[r]:[])));
  }
  function locateComment(id) {
    const d=discussions.find(d=>d.id===id);if(!d)return;
    if(d.page!==currentKey()){const {kind,id:target}=splitKey(d.page);location.hash=`${href(kind,target)}?comment=${encodeURIComponent(id)}`;return;}
    activeComment=id;contextTab='discussion';document.body.classList.add('context-open');renderContext();applyHighlights();
    const range=rangeForDiscussion(d), anchor=[...document.querySelectorAll('[data-anchor]')].find(a=>a.dataset.anchor===d.anchor);
    if(range&&anchor){
      for(let parent=anchor.parentElement;parent;parent=parent.parentElement){
        if(parent.tagName==='DETAILS')parent.open=true;
        if(parent.classList.contains('paper-expanded')){parent.hidden=false;const button=parent.closest('.paper-card')?.querySelector('[data-action="expand-paper"]');if(button){button.setAttribute('aria-expanded','true');button.innerHTML=`收起新手导读 ${icon('chevron')}`;}}
      }
      anchor.scrollIntoView({behavior:'smooth',block:'center'});anchor.classList.remove('anchor-flash');requestAnimationFrame(()=>anchor.classList.add('anchor-flash'));
    }
    else toast('引用内容已变化，原文位置需要重新确认。');
  }
  function captureSelection() {
    const selection=window.getSelection();if(!selection||selection.isCollapsed||!selection.rangeCount){$('#selection-toolbar').hidden=true;return;}
    const range=selection.getRangeAt(0),start=(range.startContainer.nodeType===1?range.startContainer:range.startContainer.parentElement)?.closest('[data-anchor]'),end=(range.endContainer.nodeType===1?range.endContainer:range.endContainer.parentElement)?.closest('[data-anchor]');
    if(!start||start!==end||!$('#document').contains(start)){$('#selection-toolbar').hidden=true;return;}
    const quote=selection.toString();if(!quote.trim())return;
    const prefix=range.cloneRange();prefix.selectNodeContents(start);prefix.setEnd(range.startContainer,range.startOffset);
    selected={page:currentKey(),anchor:start.dataset.anchor,quote,start:prefix.toString().length};
    const rect=range.getBoundingClientRect(),toolbar=$('#selection-toolbar');toolbar.hidden=false;
    toolbar.style.left=`${Math.max(8,Math.min(rect.left,innerWidth-170))}px`;toolbar.style.top=`${Math.max(65,Math.min(rect.top-43,innerHeight-55))}px`;
    if(CSS.highlights&&typeof Highlight!=='undefined')CSS.highlights.set('wiki-selection',new Highlight(range.cloneRange()));
  }
  function openPDF(id) {
    const p=D.papers[id];if(!p?.pdf)return;
    openDialog(p.name+' · PDF 原文',`<object class="pdf-reader" type="application/pdf" data="${p.pdf}"><p class="editor-help">浏览器未提供内嵌 PDF 阅读器。${external(p.pdf,'打开原文 PDF')}</p></object><div class="question-links"><a class="text-button" href="${p.pdf}" download>${icon('download')}下载 PDF</a>${external(D.sources[p.source].url,'原始出处')}</div>`);
  }
  async function showMaterial(index) {
    const f=materials[currentKey()]?.[index];if(!f)return;
    if(f.type.startsWith('image/'))openDialog(f.name,`<img class="image-reader" src="${f.url}" alt="${esc(f.name)}"><div class="question-links"><a href="${f.url}" download="${esc(f.name)}">${icon('download')}下载原文件</a></div>`);
    else if(/\.pdf$/i.test(f.name))openDialog(f.name,`<object class="pdf-reader" type="application/pdf" data="${f.url}"><a href="${f.url}" download="${esc(f.name)}">下载 PDF</a></object>`);
    else if(/\.pptx$/i.test(f.name))await showPPT(f);
    else if(/\.mp4|\.webm$/i.test(f.name))openDialog(f.name,`<video src="${f.url}" controls style="width:100%;max-height:60vh"></video>`);
    else if(/\.md|\.txt$/i.test(f.name)){const text=await f.file.text();openDialog(f.name,`<div class="custom-content">${markdown(text)}</div>`);}
    else openDialog(f.name,`<p class="editor-help">旧版 PPT 文件可下载查看。PPTX 支持逐页提取预览。</p><a class="text-button" href="${f.url}" download="${esc(f.name)}">${icon('download')}下载原文件</a>`);
  }
  async function showPPT(f) {
    openDialog(f.name,'<p class="editor-help">正在读取演示文稿…</p>');
    try {
      if(typeof JSZip==='undefined')throw new Error('PPTX reader unavailable');
      const zip=await JSZip.loadAsync(f.file);
      const xml=s=>new DOMParser().parseFromString(s,'application/xml');
      const pres=xml(await zip.file('ppt/presentation.xml').async('string'));
      const rels=xml(await zip.file('ppt/_rels/presentation.xml.rels').async('string'));
      const relMap=Object.fromEntries([...rels.getElementsByTagName('Relationship')].map(e=>[e.getAttribute('Id'),e.getAttribute('Target')]));
      const size=pres.getElementsByTagName('p:sldSz')[0];const width=Number(size?.getAttribute('cx'))||12192000,height=Number(size?.getAttribute('cy'))||6858000;
      const slideFiles=[...pres.getElementsByTagName('p:sldId')].map(e=>relMap[e.getAttribute('r:id')]).filter(Boolean).map(p=>p.startsWith('/')?p.slice(1):`ppt/${p}`);
      const slides=[];
      function position(shape) {const xf=shape.getElementsByTagName('a:xfrm')[0],off=xf?.getElementsByTagName('a:off')[0],ext=xf?.getElementsByTagName('a:ext')[0];return off&&ext?{x:Number(off.getAttribute('x'))/width*100,y:Number(off.getAttribute('y'))/height*100,w:Number(ext.getAttribute('cx'))/width*100,h:Number(ext.getAttribute('cy'))/height*100}:null;}
      function resolvePart(base,target) {const parts=(target.startsWith('/')?target.slice(1):base+'/'+target).split('/'),clean=[];for(const part of parts){if(part==='..')clean.pop();else if(part&&part!=='.')clean.push(part);}return clean.join('/');}
      for(const file of slideFiles){
        const slide=xml(await zip.file(file).async('string'));
        const name=file.split('/').pop();const relPart=`${file.slice(0,file.lastIndexOf('/'))}/_rels/${name}.rels`;
        const mediaMap={};if(zip.file(relPart)){const sr=xml(await zip.file(relPart).async('string'));for(const r of sr.getElementsByTagName('Relationship'))mediaMap[r.getAttribute('Id')]=r.getAttribute('Target');}
        const images=[];
        for(const picture of slide.getElementsByTagName('p:pic')){const embed=picture.getElementsByTagName('a:blip')[0]?.getAttribute('r:embed'),target=mediaMap[embed];if(!target)continue;const media=zip.file(resolvePart(file.slice(0,file.lastIndexOf('/')),target));if(!media)continue;const ext=target.split('.').pop().toLowerCase(),mimetype={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',svg:'image/svg+xml',gif:'image/gif'}[ext];if(!mimetype)continue;const blob=new Blob([await media.async('uint8array')],{type:mimetype});images.push({url:URL.createObjectURL(blob),position:position(picture)});}
        const shapes=[...slide.getElementsByTagName('p:sp')].map(sp=>({text:[...sp.getElementsByTagName('a:p')].map(p=>[...p.getElementsByTagName('a:t')].map(t=>t.textContent).join('')).join('\n'),position:position(sp)})).filter(s=>s.text.trim());
        slides.push({images,shapes});
      }
      if(!slides.length)throw new Error('No slides');
      if(pptDeck)pptDeck.slides.flatMap(s=>s.images).forEach(i=>URL.revokeObjectURL(i.url));
      pptDeck={name:f.name,slides,width,height};slideIndex=0;renderSlide();
    } catch(error) {
      openDialog(f.name,`<p class="editor-help">暂时无法提取这份演示文稿的页面。可以下载原文件查看。</p><a class="text-button" href="${f.url}" download="${esc(f.name)}">${icon('download')}下载原文件</a>`);
    }
  }
  function renderSlide() {
    const s=pptDeck.slides[slideIndex];
    const pos=p=>p?`left:${p.x}%;top:${p.y}%;width:${p.w}%;height:${p.h}%;`:'left:0;top:0;width:100%;height:100%;';
    $('#dialog-title').textContent=pptDeck.name;
    $('#dialog-body').innerHTML=`<div class="ppt-toolbar"><button class="secondary-button" data-action="previous-slide" ${slideIndex===0?'disabled':''}>上一页</button><span>${slideIndex+1} / ${pptDeck.slides.length}</span><button class="secondary-button" data-action="next-slide" ${slideIndex===pptDeck.slides.length-1?'disabled':''}>下一页</button></div><div class="ppt-slide" style="aspect-ratio:${pptDeck.width}/${pptDeck.height}">${s.images.map(i=>`<img class="ppt-image" style="${pos(i.position)}" src="${i.url}" alt="第 ${slideIndex+1} 页图片">`).join('')}${s.shapes.filter(s=>s.position).map(s=>`<div class="ppt-shape" style="${pos(s.position)}">${esc(s.text)}</div>`).join('')}</div>${s.shapes.some(s=>!s.position)?`<div class="ppt-text-preview">${s.shapes.filter(s=>!s.position).map(s=>esc(s.text)).join('\n')}</div>`:''}<p class="ppt-notes">逐页提取图片与文字，复杂版式、图表和动画可能与原文不同。</p>`;
  }
  document.addEventListener('click',async event=>{
    const target=event.target.closest('button,a');if(!target)return;
    if(target.matches('a[href^="#/"]')) { if($('#main-dialog').open)closeDialog();$('#entity-preview').hidden=true;return; }
    if(target.dataset.scroll){scrollToSection(target.dataset.scroll);document.body.classList.remove('navigation-open');return;}
    if(target.dataset.context){contextTab=target.dataset.context;renderContext();return;}
    if(target.dataset.filterPaper){paperFilter=target.dataset.filterPaper;const ids=D.directions[current.id].papers;$('#paper-list').innerHTML=foldedPapers(ids.filter(id=>paperFilter==='all'||D.papers[id].category===paperFilter));document.querySelectorAll('[data-filter-paper]').forEach(b=>{b.classList.toggle('active',b.dataset.filterPaper===paperFilter);b.setAttribute('aria-pressed',String(b.dataset.filterPaper===paperFilter));});applyHighlights();return;}
    if(target.dataset.commentType&&commentDraft){commentDraft.type=target.dataset.commentType;document.querySelectorAll('[data-comment-type]').forEach(b=>b.classList.toggle('active',b===target));return;}
    if(target.dataset.qaFilter){const filter=target.dataset.qaFilter;$('#qa-list').innerHTML=qaEntries(discussions.filter(d=>d.type==='question'&&(filter==='all'||(filter==='resolved'?d.resolved:!d.resolved))));document.querySelectorAll('[data-qa-filter]').forEach(b=>b.classList.toggle('active',b===target));return;}
    const action=target.dataset.action;
    if(action==='retry-module')void loadResearchModule(current.kind);
    else if(action==='search')openSearch();
    else if(action==='navigation')document.body.classList.toggle('navigation-open');
    else if(action==='context')document.body.classList.toggle('context-open');
    else if(action==='qa')openQA();
    else if(action==='close-dialog')closeDialog();
    else if(action==='favorite'){const key=currentKey();favorites=favorites.includes(key)?favorites.filter(k=>k!==key):[...favorites,key];saveStore('favorites',favorites);target.setAttribute('aria-pressed',String(favorites.includes(key)));toast(favorites.includes(key)?'已加入本地收藏':'已取消收藏');}
    else if(action==='share')await copyText(location.href);
    else if(action==='edit')openEditor();
    else if(action==='audit'){const t=D.teachers[current.id];if(t)openDialog('官网原文逐项对照',`<p class="editor-help">采集范围：${esc(D.migration.scope)}<br>核对日期：${D.migration.captured}。共 ${t.official.blocks.length} 个非空正文单元，全部进入正文或论著折叠清单。</p><div class="official-links">${source(t.source)}</div>${t.official.blocks.map(b=>originalBlock(current.id,b)).join('')}`);}
    else if(action==='save-editor'){notes[currentKey()]=$('#markdown-editor').value;saveStore('notes',notes);closeDialog();renderRoute();scrollToSection('supplement');toast('已保存，实体链接与反向引用已更新。');}
    else if(action==='copy-email')await copyText(target.dataset.email);
    else if(action==='copy-meeting-code')await copyText(target.dataset.code);
    else if(action==='expand-paper'){const expanded=$(`#expanded-${target.dataset.paper}`);expanded.hidden=!expanded.hidden;target.setAttribute('aria-expanded',String(!expanded.hidden));target.innerHTML=(expanded.hidden?'展开新手导读':'收起新手导读')+icon('chevron');}
    else if(action==='pdf')openPDF(target.dataset.paper);
    else if(action==='upload')$('#material-input').click();
    else if(action==='material')await showMaterial(Number(target.dataset.index));
    else if(action==='comment-selection')openComment('comment');
    else if(action==='question-selection')openComment('question');
    else if(action==='general-question'){selected=null;openComment('question');}
    else if(action==='submit-comment')await submitComment();
    else if(action==='locate-comment')locateComment(target.dataset.id);
    else if(action==='resolve'){const d=discussions.find(d=>d.id===target.dataset.id);if(d){try{if(window.iwikiDiscussion){await window.iwikiDiscussion.resolve(d.id,!d.resolved);await loadDiscussions();}else{d.resolved=!d.resolved;saveStore('discussions',discussions);renderContext();}toast('讨论状态已更新');}catch(e){toast(e.message||'操作失败，请重试');}}}
    else if(action==='answer'){const d=discussions.find(d=>d.id===target.dataset.id);if(d)openDialog('回答问题',`<blockquote class="quote-box">${esc(d.text)}</blockquote><textarea class="editor-textarea" id="answer-input" aria-label="回答内容" placeholder="写下你的回答…"></textarea><div class="dialog-footer"><button class="primary-button" data-action="save-answer" data-id="${esc(d.id)}">发布回答</button></div>`);}
    else if(action==='save-answer'){const d=discussions.find(d=>d.id===target.dataset.id),text=$('#answer-input').value.trim();if(!text){toast('先写下回答。');return;}if(d){try{if(window.iwikiDiscussion){await window.iwikiDiscussion.create({hash:d.hash,title:d.title,quote:'',content:text,commentType:'comment',parentId:d.id});d.answer=d.answer?d.answer+'\n\n'+text:text;}else{d.answer=text;d.sample=false;saveStore('discussions',discussions);}closeDialog();renderContext();toast('回答已发布。');if(window.iwikiDiscussion)try{await loadDiscussions();}catch{toast('回答已发布，列表暂时无法刷新。');}}catch(e){toast(e.message||'回答发布失败，请重试');}}}
    else if(action==='previous-slide'&&slideIndex>0){slideIndex--;renderSlide();}
    else if(action==='next-slide'&&slideIndex<pptDeck.slides.length-1){slideIndex++;renderSlide();}
  });
  document.addEventListener('input',event=>{if(event.target.id==='knowledge-search')renderSearch(event.target.value.trim());if(event.target.id==='research-directory-search')renderDirectoryResults(event.target.value.trim());});
  $('#material-input').addEventListener('change',()=>{
    const key=currentKey(),files=[...$('#material-input').files];if(!files.length)return;
    const accepted=files.filter(f=>f.size<=40*1024*1024);
    if(accepted.length!==files.length)toast('单份材料需小于 40 MB。');
    if(accepted.length){materials[key]||=[];accepted.forEach(f=>materials[key].push({name:f.name,size:f.size,type:f.type,url:URL.createObjectURL(f),file:f}));renderRoute();scrollToSection(current.kind==='teacher'?'opportunities':current.kind==='direction'?'learning':'materials');toast('已添加材料；原文件仅在本次页面会话中保留。');}
    $('#material-input').value='';
  });
  $('#document').addEventListener('mouseup',()=>setTimeout(captureSelection,0));
  $('#document').addEventListener('keyup',()=>setTimeout(captureSelection,0));
  let selectionTimer;
  document.addEventListener('selectionchange',()=>{clearTimeout(selectionTimer);if(!$('#main-dialog').open)selectionTimer=setTimeout(captureSelection,180);});
  $('#selection-toolbar').addEventListener('mousedown',event=>event.preventDefault());
  document.addEventListener('mousedown',event=>{if(!event.target.closest('#selection-toolbar')&&!event.target.closest('#main-dialog'))$('#selection-toolbar').hidden=true;});
  document.addEventListener('keydown',event=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){event.preventDefault();openSearch();}if(event.key==='Escape'){document.body.classList.remove('navigation-open','context-open');$('#selection-toolbar').hidden=true;$('#entity-preview').hidden=true;}});
  document.addEventListener('mouseover',event=>{
    const a=event.target.closest('a[data-entity]');if(!a||a.contains(event.relatedTarget))return;
    clearTimeout(previewTimer);previewTimer=setTimeout(()=>{const {kind,id}=splitKey(a.dataset.entity),e=getEntity(kind,id);if(!e)return;const p=$('#entity-preview'),rect=a.getBoundingClientRect();p.innerHTML=`<strong>${esc(e.name)}</strong><p>${esc(e.definition||e.summary||e.description||e.title||'')}</p><small>${typeLabels[kind]} · ${related(a.dataset.entity).length} 个关联</small>`;p.style.left=`${Math.max(10,Math.min(rect.left,innerWidth-285))}px`;p.style.top=`${Math.max(65,Math.min(rect.bottom+9,innerHeight-190))}px`;p.hidden=false;},330);
  });
  document.addEventListener('mouseout',event=>{const a=event.target.closest('a[data-entity]');if(a&&!a.contains(event.relatedTarget)){clearTimeout(previewTimer);$('#entity-preview').hidden=true;}});
  $('#main-dialog').addEventListener('click',event=>{if(event.target===$('#main-dialog')){const r=event.target.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)closeDialog();}});
  window.addEventListener('hashchange',renderRoute);
  window.addEventListener('scroll',()=>{$('#selection-toolbar').hidden=true;$('#entity-preview').hidden=true;},{passive:true});
  renderRoute();
  if(window.iwikiDiscussion) void loadDiscussions().catch(e=>toast(e.message||'讨论加载失败，请刷新重试'));
})();
