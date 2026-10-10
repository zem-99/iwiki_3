(() => {
  'use strict';
  const D = window.RESEARCH_DATA;
  const $ = (s, root = document) => root.querySelector(s);
  const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const icon = name => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const typeLabels = {direction:'研究方向',teacher:'导师',paper:'论文解读',course:'课程'};
  const collection = {direction:D.directions,teacher:D.teachers,paper:D.papers,course:D.courses};
  const nativeIdentity = {"teacher": {"chen-wuhui": {"id": "imp_gXpZCPzr8XNTTFFJ1V", "pageId": "page-ZYBVstJF", "name": "陈武辉"}, "huang-han": {"id": "imp__NV40uOj5WvZzH0PWy", "pageId": "page-rZHL2UYB", "name": "黄翰"}, "huang": {"id": "imp_xDH6l9DFT5QzOyEhTL", "pageId": "page-8w_lGW8_", "name": "黄袁"}, "li": {"id": "imp_XoM5itMR-Bt9s32Xtw", "pageId": "page-T4j5j-aT", "name": "李丹"}, "huang-huawei": {"id": "imp_88zcAEkRU78wDc3wxp", "pageId": "page-luorfo48", "name": "黄华威"}, "wu": {"id": "imp_WDObZKoRicFACmyaKx", "pageId": "page-OVMm3vQD", "name": "吴嘉婧"}, "su": {"id": "imp_1c1DbJBRKtD055EafV", "pageId": "page-DCXofjIB", "name": "苏玉鑫"}, "yu-yang": {"id": "imp_Xkzx2c6iORH_Aqv4VI", "pageId": "page-ols1c1cn", "name": "余阳"}, "zheng-zibin": {"id": "imp_w9xHAZi4nzh-dAB-6Z", "pageId": "page-X2TEiwT7", "name": "郑子彬"}, "zhou-yuren": {"id": "imp_4hmUdiH7rVICDcW-Fy", "pageId": "page-oqH256If", "name": "周育人"}}, "direction": {"blockchain": {"id": "imp_-XAZJb5DkZtSA22Sbb", "pageId": "page-eXm4P_Mr", "name": "区块链安全与智能反欺诈"}, "llm-agents": {"id": "imp_j-RHnY4RJKVWhLRIyK", "pageId": "page-FjgyPQGX", "name": "大模型与智能体"}, "agent-chain": {"id": "imp_fA_rU9fSYQrsMCmN0M", "pageId": "page-0FFEgqCt", "name": "智能体驱动的代码安全分析"}, "software-code": {"id": "imp_G5_IU_gqUNrjp4fSkU", "pageId": "page-50yTB3VR", "name": "软件工程与代码分析"}, "blockchain-web3": {"id": "imp_c5_7tNzq2_t5rhX6oT", "pageId": "page-bklogmOQ", "name": "区块链与Web3"}, "graph-finance": {"id": "imp_XtaX05GwmPQWFuZOMA", "pageId": "page-hptPstAL", "name": "大模型赋能的图挖掘与金融科技"}, "code": {"id": "imp_XpsAzH_mqLr3inYnTZ", "pageId": "page-j5mtcDBj", "name": "代码智能与软件工程"}, "computer-vision": {"id": "imp_1Mf6gqqRS-i3hlJ4q7", "pageId": "page-usNnmZQH", "name": "计算机视觉"}, "code-hallucination": {"id": "imp_xhrmPoI1goLWnNjBzc", "pageId": "page-8GIcRgz_", "name": "代码大模型幻觉检测与消除"}, "ai-health": {"id": "imp_7adaSUlM5CrnyNgfWw", "pageId": "page-KkybDVmV", "name": "智能医疗"}, "defect-repair": {"id": "imp_-rl96QgR7796LDkkNE", "pageId": "page-kd0vdNk9", "name": "代码缺陷定位与修复"}, "ai-optimization": {"id": "imp_SBKhwYsyKh0AokI4Qz", "pageId": "page-5UgFl9Gy", "name": "智能算法优化"}, "timeseries": {"id": "imp_31abp8pSHz-7Tc98Vw", "pageId": "page-xzYZNpkH", "name": "时序分析与工业智能"}, "systems-cloud-edge": {"id": "imp_Q1uYGbpbya4yuRIKFE", "pageId": "page-ziyOl8O5", "name": "系统/云边端计算"}, "timeseries-multimodal": {"id": "imp_6t0IJR_lDdoGmz1aiR", "pageId": "page-DITuc6_p", "name": "时序多模态大模型"}, "system-security": {"id": "imp_ytdSho_5BRWvzPUxqr", "pageId": "page-s_aJP1Gn", "name": "系统网络安全"}, "data-quality": {"id": "imp_JQWFhjY_LJa4YoKgkA", "pageId": "page-5UXOtJDs", "name": "工业数据治理、数据质量控制与评估"}, "algorithm-design-analysis": {"id": "imp_SESo-2juQbkUPLRy-a", "pageId": "page-unIpyYFO", "name": "算法设计与分析"}, "anomaly": {"id": "imp_XJ3lml2f7FFv-Lmwu9", "pageId": "page-FDlpFjLZ", "name": "异常检测、故障诊断与预测性维护"}, "evolutionary-algorithms": {"id": "imp_vCeBxR9DJ7GC4d0kYz", "pageId": "page-niQogtOf", "name": "演化算法"}, "stat-learning": {"id": "imp_RgJUv6CYMXwYXD7GcD", "pageId": "page-N2LncizB", "name": "统计学习方法"}, "math-model": {"id": "imp_zvsqgS1BieSwsqzeZ5", "pageId": "page-x4aEIMd-", "name": "数学建模"}, "data-mining": {"id": "imp_eNpHt0BCh-wggtt0yy", "pageId": "page-pgsRSmUk", "name": "数据挖掘"}, "sequence": {"id": "imp_hNW18ltaFR0SjlgRIH", "pageId": "page-5ToMPPs5", "name": "序列预测 / 数据生成"}, "data-privacy": {"id": "imp_muLa4hwb1S94Dqf5uS", "pageId": "page-cqL1NN7B", "name": "数据生成与隐私保护"}, "systems": {"id": "imp_aDb9-KDFaMv9UkEH9A", "pageId": "page-vHuRupnx", "name": "系统软件可靠性分析与软件性能优化"}, "os": {"id": "imp_820TZwCHuCMxHaz1cB", "pageId": "page-lDXSX18M", "name": "操作系统"}, "distributed": {"id": "imp_Gz7D7GjDAdwa44U0P7", "pageId": "page-FN5jBImS", "name": "分布式系统"}, "cloud": {"id": "imp_SZQ3We_Lf2GdhvAW4z", "pageId": "page-pud686H-", "name": "云计算与云原生系统"}, "logs": {"id": "imp_LFWFIuv-usY01Qfm75", "pageId": "page-4XpXxnu6", "name": "日志分析"}, "aiops": {"id": "imp_E1puQ5gtopR7vq-l5J", "pageId": "page-kdK9diKI", "name": "云系统可靠性与智能运维（AIOps）"}, "wasm": {"id": "imp_vgvbnq_EYid9L6Hlfj", "pageId": "page-cleTdRkg", "name": "WebAssembly"}}};
  const nativeEntities = {teacher:{},direction:{}};
  let nativeDirectory = {teacher:[],direction:[]};
  const getEntity = (kind,id) => collection[kind]?.[id] || nativeEntities[kind]?.[id];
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
  function teacherCard(id,direction) { const t=D.teachers[id];const declared=t.directions.includes(direction),focus=declared?(t.research.filter(r=>r.direction===direction).map(r=>r.name).join('、')||t.focus):'官网列示成果涉及此主题。'; return `<a class="teacher-card" href="${href('teacher',id)}" data-entity="teacher:${id}"><div class="teacher-card-top"><img class="teacher-photo" src="${t.photo}" alt="${esc(t.name)}"><div><h3>${t.name}</h3><div class="teacher-title">${t.title} · 软件工程学院</div></div>${icon('arrow')}</div><p class="teacher-focus">${esc(focus)}</p><div class="teacher-card-meta">${declared?'官网研究方向':'相关成果'} · ${t.papers.length?t.papers.length+' 项官网论著完整收录':'官网公开论著与履历'}</div></a>`; }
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
  function researchDirectionGrid(t,id) {
    if(!t.directionLabels.length)return t.sourceGroups.some(g=>g.key==='research'&&g.blockIds.length)?originalGroup(id,'research'):'<p class="empty-state">官网暂无单列研究方向信息，请查看个人简历。</p>';
    return `<div class="research-direction-grid">${t.directionLabels.map((r,i)=>{const d=D.directions[r.direction];return `<a class="research-direction-card" href="${href('direction',r.direction)}" data-entity="direction:${r.direction}"><span class="direction-index">${String(i+1).padStart(2,'0')}</span><h3>${esc(r.label)}</h3><p>${esc(d?.definition||'打开方向文档，查看研究问题、代表工作和学习入口。')}</p><span class="direction-click">${icon('cursor')}点击查看 ${icon('arrow')}</span></a>`;}).join('')}</div>`;
  }
  function teacherDocument(id) {
    const t=D.teachers[id];
    const personHero=`<header class="hero teacher-identity"><div class="document-hero-person"><img class="portrait-large" src="${t.photo}" alt="${esc(t.name)}"><div><div class="identity-line"><h1>${t.name}</h1><span>${esc(t.title)}</span></div>${t.email?`<div class="email-row"><a href="mailto:${esc(t.email)}">${esc(t.email)}</a><button data-action="copy-email" data-email="${esc(t.email)}">复制</button></div>`:'<div class="email-row">官网未公开文本邮箱，请查看资料来源。</div>'}</div></div></header>`;
    const researchOriginal=!['wu','huang','li','su'].includes(id)&&t.directionLabels.length&&t.sourceGroups.some(g=>g.key==='research'&&g.blockIds.length)?`<details class="all-papers"><summary>官网研究原文 ${icon('chevron')}</summary><div class="all-papers-body">${originalGroup(id,'research')}</div></details>`:'';
    const workBlocks=[...new Set(t.sourceGroups.filter(g=>g.key==='works').flatMap(g=>g.blockIds))];
    const remainingWorks=workBlocks.filter(block=>!t.papers.some(pid=>D.papers[pid].citations.some(c=>c.teacher===id&&c.block.id===block)));
    const extraGroups=t.sourceGroups.filter(g=>!fixedTeacherGroups.has(g.key));
    const courses=t.courses.length?`<div class="profile-courses"><strong>承担课程</strong><div>${t.courses.map(c=>link('course',c)).join('')}</div></div>`:'';
    const resume=`<div class="profile-introduction">${originalGroup(id,'intro')}${t.official.fields.map((f,i)=>para(`official-field-${id}-${i}`,esc(f.text),'official-text')).join('')}${courses}</div>${extraGroups.length?`<div class="resume-summary"><h3>更多履历</h3><p>点击卡片查看完整信息</p></div><div class="resume-card-grid">${extraGroups.map(g=>resumeCard(id,g)).join('')}</div>`:'<p class="empty-state">官网暂无其他简历信息。</p>'}`;
    const recruitment=`<div class="recruitment-grid"><article class="profile-info-card"><div class="profile-info-heading"><span>01</span><h3>招生与联系</h3></div>${t.sourceGroups.some(g=>g.key==='admission')?originalGroup(id,'admission'):'<p class="empty-state">暂无</p>'}</article><article class="profile-info-card"><div class="profile-info-heading"><span>02</span><h3>学生培养情况</h3></div>${t.sourceGroups.some(g=>g.key==='training')?originalGroup(id,'training'):'<p class="empty-state">暂无</p>'}</article></div>${materialsBlock()}`;
    return docTop()+personHero
      +section('research','01','研究方向',researchDirectionGrid(t,id)+researchOriginal)
      +section('resume','02','个人简历',resume)
      +section('recruitment','03','招生与学生培养',recruitment)
      +section('works','04','相关著作',`${remainingWorks.map(block=>originalBlock(id,t.official.blocks.find(b=>b.id===block))).join('')}${t.papers.length?paperList(t.papers,false):remainingWorks.length?'':'<p class="empty-state">论文与著作信息见个人简历和更多履历中的官网原文。</p>'}${t.supplementalPapers.length?`<details class="all-papers"><summary>补充阅读 · 非本页独立论著清单 ${icon('chevron')}</summary><div class="all-papers-body">${t.supplementalPapers.map(paperTitleCard).join('')}</div></details>`:''}`)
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
  const portalSections = [
    {id:'directions',title:'研究方向',icon:'network'},
    {id:'teachers',title:'导师资料',icon:'user'},
    {id:'meetings',title:'组会橱窗',icon:'message'},
    {id:'groups',title:'科研组',icon:'network'},
    {id:'projects',title:'项目与招聘',icon:'file'},
    {id:'competitions',title:'竞赛与活动',icon:'star'},
    {id:'teams',title:'组队信息',icon:'user'},
    {id:'admin-settings',title:'管理设置',icon:'edit'}
  ];
  const isPortal = () => portalSections.some(section=>section.id===current.kind);
  let moduleRequest = 0;
  let workspaceRequest = 0, capabilities = null, dialogGeneration = 0;
  let workspaceCache = {}, permissionUsers = [];
  let meetingOptions = {groups:[],professors:[]}, meetingFilters = {groupId:'',professorId:'',weekday:'',view:'public'}, meetingCache=[];
  let competitionTab = 'catalog';
  const sectionDescriptions = {
    meetings:'按课题组、导师和星期查找公开组会，查看时间与参与方式。',
    groups:'了解科研组和实验室的研究主题与相关导师。',
    projects:'了解导师项目、参与岗位与招募进展。',
    competitions:'浏览竞赛目录、时间轴和活动通知，授权发布者可以维护活动。',
    teams:'普通登录用户可以发布组队信息，维护岗位并在完成后结束帖子。',
    'admin-settings':'维护导师、研究方向、科研组与科研角色。'
  };
  function renderDirectoryResults(query='') {
    const kind=current.kind==='teachers'?'teacher':'direction',needle=query.toLowerCase();
    const rows=Object.entries(collection[kind]).filter(([id,item])=>[item.name,item.definition,item.title,...(kind==='direction'?directionTeachers(id).map(t=>D.teachers[t].name):[])].join(' ').toLowerCase().includes(needle));
    const known = new Set(Object.keys(collection[kind]));
    for (const item of nativeDirectory[kind]) if (!known.has(item.alias) && [item.name,item.definition,item.title,item.profileSummary].join(' ').toLowerCase().includes(needle)) rows.push([item.alias,{...item,native:true,papers:[]}]);
    $('#research-directory-count').textContent=`${rows.length} ${kind==='teacher'?'位导师':'个方向'}`;
    $('#research-directory-results').innerHTML=rows.length?rows.map(([id,item],index)=>{
      const official=kind==='direction'&&Object.values(D.teachers).some(t=>t.directions.includes(id));
      const people=kind==='direction'?(item.native?(item.professorPreview||[]).map(t=>t.name).join(' · '):directionTeachers(id).map(t=>D.teachers[t].name).join(' · ')):item.title;
      return `<a class="research-directory-row" href="${href(kind,id)}"><span class="directory-symbol">${kind==='teacher'?`<img src="${esc(item.photo||safeHref(item.avatarUrl))}" alt="">`:icon(item.icon||'network')}</span><div class="directory-copy"><div class="directory-title"><h2>${esc(item.name)}</h2>${kind==='direction'?`<span class="directory-badge">${official?'公开研究方向':'相关成果领域'}</span>`:''}</div><p>${esc(item.definition||item.subtitle||item.focus||item.title||'')}</p><div class="directory-meta"><span>${esc(people)}</span><span>${kind==='teacher'&&!item.papers.length?'官网公开资料':item.papers.length+' 篇收录成果'}</span></div></div><span class="directory-arrow">${icon('arrow')}</span></a>`;
    }).join(''):'<div class="directory-empty" role="status">没有找到相关内容，可以换一个关键词。</div>';
  }
  function safeHref(value) {
    if (typeof value !== 'string') return '';
    return /^https?:\/\//i.test(value) || /^\/(?!\/)/.test(value) ? value : '';
  }
  function nativeAlias(kind,item) {
    const identity=Object.entries(nativeIdentity[kind]).find(([,v])=>v.id===item.id);
    return identity?.[0] || item.id;
  }
  async function loadNativeDirectory(kind,request) {
    if(!window.iwikiResearch?.getProfessors || !window.iwikiResearch?.getDirections)return;
    try {
      const [professors,directions]=await Promise.all([window.iwikiResearch.getProfessors({page:1,pageSize:100}),window.iwikiResearch.getDirections({page:1,pageSize:100})]);
      if(request!==moduleRequest||current.kind!==kind)return;
      for(const [type,result] of [['teacher',professors],['direction',directions]]) {
        nativeDirectory[type]=(result.items||[]).map(item=>({...item,alias:nativeAlias(type,item)}));
        for(const item of nativeDirectory[type]) nativeEntities[type][item.alias]=item;
      }
      renderDirectoryResults($('#research-directory-search')?.value||'');
    } catch(error) {
      if(request===moduleRequest&&current.kind===kind) $('#research-directory-status').textContent='补充资料暂时无法读取，已收录文档仍可阅读。';
    }
  }
  function nativeSectionText(value,id) {
    return String(value||'').split(/\n\s*\n/).map((text,i)=>para(`${id}-${i}`,esc(text).replace(/\n/g,'<br>'))).join('');
  }
  function nativePaperCards(papers=[]) {
    return papers.map(p=>`<article class="paper-card"><h3>${esc(p.chineseTitle||p.title||p.name)}</h3><p>${esc(p.original||p.originalTitle||'')}</p>${nativeSectionText(p.summary||p.digest?.problem,'native-paper')}${safeHref(p.href)?external(safeHref(p.href),'阅读文档'):''}${safeHref(p.sourceUrl)?external(safeHref(p.sourceUrl),'公开来源'):''}</article>`).join('');
  }
  async function renderNativeDocument(route,request) {
    const identity=nativeIdentity[route.kind]?.[route.id], cached=nativeEntities[route.kind]?.[route.id];
    current={kind:route.kind,id:route.id};
    $('#document').innerHTML='<p class="empty-state" role="status">正在读取文档…</p>';
    $('#context-panel').innerHTML='';
    try {
      const item=cached||await (route.kind==='teacher'?window.iwikiResearch.getProfessor(identity.id):window.iwikiResearch.getDirection(identity.id));
      const pageId=route.kind==='teacher'?item.document?.pageId:(item.knowledgeRef?.target?.documentId||identity?.pageId);
      if(!pageId)throw new Error('该资料尚未绑定可阅读文档');
      const doc=await window.iwikiResearch.getShowcasePage(pageId);
      if(request!==moduleRequest||current.kind!==route.kind||current.id!==route.id)return;
      nativeEntities[route.kind][route.id]=item;
      const list=(rows,key)=>rows?.length?rows.map((r,i)=>`<article class="profile-info-card"><h3>${esc(r.title||r.name)}</h3>${nativeSectionText(r.body||r.why||r.description,`${key}-${i}`)}${safeHref(r.href||r.url)?external(safeHref(r.href||r.url),'查看资料'):''}</article>`).join(''):'';
      let body=docTop()+hero({name:doc.name,subtitle:doc.title||doc.subtitle});
      if(route.kind==='teacher') {
        body+=section('overview','01','个人介绍',nativeSectionText(doc.profileIntroduction||doc.profileSummary,'native-intro'));
        body+=section('research','02','研究方向',(doc.directions||[]).map(d=>`<a class="direction-chip" href="${href('direction',nativeAlias('direction',d))}">${esc(d.name)}</a>`).join(''));
        body+=section('resume','03','个人简历',list(doc.resumeSections,'native-resume'));
        body+=section('recruitment','04','招生与学生培养',list(doc.recruitmentSections,'native-recruitment'));
        body+=section('works','05','相关著作',nativePaperCards(doc.selectedPapers)+`<details class="all-papers"><summary>其他论著 · ${(doc.otherPapers||[]).length} 项</summary><div class="all-papers-body">${nativePaperCards(doc.otherPapers)}</div></details>`);
      } else {
        body+=section('overview','01','认识这个方向',nativeSectionText(doc.definition+'\n\n'+(doc.intro||''),'native-overview'));
        body+=section('questions','02','研究问题',(doc.questions||[]).map((q,i)=>`<article class="profile-info-card"><h3>${esc(q.title)}</h3>${nativeSectionText([q.boundary,q.challenge,q.approach,q.evidence].filter(Boolean).join('\n\n'),`native-question-${i}`)}</article>`).join(''));
        body+=section('works','03','代表工作',nativePaperCards(doc.papers));
        body+=section('learning','04','从哪里开始学',list(doc.prerequisites,'native-prerequisite')+list(doc.learning,'native-learning'));
        body+=section('people','05','相关导师',(doc.professors||[]).map(p=>`<a class="direction-chip" href="${href('teacher',nativeAlias('teacher',p))}">${esc(p.name)}</a>`).join(''));
      }
      body+=customNotes()+`<footer class="doc-footer"><p>${esc(doc.sourceStatus||'依据公开资料整理')}</p>${safeHref(item.homepageUrl)?external(safeHref(item.homepageUrl),'公开主页'):''}${safeHref(item.document?.href||item.href)?external(safeHref(item.document?.href||item.href),'原始文档'):''}</footer>`;
      $('#document').innerHTML=body;document.title=`${doc.name} · iWiki`;renderNavigation();renderContext();applyHighlights();
    } catch(error) {
      if(request!==moduleRequest)return;
      $('#document').innerHTML=`<p class="empty-state" role="status">${esc(errorMessage(error))}</p><a class="entity-link" href="#/${route.kind==='teacher'?'teachers':'directions'}">返回目录</a>`;
    }
  }
  function directoryDocument() {
    const teachers=current.kind==='teachers';
    return `<header class="directory-header"><span class="directory-eyebrow">RESEARCH & PROJECTS</span><h1>${teachers?'导师资料':'研究方向'}</h1><p>${teachers?'从公开资料了解导师，继续阅读研究方向与代表成果。':'从一个方向开始，了解研究问题、代表工作与入门路径。'}</p></header><div class="directory-toolbar"><label class="directory-search">${icon('search')}<input id="research-directory-search" type="search" aria-label="搜索${teachers?'导师':'研究方向'}" placeholder="${teachers?'搜索导师姓名、职称':'搜索方向、关键词或导师'}"></label><span id="research-directory-count" role="status"></span></div><div id="research-directory-results" class="research-directory"></div><p id="research-directory-status" role="status"></p>`;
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
    const note=[item.joinNote,item.audienceNote].filter(Boolean).join(' · ');
    const peopleLabel=[item.professor?.name,item.subgroupName].filter(Boolean).join(' · ');
    const validity=[item.validFrom||'未设开始',item.validUntil||'未设结束'].join(' 至 ');
    const modeLabel={online:'线上',offline:'线下',hybrid:'线上 / 线下'}[item.meetingMode]||item.meetingMode;
    const actions=[
      item.meetingCode?`<button class="text-button" type="button" data-action="copy-meeting-code" data-code="${esc(item.meetingCode)}">${icon('link')}复制会议号</button>`:'',
      window.ResearchWorkspace?.meetingOccurrenceInRange(item)?`<button class="text-button" type="button" data-action="export-meeting-ics" data-id="${esc(item.id)}">${icon('download')}导出日历</button>`:'',
      item.canEdit?`<button class="text-button" type="button" data-action="edit-meeting" data-id="${esc(item.id)}">${icon('edit')}编辑</button>${item.status==='active'?`<button class="text-button" type="button" data-action="disable-meeting" data-id="${esc(item.id)}" data-version="${Number(item.version)}">${icon('check')}撤销</button>`:''}`:''
    ].filter(Boolean).join('');
    return `<article class="research-directory-row research-meeting-row" data-id="${esc(item.id)}"><span class="directory-symbol">${icon('message')}</span><div class="directory-copy"><div class="directory-title"><h2>${esc(item.topic||item.title)}</h2><span class="directory-badge">${esc(item.group.name)}</span></div>${note?`<p>${esc(note)}</p>`:''}<dl class="workspace-facts"><div><dt>时间</dt><dd>星期${'一二三四五六日'[item.weekday-1]} ${esc(item.startTime)}–${esc(item.endTime)}（${esc(item.timezone)}）</dd></div><div><dt>有效日期</dt><dd>${esc(validity)}</dd></div><div><dt>方式</dt><dd>${esc(modeLabel)}${item.location?` · ${esc(item.location)}`:''}</dd></div>${peopleLabel?`<div><dt>人员</dt><dd>${esc(peopleLabel)}</dd></div>`:''}${item.meetingCode?`<div><dt>会议号</dt><dd>${esc(item.meetingCode)}</dd></div>`:''}</dl><div class="meeting-actions">${joinLink}${actions}</div></div></article>`;
  }
  function renderMeetings(result) {
    const items=result.items||[];
    meetingCache=items;
    const toolbar=$('.workspace-toolbar');if(toolbar)toolbar.innerHTML=workspaceControls('meetings');
    $('#workspace-content').innerHTML=items.length?items.map(meetingRow).join(''):'<div class="directory-empty" role="status">当前没有已公布的组会。</div>';
  }
  function selectOptions(items, selected='', placeholder='全部') {
    return `<option value="">${esc(placeholder)}</option>${items.map(item=>`<option value="${esc(item.id)}" ${item.id===selected?'selected':''}>${esc(item.name)}</option>`).join('')}`;
  }
  function workspaceDocument(kind) {
    const heading=portalSections.find(section=>section.id===kind).title;
    return `<header class="directory-header"><span class="directory-eyebrow">RESEARCH & PROJECTS</span><h1>${esc(heading)}</h1><p>${esc(sectionDescriptions[kind]||'')}</p></header><div class="workspace-toolbar">${workspaceControls(kind)}</div><div id="workspace-content" class="research-directory"></div><div id="research-module-status" role="status">正在读取栏目…</div>`;
  }
  function workspaceControls(kind) {
    const controls=[];
    if(kind==='meetings'&&capabilities?.isResearchAdmin) controls.push(`<label class="workspace-field"><span>查看范围</span><select data-meeting-filter="view"><option value="public" ${meetingFilters.view==='public'?'selected':''}>公开组会</option><option value="admin" ${meetingFilters.view==='admin'?'selected':''}>管理全部组会</option></select></label>`);
    if(kind==='meetings') controls.push(`<label class="workspace-field"><span>课题组</span><select data-meeting-filter="group" aria-label="按课题组筛选">${selectOptions(meetingOptions.groups,meetingFilters.groupId)}</select></label>`);
    if(kind==='meetings') controls.push(`<label class="workspace-field"><span>导师</span><select data-meeting-filter="professor" aria-label="按导师筛选">${selectOptions(meetingOptions.professors,meetingFilters.professorId)}</select></label>`);
    if(kind==='meetings') controls.push(`<label class="workspace-field"><span>星期</span><select data-meeting-filter="weekday" aria-label="按星期筛选"><option value="">全部</option>${[1,2,3,4,5,6,7].map(day=>`<option value="${day}" ${String(day)===meetingFilters.weekday?'selected':''}>星期${'一二三四五六日'[day-1]}</option>`).join('')}</select></label>`);
    if(kind==='meetings'&&capabilities?.canPublishMeeting) controls.push('<button class="primary-button" type="button" data-action="new-meeting">发布组会</button>');
    if(kind==='projects'&&capabilities?.canPublishMentorProject) controls.push('<button class="primary-button" type="button" data-action="new-project-recruitment">发布项目与招募</button>');
    if(kind==='competitions') controls.push(`<div class="segmented" role="group" aria-label="竞赛栏目">${[['catalog','目录'],['timeline','时间轴'],['activities','活动']].map(([value,label])=>`<button type="button" data-competition-tab="${value}" class="${competitionTab===value?'active':''}" aria-pressed="${competitionTab===value}">${label}</button>`).join('')}</div>`);
    if(kind==='competitions'&&capabilities?.canPublishActivity) controls.push('<button class="primary-button" type="button" data-action="new-activity">发布活动</button>');
    if(kind==='groups'&&capabilities?.isResearchAdmin) controls.push('<button class="primary-button" type="button" data-action="new-group">新建科研组</button>');
    if(kind==='teams'&&capabilities?.canPublishTeamPost) controls.push('<button class="primary-button" type="button" data-action="new-team-post">发布组队</button>');
    return controls.join('');
  }
  function projectRow(item) {
    const status={planned:'筹备中',active:'进行中',completed:'已完成',cancelled:'已取消'}[item.status]||item.status;
    const professors=(item.professors||[]).map(professor=>professor.name).filter(Boolean).join(' · ');
    const dates=[item.startsOn,item.endsOn].filter(Boolean).join(' 至 ');
    const documentUrl=safeHref(item.documentUrl);
    return `<article class="research-directory-row" data-project-id="${esc(item.id)}"><span class="directory-symbol">${icon('file')}</span><div class="directory-copy"><div class="directory-title"><h2>${esc(item.title)}</h2><span class="directory-badge">${esc(status)}</span></div><p>${esc(item.summary||'')}</p><div class="directory-meta">${professors?`<span>${esc(professors)}</span>`:''}${dates?`<span>${esc(dates)}</span>`:''}</div>${documentUrl?`<div class="meeting-actions">${external(documentUrl,'项目文档')}</div>`:''}</div></article>`;
  }
  function recruitmentRow(item) {
    const actions=[
      '<button class="text-button" type="button" data-action="project-detail" data-id="'+esc(item.id)+'">详情</button>',
      item.canEdit?`<button class="text-button" type="button" data-action="edit-project-recruitment" data-id="${esc(item.id)}">编辑</button>`:'',
      item.canEdit&&item.status==='published'?`<button class="text-button" type="button" data-action="end-recruitment" data-id="${esc(item.id)}" data-version="${Number(item.version)}">结束</button>`:'',
      item.canEdit&&item.status!=='withdrawn'?`<button class="text-button" type="button" data-action="withdraw-recruitment" data-id="${esc(item.id)}" data-version="${Number(item.version)}">撤销</button>`:''
    ].filter(Boolean).join('');
    return `<article class="research-directory-row" data-id="${esc(item.id)}"><span class="directory-symbol">${icon('file')}</span><div class="directory-copy"><div class="directory-title"><h2>${esc(item.title)}</h2><span class="directory-badge">${esc(item.status)}</span></div><p>${esc(item.summary)}</p><div class="directory-meta"><span>${esc(item.professor.name)}</span>${item.deadlineAt?`<span>截止 ${esc(item.deadlineAt.slice(0,10))}</span>`:''}${item.neededRoles.length?`<span>${esc(item.neededRoles.join('、'))}</span>`:''}</div><div class="meeting-actions">${actions}</div></div></article>`;
  }
  function activityRow(item) {
    const actions=[
      '<button class="text-button" type="button" data-action="activity-detail" data-id="'+esc(item.id)+'">详情</button>',
      item.canEdit?`<button class="text-button" type="button" data-action="edit-activity" data-id="${esc(item.id)}">编辑</button>`:'',
      item.canEdit&&item.status==='published'?`<button class="text-button" type="button" data-action="withdraw-activity" data-id="${esc(item.id)}" data-version="${Number(item.version)}">撤销</button>`:''
    ].filter(Boolean).join('');
    return `<article class="research-directory-row" data-id="${esc(item.id)}"><span class="directory-symbol">${icon('star')}</span><div class="directory-copy"><div class="directory-title"><h2>${esc(item.title)}</h2><span class="directory-badge">${esc(item.statusLabel||item.status)}</span></div><p>${esc(item.summary)}</p><div class="directory-meta">${item.period?`<span>${esc(item.period)}</span>`:''}${item.organizer?`<span>${esc(item.organizer)}</span>`:''}</div><div class="meeting-actions">${actions}</div></div></article>`;
  }
  function teamRow(item) {
    const actions=[
      item.canEdit?`<button class="text-button" type="button" data-action="edit-team-post" data-id="${esc(item.id)}">编辑</button>`:'',
      item.canEdit&&item.status==='open'?`<button class="text-button" type="button" data-action="close-team-post" data-id="${esc(item.id)}" data-version="${Number(item.version)}">结束</button>`:''
    ].filter(Boolean).join('');
    return `<article class="research-directory-row" data-id="${esc(item.id)}"><span class="directory-symbol">${icon('user')}</span><div class="directory-copy"><div class="directory-title"><h2>${esc(item.title)}</h2><span class="directory-badge">${esc(item.status)}</span></div><p>${esc(item.summary)}</p><div class="directory-meta"><span>${esc(item.initiatorName)}</span>${item.initiatorGrade?`<span>${esc(item.initiatorGrade)}</span>`:''}<span>${esc(item.neededRoles.map(role=>role.label).join('、'))}</span></div>${item.contact?`<p class="team-contact">联系方式：${esc(item.contact)}</p>`:''}<div class="meeting-actions">${actions}</div></div></article>`;
  }
  function adminRow(label,meta,actions='') {
    return `<article class="research-directory-row"><span class="directory-symbol">${icon('network')}</span><div class="directory-copy"><div class="directory-title"><h2>${esc(label)}</h2></div><div class="directory-meta">${meta.map(value=>`<span>${esc(value)}</span>`).join('')}</div>${actions?`<div class="meeting-actions">${actions}</div>`:''}</div></article>`;
  }
  function renderWorkspace(kind,data) {
    const toolbar=$('.workspace-toolbar');if(toolbar)toolbar.innerHTML=workspaceControls(kind);
    const root=$('#workspace-content');
    if(kind==='groups') root.innerHTML=data.items.length?data.items.map(item=>adminRow(item.name,[item.kind,item.description||'暂无说明',item.status],capabilities?.isResearchAdmin?`<button class="text-button" type="button" data-action="edit-group" data-id="${esc(item.id)}">编辑</button>`:'')).join(''):'<div class="empty-state" role="status">还未收录科研组。</div>';
    if(kind==='projects') { const rows=[...(data.projects.items||[]).map(projectRow),...(data.recruitments.items||[]).map(recruitmentRow)];root.innerHTML=rows.length?rows.join(''):'<div class="empty-state" role="status">当前没有可展示的项目与招募。</div>'; }
    if(kind==='competitions') {
      if(competitionTab==='catalog') root.innerHTML=[...(data.catalog.technology||[]),...(data.catalog.nonTechnology||[])].map(item=>adminRow(item.competitionName,[item.organizer,item.classLevel,item.previousEventDate||'往届时间待补充'],item.awards?.length?`<details class="citation-detail"><summary>获奖等级</summary><div class="all-papers-body">${item.awards.map(award=>`<div>${esc(award.award)} · ${esc(award.bonusLevel)}</div>`).join('')}</div></details>`:'')).join('')||'<div class="empty-state">目录暂未收录。</div>';
      if(competitionTab==='timeline') root.innerHTML=(data.timeline||[]).map(item=>adminRow(item.competitionName,[item.previousEventDate||'待补充',item.organizer,item.source],item.documentUrl?external(item.documentUrl,'关联通知'):'')).join('')||'<div class="empty-state">时间轴暂未收录。</div>';
      if(competitionTab==='activities') root.innerHTML=data.activities.items.length?data.activities.items.map(activityRow).join(''):'<div class="empty-state" role="status">当前没有已公布活动。</div>';
    }
    if(kind==='teams') root.innerHTML=data.items.length?data.items.map(teamRow).join(''):'<div class="empty-state" role="status">当前没有组队信息。</div>';
    workspaceCache[kind]=data;
    if(kind==='admin-settings') {
      const manage=capabilities?.canManageProfessors,admin=capabilities?.isResearchAdmin;
      const admins=(data.admins.admins||[]).map(a=>adminRow(a.name,['科研管理员'],admin?`<button class="text-button" data-action="revoke-role" data-user="${esc(a.userId)}" data-role="research_admin">移除管理员</button>`:'')).join('');
      const directions=data.directions.items.map(item=>adminRow(item.name,[item.professorCount+' 位导师',item.isEnabled?'启用':'停用'],manage?`<button class="text-button" data-action="edit-direction" data-id="${esc(item.id)}">编辑</button>`:'')).join('');
      const professors=data.professors.items.map(item=>adminRow(item.name,[item.title,item.document.state],manage?`<button class="text-button" data-action="edit-professor" data-id="${esc(item.id)}">编辑资料</button><button class="text-button" data-action="bind-professor-document" data-id="${esc(item.id)}">绑定现有文档</button><button class="text-button" data-action="create-professor-document" data-id="${esc(item.id)}">创建文档</button>`:'')).join('');
      const groups=data.groups.items.map(item=>adminRow(item.name,[item.status],admin?`<button class="text-button" data-action="edit-group" data-id="${esc(item.id)}">编辑</button>${item.status==='active'?`<button class="text-button" data-action="disable-group" data-id="${esc(item.id)}">停用</button>`:''}`:'')).join('');
      root.innerHTML=`${admin?`<section class="admin-panel"><h2>科研角色</h2><div class="workspace-toolbar"><label class="workspace-field"><span>查找用户</span><input data-admin-search="roles" aria-label="查找科研角色用户"></label><button class="secondary-button" data-action="search-roles">查询</button><button class="secondary-button" data-action="grant-role">授予角色</button></div>${admins}<div id="permission-results"></div></section>`:''}<section class="admin-panel"><h2>研究方向</h2>${manage?'<button class="secondary-button" data-action="new-direction">新建方向</button>':''}${directions||'<p class="empty-state">暂无方向。</p>'}</section><section class="admin-panel"><h2>导师资料与文档</h2>${manage?'<button class="secondary-button" data-action="new-professor">新建导师</button>':''}${professors||'<p class="empty-state">暂无导师。</p>'}</section>${admin?`<section class="admin-panel"><h2>科研组</h2><button class="secondary-button" data-action="new-group">新建科研组</button>${groups}</section>`:''}`;

    }
  }
  async function loadResearchModule(id) {
    const request=++moduleRequest, workspace=++workspaceRequest;
    try {
      if(!window.iwikiResearch?.getCapabilities) throw new Error('科研服务未就绪');
      const configuration=window.iwikiResearch.getConfiguration?await window.iwikiResearch.getConfiguration():{state:'ready'};
      if(configuration.state!=='ready')throw new Error('科研服务尚未配置：'+(configuration.missing||[]).join('、'));
      capabilities=capabilities||await window.iwikiResearch.getCapabilities();
      if(id==='meetings') {
        const [groups,professors]=await Promise.all([
          window.iwikiResearch.getResearchGroups({page:1,pageSize:100}),
          window.iwikiResearch.getProfessors({page:1,pageSize:100})
        ]);
        if(workspace!==workspaceRequest||current.kind!==id)return;
        meetingOptions={groups:groups.items||[],professors:professors.items||[]};
      }
      let data;
      if(id==='meetings') {
        const query={page:1,pageSize:50};
        if(meetingFilters.groupId)query.groupId=meetingFilters.groupId;
        if(meetingFilters.professorId)query.professorId=meetingFilters.professorId;
        if(meetingFilters.weekday)query.weekday=Number(meetingFilters.weekday);
        data=await (meetingFilters.view==='admin'&&capabilities?.isResearchAdmin?window.iwikiResearch.getAdminMeetings(query):window.iwikiResearch.getMeetings(query));
      }
      else if(id==='groups') data=await window.iwikiResearch.getResearchGroups({page:1,pageSize:50,status:'active'});
      else if(id==='projects') {
        const results=await Promise.allSettled([window.iwikiResearch.getProjects({page:1,pageSize:50}),window.iwikiResearch.getProjectRecruitments({page:1,pageSize:50}),window.iwikiResearch.getProfessors({page:1,pageSize:100})]);
        const value=index=>results[index].status==='fulfilled'?results[index].value:{items:[]};
        data={projects:value(0),recruitments:value(1),errors:results.filter(result=>result.status==='rejected').map(result=>typeof result.reason?.message==='string'?result.reason.message:'部分资料暂时无法读取')};
        if(request===moduleRequest)meetingOptions.professors=value(2).items||[];
      }
      else if(id==='competitions') data={
        catalog:await window.iwikiResearch.getCompetitionCatalog(),
        timeline:await window.iwikiResearch.getCompetitionTimeline(),
        activities:await window.iwikiResearch.getActivities({page:1,pageSize:50})
      };
      else if(id==='teams') data=await window.iwikiResearch.getTeamPosts({page:1,pageSize:50,status:'open'});
      else if(id==='admin-settings') {
        const manage=capabilities?.canManageProfessors,admin=capabilities?.isResearchAdmin;
        const adminData=await Promise.all([manage?window.iwikiResearch.getDirections({page:1,pageSize:100}):{items:[]},manage?window.iwikiResearch.getProfessors({page:1,pageSize:100}):{items:[]},admin?window.iwikiResearch.getResearchGroups({page:1,pageSize:100}):{items:[]},admin?window.iwikiResearch.getResearchAdmins():{admins:[]}]);
        data={directions:adminData[0],professors:adminData[1],groups:adminData[2],admins:adminData[3]};

      }
      if(workspace!==workspaceRequest||request!==moduleRequest||current.kind!==id)return;
      if(id==='meetings')renderMeetings(data);else renderWorkspace(id,data);
      $('#research-module-status').textContent=(data.errors||[]).join('；');
      if(id==='projects')void openProjectDeepLink(request,workspace);
    } catch(error) {
      if(request!==moduleRequest||current.kind!==id)return;
      if(workspace!==workspaceRequest||request!==moduleRequest||current.kind!==id)return;
      $('#research-module-status').innerHTML=`暂时无法读取栏目：${esc(error instanceof Error?error.message:'请稍后重试')} <button class="text-button" data-action="retry-module">重新加载</button>`;
    }
  }
  async function openProjectDeepLink(request,workspace) {
    const route=parseRoute(),recruitment=route.params.get('recruitment'),project=route.params.get('project');
    if(!recruitment&&!project)return;
    const generation=dialogGeneration,hash=location.hash;
    const isCurrent=()=>request===moduleRequest&&workspace===workspaceRequest&&current.kind==='projects'&&location.hash===hash&&generation===dialogGeneration;
    try {
      const item=await (recruitment?window.iwikiResearch.getRecruitment(recruitment):window.iwikiResearch.getProject(project));
      if(!isCurrent())return;
      if(recruitment)projectDetail(item);
      else detailDialog(item.title,[['导师',(item.professors||[]).map(professor=>professor.name).join(' · ')],['状态',{planned:'筹备中',active:'进行中',completed:'已完成',cancelled:'已取消'}[item.status]||item.status],['摘要',item.summary],['详情',item.details],['开始日期',item.startsOn],['结束日期',item.endsOn]],safeHref(item.documentUrl)?external(item.documentUrl,'项目文档'):'');
    } catch(error) {
      if(!isCurrent())return;
      const status=$('#research-module-status');
      status.textContent=[status.textContent,'无法打开详情：'+(error instanceof Error?error.message:'请稍后重试')].filter(Boolean).join('；');
    }
  }
  function fieldLabel(text,name,input) { return `<label class="workspace-field"><span>${esc(text)}</span>${input.replace('__NAME__',esc(name))}</label>`; }
  const textInput=(name,value='',type='text')=>`<input class="dialog-input" type="${type}" data-field="__NAME__" value="${esc(value ?? '')}">`;
  const areaInput=(name,value='')=>`<textarea class="editor-textarea" data-field="__NAME__">${esc(value ?? '')}</textarea>`;
  const selectInput=(name,options,value='')=>`<select class="dialog-input" data-field="__NAME__">${options.map(([option,label])=>`<option value="${esc(option)}" ${String(option)===String(value)?'selected':''}>${esc(label)}</option>`).join('')}</select>`;
  function formFields(fields) { return fields.map(([label,name,type,value])=>type==='textarea'?fieldLabel(label,name,areaInput(name,value)):type&&typeof type==='object'?fieldLabel(label,name,selectInput(name,type.options||[],value)):fieldLabel(label,name,textInput(name,value,type||'text'))).join(''); }
  function readFields(root) {
    const values={};
    root.querySelectorAll('[data-field]').forEach(input=>{
      const key=input.dataset.field; values[key]=input.type==='checkbox'?input.checked:input.value;
    });
    return values;
  }
  function formStatus(message,kind='error') { const node=$('[data-form-status]');if(node){node.textContent=message;node.dataset.kind=kind;} }
  const errorMessage = error => typeof error?.message==='string'&&error.message?error.message:'保存失败，请检查内容后重试';
  async function submitWorkspaceForm(button,action,successMessage) {
    const body=$('#dialog-body'),generation=dialogGeneration,route=current.kind;
    try {
      const saved=await ResearchWorkspace.guardSubmit(button,async()=>{formStatus('正在保存…','pending');await action(readFields(body));});
      if(!saved||generation!==dialogGeneration||route!==current.kind)return false;
      closeDialog();toast(successMessage);await loadResearchModule(route);return true;
    } catch(error) {
      if(generation===dialogGeneration&&route===current.kind) formStatus(errorMessage(error));
      return false;
    }
  }
  function meetingFormFields(item={}) {
    return formFields([
      ['主题','topic','text',item.topic||''],['课题组','groupId',{options:meetingOptions.groups.map(g=>[g.id,g.name])},item.group?.id||''],
      ['导师','professorId',{options:[['','不指定'],...meetingOptions.professors.map(p=>[p.id,p.name])]},item.professor?.id||''],
      ['星期','weekday',{options:[[1,'星期一'],[2,'星期二'],[3,'星期三'],[4,'星期四'],[5,'星期五'],[6,'星期六'],[7,'星期日']]},item.weekday||1],
      ['开始时间','startTime','time',item.startTime||'15:00'],['结束时间','endTime','time',item.endTime||'16:30'],
      ['时区','timezone','text',item.timezone||'Asia/Shanghai'],
      ['方式','meetingMode',{options:[['online','线上'],['offline','线下'],['hybrid','线上 / 线下']]},item.meetingMode||'online'],
      ['地点','location','text',item.location||''],['会议号','meetingCode','text',item.meetingCode||''],
      ['加入链接','joinUrl','url',item.joinUrl||''],['有效开始','validFrom','date',item.validFrom||''],['有效结束','validUntil','date',item.validUntil||''],
      ['加入备注','joinNote','textarea',item.joinNote||''],['子组','subgroupName','text',item.subgroupName||''],['受众说明','audienceNote','textarea',item.audienceNote||'']
    ]);
  }
  function openMeetingForm(item) {
    const version=Number(item.version||0);
    openDialog(item.id?'编辑组会':'发布组会',`<div class="workspace-form">${meetingFormFields(item)}<p class="editor-help">日历只导出有效范围内的一次实际会议，不会创建永续重复。</p><p data-form-status role="status"></p><div class="dialog-footer"><button class="secondary-button" type="button" data-action="close-dialog">取消</button><button class="primary-button" type="button" data-action="submit-meeting" data-id="${esc(item.id||'')}" data-version="${version}">${item.id?'保存修改':'发布组会'}</button></div></div>`);
  }
  function projectFormFields(item={}) {
    return formFields([
      ['项目标题','title','text',item.title||''],['负责导师','professorId',{options:meetingOptions.professors.map(p=>[p.id,p.name])},item.professor?.id||''],
      ['简介','summary','textarea',item.summary||''],['详情','details','textarea',item.details||''],
      ['招募要求','requirements','textarea',item.requirements||''],['岗位（逗号分隔）','neededRoles','text',(item.neededRoles||[]).join('，')],
      ['联系方式','contact','text',item.contact||''],['截止日期','deadlineAt','date',item.deadlineAt?.slice(0,10)||'']
    ]);
  }
  function openProjectForm(item) {
    const version=Number(item.version||0);
    openDialog(item.id?'编辑项目与招募':'发布项目与招募',`<div class="workspace-form">${projectFormFields(item)}<p data-form-status role="status"></p><div class="dialog-footer"><button class="secondary-button" type="button" data-action="close-dialog">取消</button><button class="primary-button" type="button" data-action="submit-project-recruitment" data-id="${esc(item.id||'')}" data-version="${version}">${item.id?'保存修改':'发布'}</button></div></div>`);
  }
  function localDateTimeInput(value) {
    if(!value)return '';const date=new Date(value);if(!Number.isFinite(date.getTime()))return '';
    return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);
  }
  function isoLocalDateTime(value) {
    if(!value)return null;const date=new Date(value);if(!Number.isFinite(date.getTime()))throw new Error('请填写有效的本地日期和时间');
    return date.toISOString();
  }
  function activityFormFields(item={}) {
    return formFields([
      ['标题','title','text',item.title||''],['类型','activityType',{options:[['competition','竞赛'],['activity','活动'],['lecture','讲座']]},item.activityType||'activity'],
      ['摘要','summary','textarea',item.summary||''],['详情','details','textarea',item.details||''],
      ['科研空间文档 ID','pageId','text',item.pageId||''],['开始时间（本地时区）','startsAt','datetime-local',localDateTimeInput(item.startsAt)],
      ['结束时间（本地时区）','endsAt','datetime-local',localDateTimeInput(item.endsAt)],['来源','sourceName','text',item.sourceName||''],
      ['状态','status',{options:[['published','发布'],['draft','草稿'],['ended','已结束']]},item.status||'published']
    ]);
  }
  function openActivityForm(item) {
    const version=Number(item.version||0);
    openDialog(item.id?'编辑活动':'发布活动',`<div class="workspace-form">${activityFormFields(item)}<p data-form-status role="status"></p><div class="dialog-footer"><button class="secondary-button" type="button" data-action="close-dialog">取消</button><button class="primary-button" type="button" data-action="submit-activity" data-id="${esc(item.id||'')}" data-version="${version}">${item.id?'保存修改':'发布'}</button></div></div>`);
  }
  function teamFormFields(item={}) {
    return formFields([
      ['标题','title','text',item.title||''],['说明','summary','textarea',item.summary||''],
      ['年级','initiatorGrade','text',item.initiatorGrade||''],
      ['岗位（key:标签，逗号分隔）','neededRoles','text',(item.neededRoles||[]).map(role=>`${role.key}:${role.label}`).join('，')],
      ['联系方式','contact','text',item.contact||''],['失效时间（本地时区）','expiresAt','datetime-local',localDateTimeInput(item.expiresAt)]
    ]);
  }
  function openTeamForm(item) {
    const version=Number(item.version||0);
    openDialog(item.id?'编辑组队':'发布组队',`<div class="workspace-form">${teamFormFields(item)}<p data-form-status role="status"></p><div class="dialog-footer"><button class="secondary-button" type="button" data-action="close-dialog">取消</button><button class="primary-button" type="button" data-action="submit-team-post" data-id="${esc(item.id||'')}" data-version="${version}">${item.id?'保存修改':'发布'}</button></div></div>`);
  }
  function detailDialog(title,pairs,actions='') {
    openDialog(title,`<dl class="workspace-facts">${pairs.filter(([,value])=>value!==null&&value!==undefined&&value!=='').map(([label,value])=>`<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>${actions?`<div class="meeting-actions">${actions}</div>`:''}<div class="dialog-footer"><form method="dialog"><button class="secondary-button">关闭</button></form></div>`);
  }
  function projectDetail(item) {
    detailDialog(item.title,[['导师',item.professor.name],['状态',item.status],['摘要',item.summary],['要求',item.requirements],['详情',item.details],['联系方式',item.contact],['截止',item.deadlineAt?.slice(0,10)]],item.documentUrl?external(item.documentUrl,'项目文档'):'');
  }
  function activityDetail(item) {
    detailDialog(item.title,[['状态',item.statusLabel||item.status],['时间',item.period],['组织',item.organizer],['摘要',item.summary],['详情',item.details]],`${item.documentUrl?external(item.documentUrl,'活动文档'):''}${item.officialUrl?external(item.officialUrl,'官方来源'):''}`);
  }
  function parseRoles(value,withLabel=true) {
    return String(value||'').split(/[，,]/).map(part=>part.trim()).filter(Boolean).map((part,index)=>withLabel?(()=>{const [key,...rest]=part.split(':');return {key:key.trim(),label:rest.join(':').trim()||key.trim(),sortOrder:index};})():({key:part,label:part,sortOrder:index}));
  }
  async function submitMeeting(button) {
    const values=readFields($('#dialog-body')),id=button.dataset.id,version=Number(button.dataset.version||0);
    const payload={...values,weekday:Number(values.weekday),expectedVersion:version};
    if(!id){delete payload.expectedVersion;payload.isPublic=true;}
    await submitWorkspaceForm(button,async()=>id?await window.iwikiResearch.updateMeeting(id,payload):await window.iwikiResearch.createMeeting(payload),id?'组会已保存':'组会已发布');
  }
  async function submitProjectRecruitment(button) {
    const values=readFields($('#dialog-body')),id=button.dataset.id,version=Number(button.dataset.version||0);
    const payload={...values,neededRoles:String(values.neededRoles||'').split(/[，,]/).map(s=>s.trim()).filter(Boolean),expectedVersion:version};
    await submitWorkspaceForm(button,async()=>id?await window.iwikiResearch.updatePublishedProjectRecruitment(id,payload):await window.iwikiResearch.createPublishedProjectRecruitment(payload),id?'项目与招募已保存':'项目与招募已发布');
  }
  async function submitActivity(button) {
    const values=readFields($('#dialog-body')),id=button.dataset.id,version=Number(button.dataset.version||0);
    const payload={...values,startsAt:isoLocalDateTime(values.startsAt),endsAt:isoLocalDateTime(values.endsAt),sourceName:values.sourceName||'手动发布',expectedVersion:version};
    await submitWorkspaceForm(button,async()=>id?await window.iwikiResearch.updateActivity(id,payload):await window.iwikiResearch.createActivity(payload),id?'活动已保存':'活动已发布');
  }
  async function submitTeamPost(button) {
    const values=readFields($('#dialog-body')),id=button.dataset.id,version=Number(button.dataset.version||0);
    const payload={...values,expiresAt:isoLocalDateTime(values.expiresAt),neededRoles:parseRoles(values.neededRoles),expectedVersion:version};
    await submitWorkspaceForm(button,async()=>id?await window.iwikiResearch.updateTeamPost(id,payload):await window.iwikiResearch.createTeamPost(payload),id?'组队已保存':'组队已发布');
  }
  async function runWorkspaceAction(button) {
    const id=button.dataset.id,version=Number(button.dataset.version||0);
    try {
      if(button.disabled)return;
      button.disabled=true;const generation=dialogGeneration,route=current.kind;
      const openIfCurrent=fn=>value=>{if(generation===dialogGeneration&&route===current.kind)fn(value);};
      if(button.dataset.action==='edit-meeting')openIfCurrent(openMeetingForm)(await window.iwikiResearch.getMeeting(id));
      else if(button.dataset.action==='disable-meeting')await window.iwikiResearch.deactivateMeeting(id,version),toast('组会已撤销');
      else if(button.dataset.action==='project-detail')openIfCurrent(projectDetail)(await window.iwikiResearch.getRecruitment(id));
      else if(button.dataset.action==='edit-project-recruitment')openIfCurrent(openProjectForm)(await window.iwikiResearch.getRecruitment(id));
      else if(button.dataset.action==='end-recruitment')await window.iwikiResearch.endRecruitment(id),toast('招聘已结束');
      else if(button.dataset.action==='withdraw-recruitment')await window.iwikiResearch.withdrawRecruitment(id),toast('招聘已撤销');
      else if(button.dataset.action==='activity-detail')openIfCurrent(activityDetail)(await window.iwikiResearch.getActivity(id));
      else if(button.dataset.action==='edit-activity')openIfCurrent(openActivityForm)(await window.iwikiResearch.getActivity(id));
      else if(button.dataset.action==='withdraw-activity')await window.iwikiResearch.withdrawActivity(id,version),toast('活动已撤销');
      else if(button.dataset.action==='edit-team-post')openIfCurrent(openTeamForm)(await window.iwikiResearch.getTeamPost(id));
      else if(button.dataset.action==='close-team-post')await window.iwikiResearch.updateTeamPost(id,{status:'closed',expectedVersion:version}),toast('组队已结束');
      if(!['edit-meeting','project-detail','edit-project-recruitment','activity-detail','edit-activity','edit-team-post'].includes(button.dataset.action))await loadResearchModule(current.kind);
    } catch(error) { toast(error instanceof Error?error.message:'操作失败，请重试'); } finally { button.disabled=false; }
  }
  function openAdminForm(action,sourceButton) {
    const id=sourceButton?.dataset.id||'', data=workspaceCache['admin-settings']||{}, type=action.includes('group')?'group':action.includes('direction')?'direction':action.includes('professor')&&!action.includes('document')?'professor':'';
    const rows=type==='group'?(data.groups?.items||workspaceCache.groups?.items):type==='direction'?data.directions?.items:data.professors?.items;
    const item=rows?.find(row=>row.id===id)||{};
    let fields=[],title='',submit='';
    if(type==='group') { title=id?'编辑科研组':'新建科研组';submit='submit-group';fields=[['名称','name','text',item.name],...(!id?[['类型','kind',{options:[['research_group','科研组'],['lab','实验室']]}]]:[]),['说明','description','textarea',item.description],['导师 ID（逗号分隔）','professorIds','text',(item.professorIds||[]).join('，')]]; }
    if(type==='direction') { title=id?'编辑研究方向':'新建研究方向';submit='submit-direction';fields=[['名称','name','text',item.name],['说明','plainDescription','textarea',item.plainDescription],['本科生可以参与','undergraduateWork','textarea',item.undergraduateWork],['基础要求','prerequisites','textarea',item.prerequisites],['关键词（逗号分隔）','keywords','text',(item.keywords||[]).join('，')],['状态','isEnabled',{options:[['true','启用'],['false','停用']]},String(item.isEnabled??true)]]; }
    if(type==='professor') { title=id?'编辑导师':'新建导师';submit='submit-professor';fields=[['姓名','name','text',item.name],['职称','title','text',item.title],['组织','organization','text',item.organization],['介绍','profileSummary','textarea',item.profileSummary],['联系信息','contactSummary','text',item.contactSummary],['主页','homepageUrl','url',item.homepageUrl],['状态','status',{options:[['active','启用'],['inactive','停用']]},item.status||'active']]; }
    if(action==='grant-role') { title='授予科研角色';submit='submit-role';fields=[['用户 ID','userId','text',''],['角色','role',{options:[['research_admin','科研管理员'],['content_publisher','内容发布'],['meeting_publisher','组会发布'],['professor_manager','导师管理']]}]]; }
    if(action==='bind-professor-document') { title='绑定导师文档';submit='submit-document-bind';fields=[['现有文档 ID','documentId','text','']]; }
    openDialog(title,`<div class="workspace-form">${formFields(fields)}<p data-form-status role="status"></p><div class="dialog-footer"><button class="secondary-button" data-action="close-dialog">取消</button><button class="primary-button" data-action="${submit}" data-id="${esc(id)}" data-version="${Number(item.version||0)}">保存</button></div></div>`);
  }
  async function submitAdminForm(button) {
    const action=button.dataset.action,id=button.dataset.id;
    await submitWorkspaceForm(button,async values=>{
      const payload={...values};if(id)payload.expectedVersion=Number(button.dataset.version);
      if(action==='submit-group') { payload.professorIds=String(values.professorIds||'').split(/[，,]/).map(s=>s.trim()).filter(Boolean);await (id?window.iwikiResearch.updateResearchGroup(id,payload):window.iwikiResearch.createResearchGroup(payload)); }
      else if(action==='submit-professor')await (id?window.iwikiResearch.updateProfessor(id,payload):window.iwikiResearch.createProfessor(payload));
      else if(action==='submit-direction') { payload.isEnabled=values.isEnabled==='true';payload.keywords=String(values.keywords||'').split(/[，,]/).map(s=>s.trim()).filter(Boolean);await (id?window.iwikiResearch.updateDirection(id,payload):window.iwikiResearch.createDirection(payload)); }
      else if(action==='submit-role')await window.iwikiResearch.grantResearchRole(values.userId,values.role);
      else if(action==='submit-document-bind')await window.iwikiResearch.bindProfessorDocument(id,values.documentId);
    },'设置已保存');
  }
  async function searchRoles(button) {
    const request=moduleRequest,q=$('[data-admin-search="roles"]')?.value||'';
    if(button.disabled)return;button.disabled=true;
    try {
      const users=await window.iwikiResearch.searchPermissionUsers(q);
      if(request!==moduleRequest||current.kind!=='admin-settings')return;
      permissionUsers=users;
      $('#permission-results').innerHTML=users.map(u=>adminRow(u.name,[u.id,u.email||'',...u.roles],u.roles.map(role=>`<button class="text-button" data-action="revoke-role" data-user="${esc(u.id)}" data-role="${esc(role)}">移除 ${esc(role)}</button>`).join(''))).join('')||'<p class="empty-state">没有匹配用户。</p>';
    } catch(error){toast(errorMessage(error));}finally{button.disabled=false;}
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
    if(changed)closeDialog();
    if(portalSections.some(section=>section.id===route.kind)&&!route.id) {
      current={kind:route.kind,id:''};selected=null;activeComment=null;
      document.body.classList.add('portal-view');document.body.classList.remove('navigation-open','context-open');
      $('#selection-toolbar').hidden=true;$('#entity-preview').hidden=true;
      document.title=`${portalSections.find(section=>section.id===route.kind).title} · iWiki`;
      $('#document').innerHTML=['directions','teachers'].includes(route.kind)?directoryDocument():workspaceDocument(route.kind);
      renderNavigation();renderContext();
      if(['directions','teachers'].includes(route.kind)){renderDirectoryResults();void loadNativeDirectory(route.kind,moduleRequest);}else void loadResearchModule(route.kind);
      if(changed)window.scrollTo({top:0,behavior:'instant'});
      return;
    }
    document.body.classList.remove('portal-view');
    if(!collection[route.kind]?.[route.id]&&(nativeIdentity[route.kind]?.[route.id]||nativeEntities[route.kind]?.[route.id])) { void renderNativeDocument(route,moduleRequest);return; }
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
  function openDialog(title,body) { dialogGeneration++;const d=$('#main-dialog');$('#dialog-title').textContent=title;$('#dialog-body').innerHTML=body;if(!d.open)d.showModal(); }
  function closeDialog() { dialogGeneration++;$('#main-dialog').close();commentDraft=null; }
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
    if(target.dataset.competitionTab){competitionTab=target.dataset.competitionTab;renderRoute();return;}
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
    else if(action==='export-meeting-ics') {
      const item=meetingCache.find(meeting=>meeting.id===target.dataset.id),content=item&&ResearchWorkspace.meetingIcs(item);
      if(!content) { toast('有效范围内没有可导出的会议'); return; }
      ResearchWorkspace.downloadText('meeting.ics',content);
      toast('已导出一次会议');
    }
    else if(action==='new-meeting')openMeetingForm({});
    else if(action==='submit-meeting')await submitMeeting(target);
    else if(action==='new-project-recruitment')openProjectForm({});
    else if(action==='submit-project-recruitment')await submitProjectRecruitment(target);
    else if(action==='new-activity')openActivityForm({});
    else if(action==='submit-activity')await submitActivity(target);
    else if(action==='new-team-post')openTeamForm({});
    else if(action==='submit-team-post')await submitTeamPost(target);
    else if(['edit-meeting','disable-meeting','project-detail','edit-project-recruitment','end-recruitment','withdraw-recruitment','activity-detail','edit-activity','withdraw-activity','edit-team-post','close-team-post'].includes(action))await runWorkspaceAction(target);
    else if(['new-group','edit-group','new-direction','edit-direction','new-professor','edit-professor','grant-role','bind-professor-document'].includes(action))openAdminForm(action,target);
    else if(['submit-group','submit-professor','submit-role','submit-direction','submit-document-bind'].includes(action))await submitAdminForm(target);
    else if(action==='search-roles')await searchRoles(target);
    else if(action==='disable-group'){if(target.disabled)return;target.disabled=true;try{await window.iwikiResearch.deactivateResearchGroup(target.dataset.id);toast('科研组已停用');await loadResearchModule(current.kind);}catch(error){toast(errorMessage(error));}finally{target.disabled=false;}}
    else if(action==='create-professor-document') {
      try { target.disabled=true; const result=await window.iwikiResearch.createProfessorDocument(target.dataset.id); toast(result.documentId?'文档已创建':'创建失败'); await loadResearchModule(current.kind); }
      catch(error) { toast(error instanceof Error?error.message:'文档创建失败'); } finally { target.disabled=false; }
    }
    else if(action==='revoke-role') {
      try { target.disabled=true; await window.iwikiResearch.revokeResearchRole(target.dataset.user,target.dataset.role); toast('角色已移除'); await loadResearchModule(current.kind); }
      catch(error) { toast(error instanceof Error?error.message:'角色移除失败'); } finally { target.disabled=false; }
    }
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
  document.addEventListener('input',event=>{if(event.target.id==='knowledge-search')renderSearch(event.target.value.trim());if(event.target.id==='research-directory-search')renderDirectoryResults(event.target.value.trim());if(event.target.dataset?.adminSearch==='roles'&&event.key==='Enter')void loadResearchModule(current.kind);});
  document.addEventListener('change',event=>{
    if(!event.target.dataset?.meetingFilter)return;
    const kind=event.target.dataset.meetingFilter;
    if(kind==='group')meetingFilters.groupId=event.target.value;
    if(kind==='professor')meetingFilters.professorId=event.target.value;
    if(kind==='weekday')meetingFilters.weekday=event.target.value;
    if(kind==='view')meetingFilters.view=event.target.value;
    void loadResearchModule('meetings');
  });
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
