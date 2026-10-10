(() => {
  const D=window.RESEARCH_DATA, P=window.OFFICIAL_PROFILES, C=window.OFFICIAL_CATALOGUE;
  const seq=(a,b)=>Array.from({length:b-a+1},(_,i)=>`block-${String(a+i).padStart(3,'0')}`);
  const groups={
    wu:[['intro','个人简介',1,2],['research','研究方向',3,4],['admission','招生与参与方式',5,6],['training','学生培养与组内情况',7,10],['links','学术主页与公开平台',11,13],['biography','工作经历',14,19],['projects','科研项目',20,36],['service','学术兼职',37,51],['works','官网全部代表性论著',52,62]],
    huang:[['intro','教师简介',1,2],['research','研究领域',3,7],['admission','招生、联系与个人主页',8,10],['works','官网全部近年 A 类代表作',11,32],['projects','科研项目',33,42],['training','学生培养情况',43,59],['teaching','讲授课程',60,62],['service','学术服务',63,75]],
    li:[['intro','个人简介与主页',1,3],['research','研究方向',4,5],['admission','招生与联系',9,10],['admission','招生与联系',12,13],['training','学生培养情况',6,8],['training','学生培养情况',11,11],['news','课题组快讯',14,14],['service','学术服务',15,21],['projects','科研项目',22,27],['works','官网全部论文列表',28,57]],
    su:[['intro','个人简介',1,2],['admission','研究与招生',3,4],['admission','招生与联系',6,8],['training','学生培养情况',5,5],['teaching','本科教学与教学获奖',9,11],['projects','主要科研项目',12,18],['service','学术服务',19,20],['works','官网全部主要学术成果',21,47],['other','个人爱好',48,50]]
  ,
    'zheng-zibin':[['intro','教师简介',2,2],['research','研究领域',4,4],['other','邮箱',6,6],['honors','获奖及荣誉',8,20],['projects','科研项目',22,25],['other','学生出国深造',27,27]],
    'yu-yang':[['intro','个人简介',1,219]],
    'wang-ruomei':[['intro','个人简介',1,1],['other','邮箱',3,3],['research','研究领域',5,5],['biography','教育背景',7,9],['biography','工作经历',11,14],['projects','科研项目',16,28],['teaching','教授课程',30,30]],
    'zhou-yuren':[['intro','个人简介',1,5]],
    'huang-han':[['intro','个人简介',1,2],['research','研究方向',4,4],['admission','招生与培养',6,8],['other','主要学说',10,14],['biography','教育背景',16,16],['biography','工作经历',18,19],['honors','个人荣誉',21,26],['honors','科技获奖',28,36],['projects','科研项目',38,45],['service','社会兼职',47,48],['patents','专利、标准与资质',50,51],['other','出版教材、专著',53,58],['works','部分学术论文成果',60,85]],
    'chen-wuhui':[['intro','教师简介',2,2],['research','研究领域',6,6],['biography','工作经历',8,10],['honors','获奖及荣誉',12,15],['projects','科研项目',17,36],['works','部分代表性论著',38,59],['service','主要学术兼职',61,62]],
    'huang-huawei':[['intro','个人简介',1,3],['research','研究方向',5,8],['admission','招生',10,14],['links','学术主页 / Homepages',16,17],['other','黄华威研究组',19,22],['other','研究组开源平台',24,27],['training','研究组成员 与 学生培养',29,39],['other','研究组自研区块链实验平台 BlockEmulator',41,41],['other','著作（Monograghs）',43,44],['other','HuangLab 动态',46,87],['biography','教育背景',89,90],['biography','工作经历',92,97],['biography','海外经历',99,103],['honors','获奖及荣誉',105,117],['projects','科研项目',119,133],['service','学术兼职',135,137],['teaching','讲授课程',139,144],['other','特邀报告 Invited Talks (selected)',146,188],['works','著作 (非论文集)',190,193],['works','代表论文 (All CCF-A)',195,211],['patents','专利 (已授权、可转让)',213,221]],
    'xu-yu':[['intro','个人简介',2,4],['admission','研究生招生',6,10],['works','代表性成果',12,14],['other','团队介绍',16,16]],
    'wu-huiyue':[['intro','【个人简介】',2,3],['works','【代表性学术论文】',19,49],['other','【专著/教材】',51,55],['projects','【科研项目】',57,61]],
    'lin-shujin':[['intro','个人简介',1,8]],
    'nan-yuhong':[['intro','个人简介',2,3],['other','邮箱',5,5],['research','研究内容',7,15],['admission','招生',17,18],['projects','科研项目',20,30],['training','指导学生获奖情况',32,44],['teaching','讲授课程',46,47],['service','学术兼职',49,67],['honors','荣誉奖项',69,76],['works','近五年代表性论文',78,107]],
    'chen-jianguo':[['intro','个人简介',1,7]],
    'he-xiaoyu':[['intro','个人简介',1,1],['other','研究兴趣',3,6],['works','代表性论文',8,33],['projects','主持的科研项目',35,42],['service','学术服务',44,44],['teaching','讲授课程',46,46],['admission','招生信息',48,48],['other','联系方式',50,50]],
    'kong-shufeng':[['intro','个人简介',2,5],['other','研究团队',7,11],['admission','招生简介',13,13],['other','电子邮箱',15,16],['biography','工作经历',18,21],['works','学术论文（*即通讯作者，论文的CCF分类按投稿截止时已发布的最新CCF论文推荐列表）',23,49],['projects','科研项目',51,56],['service','学术服务（学术兼职）',58,59]],
    'jiang-zigui':[['intro','个人简介',2,2],['research','研究方向',4,4],['admission','研究与招生',6,10],['projects','主要科研项目',12,19],['works','【区块链方向】',22,39],['works','【电力数据分析方向】',41,45]],
    'liu-mingwei':[['intro','个人简介',2,4],['research','研究方向',6,7],['admission','研究与招生',9,20],['honors','荣誉奖项',22,26],['projects','项目合作',28,36],['service','学术服务',38,40],['links','学术主页',42,44],['teaching','教学活动',46,46],['works','代表性论文（CCF A*15，中文CCF A*3，CCF B*2，国际会议杰出论文奖*2），#第一作者，*通讯作者',48,68]],
    'lou-jian':[['intro','个人简介',2,4],['other','课题组快讯',7,27],['service','学术服务',29,32],['admission','研究与招生',34,37],['works','代表性论文',39,39],['works','2026',41,52],['works','2025',54,69],['works','2024',71,88],['works','2023',90,101],['works','2022',103,109],['works','2021',111,121],['works','2020',123,128],['works','2019 and before',130,137]],
    'jiang-shan':[['intro','个人简介',1,6],['research','研究方向 Research Interests',8,10],['admission','研究与招生 Advertisements',12,13],['service','学术服务 Academic Services',15,23],['projects','主持项目 Projects',25,27],['teaching','教学活动 Teaching Activities',29,35],['honors','获奖 Awards & Recognitions',37,43],['other','学术活动 Academic Activities',45,59],['patents','专利 Patents',61,63],['works','部分论文 Selected Publications',65,78]],
    'wu-weibin':[['intro','个人简介',2,2],['admission','招生信息',4,5],['other','课题组快讯',7,10],['other','课题组本科生去向',12,16],['other','邮箱',18,18],['teaching','教学活动',20,23],['honors','获奖荣誉',25,29],['service','学术服务',31,34],['projects','主要科研项目',36,39],['works','代表性学术成果',41,63]],
    'zhang-yuncan':[['intro','个人简介',2,2],['other','邮箱',4,5],['works','期刊论文',8,10],['works','会议论文',12,12],['other','审稿人',15,15],['other','期刊客座编委（Guest Editor）',17,17]],
    'liu-jingping':[['intro','个人简介',1,7],['other','联系方式：liujp68@mail.sysu.edu.cn',9,58]],
    'liao-guocheng':[['intro','个人简介',2,2],['other','邮箱',4,4],['research','研究方向',6,10],['other','专刊征稿',12,13],['works','学术成果',15,39],['projects','科研项目',41,42],['honors','获奖荣誉',44,45],['service','学术服务',47,47]],
    'chen-wenqing':[['intro','个人简介',1,2],['other','邮箱',4,4],['biography','教育与工作经历',6,10],['admission','课题组招生',12,12],['other','快讯',14,14],['teaching','教学活动',16,18],['service','学术服务',20,20],['other','学生深造与工作去向',22,22],['projects','主持科研项目',24,25],['projects','参与项目',27,28],['works','部分论文',30,57],['patents','专利',59,65]],
    'wang-yanlin':[['intro','个人简介',2,12],['other','与优秀的人一起，做有影响力的人工智能研究。',15,15],['service','学术服务',17,17],['teaching','教学活动',19,21],['works','代表性论文（部分）：【中文主页不常更新，最新版本请见英文主页 yanlin.info】',23,59],['other','研究生',62,70],['projects','项目',72,76]],
    'zhang-yongshan':[['intro','个人简介',2,2],['research','研究方向',4,5],['admission','招生信息',7,8],['training','学生培养',10,11],['projects','主要科研项目',13,18],['projects','教学项目',20,20],['works','会议论文',23,30],['works','期刊论文',32,43]],
    'chen-xiangping':[['intro','个人简介',1,30]],
    'chen-zhuangbin':[['intro','个人简介',2,3],['research','研究方向',5,5],['admission','研究与招生',7,8],['other','在读学生',10,16],['other','毕业学生',18,19],['projects','主要科研项目',21,28],['projects','开源项目',30,31],['teaching','教学',33,36],['service','学术服务',38,45],['works','主要学术成果（详见个人主页）',47,62]],
    'li-taotao':[['intro','个人简介',2,2],['other','邮箱',4,4],['research','研究方向',6,8],['admission','研究与招生',10,10],['teaching','教学活动',12,15],['training','指导学生获奖和论文发表情况',17,24],['honors','荣誉奖项',26,27],['projects','主持科研项目',29,32],['works','近五年代表性论文',34,46],['patents','专利',48,51],['service','学术服务',53,57]],
    'wang-leqiu':[['intro','个人简介',1,5]],
    'zheng-peilin':[['intro','个人简介',2,2],['research','研究领域',4,5]],
    'lin-dan':[['intro','个人简介',2,2],['research','研究领域',4,6]],
    'wang-ranran':[['intro','个人简介',2,2],['other','研究兴趣',4,5],['other','联系方式',7,7],['works','代表性论著',9,18],['works','其他论文',20,28]],
    'yuan-jianwen':[['intro','个人简介',1,1],['research','研究领域',3,3],['other','联系方式',5,5]],
    'kong-queping':[['intro','个人简介',1,4]],
    'liang-junyuan':[['intro','个人简介',1,6]],
    'yang-haonan':[['intro','个人简介',1,5]]
};
  const plans={
    wu:[['blockchain','区块链安全与智能反欺诈'],['agent-chain','智能体驱动的代码安全分析'],['graph-finance','大模型赋能的图挖掘与金融科技']],
    huang:[['code','基于 LLM 的代码自动生成'],['code-hallucination','代码大模型幻觉检测与消除'],['defect-repair','代码缺陷定位与修复']],
    li:[['timeseries','时序分析与时序基座大模型'],['timeseries-multimodal','时序多模态大模型'],['data-quality','工业数据治理、数据质量控制与评估'],['anomaly','异常检测、故障诊断与预测性维护'],['stat-learning','统计学习方法'],['math-model','数学建模'],['data-mining','数据挖掘'],['sequence','序列预测 / 数据生成'],['data-privacy','数据生成与隐私保护']],
    su:[['systems','系统软件可靠性分析与软件性能优化'],['os','操作系统'],['distributed','分布式系统'],['cloud','云计算与云原生系统'],['logs','日志分析'],['aiops','云系统可靠性与智能运维（AIOps）'],['wasm','WebAssembly'],['code','软件工程、代码智能与 Vibe Coding']]
  ,
    'zheng-zibin':[['blockchain','可信大模型，软件可靠性，程序分析，区块链，智能合约，可信软件']],
    'wang-ruomei':[['code','计算机图形学理论和应用，三维计算机仿真, 视频数据分析与处理']],
    'huang-han':[['code','微计算方法（微小代价人工智能方法）、智能体工程、AI赋能肿瘤医学与生化反应计算机等']],
    'chen-wuhui':[['systems','大模型系统软件栈、算子自动生成及调优、端侧大模型系统软件、大模型系统训练与推理加速技术']],
    'huang-huawei':[['blockchain','区块链系统与协议 (Blockchain Architecture, Consensus Protocols, Cross-chain Protocols)'],['blockchain','区块链金融 (Incentive Protocols, DeFi, RWA, etc.)'],['code','可信基础设施 (例如 Infrastructure for AI Agents, etc)'],['systems','分布式系统与协议']],
    'nan-yuhong':[['code','系统软件安全攻防'],['code','智能体应用安全'],['code','大模型辅助安全攻防（漏洞检测、漏洞验证、漏洞利用）'],['blockchain','区块链平台安全（智能合约安全、客户端安全）'],['code','APT攻击检测'],['ai-safety','个人隐私保护'],['ai-safety','智能体、端侧模型隐私保护'],['code','敏感数据识别、数据脱敏']],
    'liu-mingwei':[['code','AI4SE（AI赋能软件工程）聚焦于将大模型（LLM）、知识图谱（KG）等人工智能技术应用于软件开发的各个环节，旨在提升开发效率、保障软件可靠性'],['code','具体研究方向包括：知识驱动的软件开发：构建软件开发知识图谱，增强大模型能力，实现开发过程的智能化和自动化'],['code','智能化开发支持：代码生成与补全、代码翻译、代码搜索、文档生成等'],['code','软件质量保障：测试生成、漏洞检测与修复、缺陷定位与修复等'],['code','SE4AI（软件工程赋能AI）致力于解决AI系统开发和维护中的关键问题，确保AI模型的可信性和可靠性'],['code','具体研究方向包括：大模型可信评测：研究大模型的可信性评估方法，特别是可信代码大模型的评测与优化'],['code','AI系统质量保障：探索AI模型的测试与验证、性能优化、数据质量问题检测与治理'],['code','AI系统工程化：将软件工程方法应用于AI系统的开发、部署和维护，提升AI系统的可维护性和可扩展性']],
    'jiang-shan':[['code','边缘大模型：边缘大模型推理加速、大模型联邦微调等'],['code','Edge LLM: edge LLM inference acceleration, federated LLM fine-tuning.'],['blockchain','Web3：分布式物理基础设施（DePIN）中的物理资源验证、物理资源共享验证、激励机制，可信数据空间等'],['blockchain','Web3: decentralized physical infrastructure networks (DePINs).'],['blockchain','区块链：分片、自主可控数据共享、链上数据检索、区块链即服务等'],['blockchain','Blockchain: sharding, data infrastructure, blockchain as a service.']],
    'liao-guocheng':[['systems','课题组研究基于边缘智能的大模型系统优化，致力于实现大模型在分布式边缘环境下的高效部署和微调，从边缘算力基础设施和大模型系统两个角度开展研究：'],['systems','边缘计算：云-边-端算网资源协同管理，任务/服务调度，模型路由，算力路由'],['systems','大模型系统：大模型分布式高效推理与微调，参数高效微调，联邦微调，大小模型协同，大模型轻量化，智能体自进化']],
    'zhang-yongshan':[['code','人工智能、计算机视觉、遥感图像解译、多模态数据融合']],
    'chen-zhuangbin':[['systems','主攻研究领域为软件可靠性、大模型系统、云计算、机器学习、智能运维等']],
    'li-taotao':[['blockchain','区块链跨链理论与技术应用（高性能跨链协议、跨链隐私保护机制、跨元宇宙协议）'],['code','可信智能体（面向 OpenHarmory 场景的代码智能体设计）'],['code','数据交易/共享（公平交易、可信共享）']],
    'zheng-peilin':[['blockchain','区块链、智能合约']],
    'lin-dan':[['blockchain','区块链、金融监管、反洗钱、交易挖掘、复杂网络']],
    'yuan-jianwen':[['blockchain','区块链、金融衍生品、控制论、博弈论']]
};
  const aliases={
    wu:[['blockchain','区块链安全与智能反欺诈'],['agent-chain','智能体驱动的代码安全分析'],['agent-chain','智能体驱动的链上安全分析'],['graph-finance','大模型赋能的图挖掘与金融科技']],
    huang:[['code','基于LLM的代码自动生成'],['code-hallucination','代码大模型幻觉检测与消除'],['defect-repair','代码缺陷定位与修复']],
    li:[['timeseries','时序基座大模型'],['timeseries','时序分析'],['timeseries-multimodal','时序多模态大模型'],['data-quality','工业数据治理'],['anomaly','预测性维护'],['anomaly','异常检测'],['anomaly','故障诊断'],['stat-learning','统计学习方法'],['math-model','数学建模'],['data-mining','数据挖掘'],['sequence','序列预测/数据生成'],['data-quality','数据质量控制与评估'],['data-privacy','数据生成与隐私保护']],
    su:[['systems','系统软件可靠性分析'],['systems','软件性能优化'],['os','操作系统'],['distributed','分布式系统'],['cloud','云计算'],['cloud','云原生系统'],['logs','日志分析'],['aiops','云系统可靠性与智能运维(AIOps)'],['wasm','WebAssembly'],['code','软件工程'],['code','代码智能']]
  ,
    'zheng-zibin':[['blockchain','可信大模型，软件可靠性，程序分析，区块链，智能合约，可信软件'],],
    'wang-ruomei':[['code','计算机图形学理论和应用，三维计算机仿真, 视频数据分析与处理']],
    'huang-han':[['code','微计算方法（微小代价人工智能方法）、智能体工程、AI赋能肿瘤医学与生化反应计算机等']],
    'chen-wuhui':[['systems','大模型系统软件栈、算子自动生成及调优、端侧大模型系统软件、大模型系统训练与推理加速技术']],
    'huang-huawei':[['blockchain','区块链系统与协议 (Blockchain Architecture, Consensus Protocols, Cross-chain Protocols)'],['blockchain','区块链金融 (Incentive Protocols, DeFi, RWA, etc.)'],['code','可信基础设施 (例如 Infrastructure for AI Agents, etc)'],['systems','分布式系统与协议']],
    'nan-yuhong':[['code','系统软件安全攻防'],['code','智能体应用安全'],['code','大模型辅助安全攻防（漏洞检测、漏洞验证、漏洞利用）'],['blockchain','区块链平台安全（智能合约安全、客户端安全）'],['code','APT攻击检测'],['ai-safety','个人隐私保护'],['ai-safety','智能体、端侧模型隐私保护'],['code','敏感数据识别、数据脱敏']],
    'liu-mingwei':[['code','AI4SE（AI赋能软件工程）聚焦于将大模型（LLM）、知识图谱（KG）等人工智能技术应用于软件开发的各个环节，旨在提升开发效率、保障软件可靠性'],['code','具体研究方向包括：知识驱动的软件开发：构建软件开发知识图谱，增强大模型能力，实现开发过程的智能化和自动化'],['code','智能化开发支持：代码生成与补全、代码翻译、代码搜索、文档生成等'],['code','软件质量保障：测试生成、漏洞检测与修复、缺陷定位与修复等'],['code','SE4AI（软件工程赋能AI）致力于解决AI系统开发和维护中的关键问题，确保AI模型的可信性和可靠性'],['code','具体研究方向包括：大模型可信评测：研究大模型的可信性评估方法，特别是可信代码大模型的评测与优化'],['code','AI系统质量保障：探索AI模型的测试与验证、性能优化、数据质量问题检测与治理'],['code','AI系统工程化：将软件工程方法应用于AI系统的开发、部署和维护，提升AI系统的可维护性和可扩展性']],
    'jiang-shan':[['code','边缘大模型：边缘大模型推理加速、大模型联邦微调等'],['code','Edge LLM: edge LLM inference acceleration, federated LLM fine-tuning.'],['blockchain','Web3：分布式物理基础设施（DePIN）中的物理资源验证、物理资源共享验证、激励机制，可信数据空间等'],['blockchain','Web3: decentralized physical infrastructure networks (DePINs).'],['blockchain','区块链：分片、自主可控数据共享、链上数据检索、区块链即服务等'],['blockchain','Blockchain: sharding, data infrastructure, blockchain as a service.']],
    'liao-guocheng':[['systems','课题组研究基于边缘智能的大模型系统优化，致力于实现大模型在分布式边缘环境下的高效部署和微调，从边缘算力基础设施和大模型系统两个角度开展研究：'],['systems','边缘计算：云-边-端算网资源协同管理，任务/服务调度，模型路由，算力路由'],['systems','大模型系统：大模型分布式高效推理与微调，参数高效微调，联邦微调，大小模型协同，大模型轻量化，智能体自进化'],],
    'zhang-yongshan':[['code','人工智能、计算机视觉、遥感图像解译、多模态数据融合'],],
    'chen-zhuangbin':[['systems','主攻研究领域为软件可靠性、大模型系统、云计算、机器学习、智能运维等']],
    'li-taotao':[['blockchain','区块链跨链理论与技术应用（高性能跨链协议、跨链隐私保护机制、跨元宇宙协议）'],['code','可信智能体（面向 OpenHarmory 场景的代码智能体设计）'],['code','数据交易/共享（公平交易、可信共享）']],
    'zheng-peilin':[['blockchain','区块链、智能合约'],],
    'lin-dan':[['blockchain','区块链、金融监管、反洗钱、交易挖掘、复杂网络'],],
    'yuan-jianwen':[['blockchain','区块链、金融衍生品、控制论、博弈论']]
};
  const nonPaperBlocks={"zheng-zibin":["block-013","block-014","block-020"],"yu-yang":["block-082","block-083","block-085","block-086","block-087","block-088","block-089","block-090","block-092","block-094","block-096","block-098","block-099","block-102","block-103","block-105","block-106","block-107","block-108","block-111","block-112"],"wang-ruomei":["block-027"],"lou-jian":["block-029","block-031","block-032"],"li-taotao":["block-017","block-018","block-019","block-020","block-022","block-023"],"yuan-jianwen":["block-001"]};
  const existingExtras={huang:['esgen']};
  Object.entries(P).forEach(([id,p])=>{
    const t=D.teachers[id];if(!t)return;t.official=p;
    t.sourceGroups=(groups[id]||[]).map(([key,title,a,b])=>({key,title,blockIds:seq(a,b)}));
    if(!t.sourceGroups.some(g=>g.key==='works'))t.sourceGroups.push({key:'works',title:'学术论文与著作',blockIds:[]});
    const removedBlocks=new Set(nonPaperBlocks[id]||[]);
    t.sourceGroups.forEach(g=>{if(g.key==='works')g.blockIds=g.blockIds.filter(b=>!removedBlocks.has(b));});
    const extraBlocks=[...removedBlocks].filter(b=>!t.sourceGroups.some(g=>g.blockIds.includes(b)));
    if(extraBlocks.length)t.sourceGroups.push({key:'public-resume',title:'其他公开履历',blockIds:extraBlocks});
    const planList=plans[id]||[];
    if(planList.length){
      t.directionLabels=planList.map(([direction,label])=>({direction,label}));t.directionAliases=aliases[id]||[];
      t.focus=planList.map(([,label])=>label).join('；');
      t.directions=[...new Set(planList.map(r=>r[0]).filter(Boolean))];
    } else {
      t.directionLabels=[];
      t.directionAliases=[];
      t.directions=[];
    }
    t.papers=(C[id]||[]).map(r=>r[1]);t.supplementalPapers=existingExtras[id]||[];
    t.research=planList.map(([direction,name])=>({direction,name,text:''})).filter(r=>r.direction);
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
  D.migration={scope:'学院官网教师个人资料页：全部正文、论著清单、链接、图片及基本资料；保留外链。',captured:'2026-10-09',groupCounts:Object.fromEntries(Object.entries(P).map(([k,p])=>[k,p.blocks.length]))};
  D.sources['hai-guidelines']={label:'Microsoft Research · Guidelines for Human-AI Interaction',url:'https://www.microsoft.com/en-us/research/publication/guidelines-for-human-ai-interaction/'};
  D.papers['hai-guidelines']={name:'人机协作设计指南',title:'人机协作设计指南：怎样让 AI 的能力、错误和控制方式更容易理解',original:'Guidelines for Human-AI Interaction',year:2019,venue:'CHI',category:'classic',teachers:[],directions:['hci'],topic:'hci',facet:'人机协作设计',source:'hai-guidelines',basis:'Microsoft Research 作者页面与原始论文摘要；教学例子为编辑补充',reason:'提供人机协作的经典设计视角。'};
})();
