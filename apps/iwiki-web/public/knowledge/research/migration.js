(() => {
  const D=window.RESEARCH_DATA, P=window.OFFICIAL_PROFILES, C=window.OFFICIAL_CATALOGUE;
  const seq=(a,b)=>Array.from({length:b-a+1},(_,i)=>`block-${String(a+i).padStart(3,'0')}`);
  const groups={
    wu:[['intro','个人简介',1,2],['research','研究方向',3,4],['admission','招生与参与方式',5,6],['training','学生培养与组内情况',7,10],['links','学术主页与公开平台',11,13],['biography','工作经历',14,19],['projects','科研项目',20,36],['service','学术兼职',37,51],['works','官网全部代表性论著',52,62]],
    huang:[['intro','教师简介',1,2],['research','研究领域',3,7],['admission','招生、联系与个人主页',8,10],['works','官网全部近年 A 类代表作',11,32],['projects','科研项目',33,42],['training','学生培养情况',43,59],['teaching','讲授课程',60,62],['service','学术服务',63,75]],
    li:[['intro','个人简介与主页',1,3],['research','研究方向',4,5],['admission','招生与联系',9,10],['admission','招生与联系',12,13],['training','学生培养情况',6,8],['training','学生培养情况',11,11],['news','课题组快讯',14,14],['service','学术服务',15,21],['projects','科研项目',22,27],['works','官网全部论文列表',28,57]],
    su:[['intro','个人简介',1,2],['admission','研究与招生',3,4],['admission','招生与联系',6,8],['training','学生培养情况',5,5],['teaching','本科教学与教学获奖',9,11],['projects','主要科研项目',12,18],['service','学术服务',19,20],['works','官网全部主要学术成果',21,47],['other','个人爱好',48,50]]
  };
  const plans={
    wu:[['blockchain','区块链安全与智能反欺诈'],['agent-chain','智能体驱动的代码安全分析'],['graph-finance','大模型赋能的图挖掘与金融科技']],
    huang:[['code','基于 LLM 的代码自动生成'],['code-hallucination','代码大模型幻觉检测与消除'],['defect-repair','代码缺陷定位与修复']],
    li:[['timeseries','时序分析与时序基座大模型'],['timeseries-multimodal','时序多模态大模型'],['data-quality','工业数据治理、数据质量控制与评估'],['anomaly','异常检测、故障诊断与预测性维护'],['stat-learning','统计学习方法'],['math-model','数学建模'],['data-mining','数据挖掘'],['sequence','序列预测 / 数据生成'],['data-privacy','数据生成与隐私保护']],
    su:[['systems','系统软件可靠性分析与软件性能优化'],['os','操作系统'],['distributed','分布式系统'],['cloud','云计算与云原生系统'],['logs','日志分析'],['aiops','云系统可靠性与智能运维（AIOps）'],['wasm','WebAssembly'],['code','软件工程、代码智能与 Vibe Coding']]
  };
  const aliases={
    wu:[['blockchain','区块链安全与智能反欺诈'],['agent-chain','智能体驱动的代码安全分析'],['agent-chain','智能体驱动的链上安全分析'],['graph-finance','大模型赋能的图挖掘与金融科技']],
    huang:[['code','基于LLM的代码自动生成'],['code-hallucination','代码大模型幻觉检测与消除'],['defect-repair','代码缺陷定位与修复']],
    li:[['timeseries','时序基座大模型'],['timeseries','时序分析'],['timeseries-multimodal','时序多模态大模型'],['data-quality','工业数据治理'],['anomaly','预测性维护'],['anomaly','异常检测'],['anomaly','故障诊断'],['stat-learning','统计学习方法'],['math-model','数学建模'],['data-mining','数据挖掘'],['sequence','序列预测/数据生成'],['data-quality','数据质量控制与评估'],['data-privacy','数据生成与隐私保护']],
    su:[['systems','系统软件可靠性分析'],['systems','软件性能优化'],['os','操作系统'],['distributed','分布式系统'],['cloud','云计算'],['cloud','云原生系统'],['logs','日志分析'],['aiops','云系统可靠性与智能运维(AIOps)'],['wasm','WebAssembly'],['code','软件工程'],['code','代码智能']]
  };
  const existingExtras={huang:['esgen']};
  Object.entries(P).forEach(([id,p])=>{
    const t=D.teachers[id];t.official=p;
    t.sourceGroups=groups[id].map(([key,title,a,b])=>({key,title,blockIds:seq(a,b)}));
    t.directionLabels=plans[id].map(([direction,label])=>({direction,label}));t.directionAliases=aliases[id];
    t.directions=[...new Set(plans[id].map(r=>r[0]))];
    t.papers=C[id].map(r=>r[1]);t.supplementalPapers=existingExtras[id]||[];
    t.research=plans[id].map(([direction,name])=>({direction,name,text:''}));
    if(id==='li')t.websiteLinks=[{label:'官网标注的「个人主页」',url:'https://scholar.google.com.sg/citations?user=YYig2NUAAAAJ&hl=en'},{label:'官网标注的「Google Scholar 主页」',url:'https://sites.google.com/view/dr-dan-li/home'}];
    else t.websiteLinks=[];
  });
  const topicNames={blockchain:'区块链安全与智能反欺诈','agent-chain':'智能体与链上代码分析','graph-finance':'图挖掘与金融科技',code:'代码智能','defect-repair':'缺陷定位与修复','code-hallucination':'代码幻觉与可靠性',timeseries:'时序分析',systems:'系统软件与性能',cloud:'云系统与微服务',logs:'日志分析','ai-safety':'AI 安全与数据合规',hci:'人机交互'};
  function facet(title,topic){
    const s=title.toLowerCase();
    if(/fault localization|defect|vulnerability|repair|reentrancy/.test(s))return '缺陷定位与安全修复';
    if(/comment|commit|summarization|bytecode/.test(s))return '代码理解与文档维护';
    if(/code generation|code completion|code reasoning/.test(s))return '代码生成与推理';
    if(/phishing|fraud|laundering/.test(s))return '反欺诈与资金网络';
    if(/risk rating|restoration|transaction semantic|transaction tracing/.test(s))return '图算法与交易表示';
    if(/missing|incomplete|data valuation|quality/.test(s))return '数据质量与缺失恢复';
    if(/classification|ecg|vessel/.test(s))return '时序分类与多模态';
    if(/forecasting|remaining useful life|soh/.test(s))return '预测与健康状态评估';
    if(/anomaly|fault|troubleshooting/.test(s))return '异常检测与故障诊断';
    if(/log/.test(s))return '日志解析与系统观测';
    if(/microservice|serverless|cloud|trace/.test(s))return '云系统与微服务';
    if(/webassembly|memory|cache|key-value/.test(s))return '运行时与系统性能';
    if(/safety|attack|license|sensitive/.test(s))return '安全、隐私与合规';
    return topicNames[topic]||'研究问题与方法';
  }
  Object.entries(C).forEach(([teacher,rows])=>rows.forEach(([blockNumber,id,original,title,topic])=>{
    const sourceBlock=P[teacher].blocks.find(b=>b.id===`block-${String(blockNumber).padStart(3,'0')}`);
    let p=D.papers[id];
    if(!p){
      const years=sourceBlock.text.match(/\b(?:19|20)\d{2}\b/g)||[];
      p=D.papers[id]={name:(original.split(':')[0].length<28?original.split(':')[0]:title),title,original,year:years.at(-1)||'官网未标年',venue:'官网列示论著',category:'local',teachers:[],directions:[],source:teacher,basis:'教师官网完整著录；方法与结果尚待原文核验',summary:'',problem:'',method:'',limit:'',reason:'帮助理解老师实际研究的问题。'};
    }
    p.teachers=[...new Set([...p.teachers,teacher])];p.directions=[...new Set([...p.directions,topic])];p.topic=topic;p.facet=facet(original,topic);
    p.citations||=[];p.citations.push({teacher,block:sourceBlock});p.workType=id==='blockchain-book'?'学术著作':'论文';
    p.catalogueTitle=original;
  }));
  D.migration={scope:'首版四位导师在学院官网的个人资料页：全部正文、论著清单、链接、图片及基本资料；外链保留，不代表递归采集外站内容。',captured:'2026-10-05',groupCounts:Object.fromEntries(Object.entries(P).map(([k,p])=>[k,p.blocks.length]))};
  D.sources['hai-guidelines']={label:'Microsoft Research · Guidelines for Human-AI Interaction',url:'https://www.microsoft.com/en-us/research/publication/guidelines-for-human-ai-interaction/'};
  D.papers['hai-guidelines']={name:'人机协作设计指南',title:'人机协作设计指南：怎样让 AI 的能力、错误和控制方式更容易理解',original:'Guidelines for Human-AI Interaction',year:2019,venue:'CHI',category:'classic',teachers:[],directions:['hci'],topic:'hci',facet:'人机协作设计',source:'hai-guidelines',basis:'Microsoft Research 作者页面与原始论文摘要；教学例子为编辑补充',reason:'提供人机协作的经典设计视角。'};
})();
