window.RESEARCH_DATA = {
  updated: '2026.10.05',
  sources: {
    wu: { label:'吴嘉婧 · 学院教师主页', url:'https://sse.sysu.edu.cn/teacher/162' },
    huang: { label:'黄袁 · 学院教师主页', url:'https://sse.sysu.edu.cn/teacher/127' },
    li: { label:'李丹 · 学院教师主页', url:'https://sse.sysu.edu.cn/teacher/209' },
    su: { label:'苏玉鑫 · 学院教师主页', url:'https://sse.sysu.edu.cn/teacher/221' },
    esgen: { label:'ESGen · ICPC 2024 论文摘要', url:'https://conf.researchr.org/details/icpc-2024/icpc-2024-research/21/ESGen-Commit-Message-Generation-Based-on-Edit-Sequence-of-Code-Change' },
    dappfl: { label:'DAppFL · ISSTA 2024 论文摘要', url:'https://2024.issta.org/details/issta-2024-papers/12/DAppFL-Just-in-Time-Fault-Localization-for-Decentralized-Applications-in-Web3' },
    denseflow: { label:'DenseFlow · 作者投稿论文', url:'https://openreview.net/pdf?id=d5cXjWT77X' },
    denseflowYear: { label:'DenseFlow · WWW 2024 官方列表', url:'https://archives.iw3c2.org/www2024/accepted/research-tracks/' },
    bitcoin: { label:'Bitcoin · 原始白皮书', url:'https://bitcoin.org/bitcoin.pdf' },
    faultseeker: { label:'FaultSeeker · ASE 2025 论文摘要', url:'https://conf.researchr.org/details/ase-2025/ase-2025-papers/119/FaultSeeker-LLM-Empowered-Framework-for-Blockchain-Transaction-Fault-Localization' },
    codebert: { label:'CodeBERT · 作者论文摘要', url:'https://arxiv.org/abs/2002.08155' },
    qwen: { label:'Qwen3-Coder · 团队技术介绍', url:'https://qwenlm.github.io/blog/qwen3-coder/' },
    brits: { label:'BRITS · 作者论文摘要', url:'https://arxiv.org/abs/1805.10572' },
    timesfm: { label:'TimesFM · 作者论文摘要', url:'https://arxiv.org/abs/2310.10688' },
    c4trm: { label:'C4T-RM · 出版社论文摘要', url:'https://www.sciencedirect.com/science/article/abs/pii/S0957417425034773' },
    ewapa: { label:'eWAPA · 作者论文摘要', url:'https://arxiv.org/abs/2409.10252' }
  },
  directions: {
    blockchain: {
      name:'区块链安全', english:'BLOCKCHAIN SECURITY', color:'blue', icon:'network',
      subtitle:'理解链上的代码与资金流，让分布式系统更可信。',
      definition:'研究如何发现区块链系统中的漏洞、识别可疑交易，并追踪安全事件的原因。',
      intro:'区块链上的交易记录可以公开查询，但公开并不等于安全。研究者既要理解智能合约的代码行为，也要分析账户之间的资金流动，寻找异常、欺诈与潜在漏洞。这个方向把程序分析、图算法和数据分析用在真实的安全问题上。',
      example:{title:'一笔被盗资金，转了很多次以后还能找到吗？',text:'假设资金从一个账户被转走，接着分散到多个账户，再汇入其他地址。单独看每笔交易很普通，连起来看却可能出现可疑路径。研究者会把账户看成节点、转账看成边，分析资金如何流动。',steps:['账户与转账','交易网络','可疑路径'],caption:'帮助理解的简化示意，不代表真实交易或检测结果。'},
      questions:[
        {title:'合约已经被攻击，怎样找到出错的代码？',term:'智能合约分析与故障定位',text:'资金损失是结果，代码缺陷才是要追查的原因。可以结合合约执行轨迹、代码结构与资金流，缩小可疑函数的范围。',paper:'dappfl'},
        {title:'很多普通转账，怎样识别出可疑的资金网络？',term:'链上图挖掘与反欺诈',text:'一个地址往往说明不了问题。研究者会分析账户群之间的连接和资金路径，寻找可疑的交易结构。',paper:'denseflow'},
        {title:'大模型能帮安全分析员理解复杂攻击吗？',term:'智能体辅助安全分析',text:'让模型阅读交易与代码，并调用分析工具，尝试解释多合约攻击。需要检查推理依据，避免把模型判断当成已经证实的漏洞。',paper:'faultseeker',related:'code'}
      ],
      papers:['bitcoin','faultseeker','denseflow','dappfl'],
      prerequisites:[{name:'程序设计',why:'能读懂函数、调用与状态变化。',level:'先有基础'},{name:'数据结构与图算法',why:'把账户关系组织成图，理解路径与网络。',level:'先有基础',course:'algorithms'},{name:'智能合约基础',why:'理解交易如何执行、合约如何保存状态。',level:'边做边补'},{name:'机器学习',why:'需要读学习型检测论文时再补充。',level:'按需深入',related:'code'}],
      learning:[{name:'先认识智能合约',type:'官方文档',description:'从账户、状态和交易开始，建立链上程序的基本印象。',url:'https://ethereum.org/developers/docs/smart-contracts/'},{name:'补上图与路径的基础',type:'开放课程',description:'用 MIT 6.006 的数据结构、图搜索内容补充算法基础。',course:'algorithms'},{name:'读一个真实的分析工具',type:'开源代码',description:'看看 DAppFL 接收哪些交易信息、输出怎样的可疑函数排序。',url:'https://github.com/wuzhy1ng/DAppFL'}],
      sources:['wu','huang','bitcoin','dappfl','denseflow','denseflowYear','faultseeker']
    },
    code: {
      name:'代码智能与软件工程',english:'CODE INTELLIGENCE',color:'violet',icon:'file',
      subtitle:'让机器理解代码，也让生成的代码更可靠。',
      definition:'研究如何用程序分析与学习方法帮助理解、生成、检查和维护软件。',
      intro:'写代码只是软件开发的一部分。开发者还需要解释改动、发现缺陷、维护文档和验证生成结果。代码智能尝试把代码结构、开发记录与自然语言结合起来，为这些工作提供支持。',
      example:{title:'你改了十几个文件，提交说明应该写什么？',text:'逐行描述改动不等于说明改动意图。研究者可以比较改动前后的代码结构，提取编辑动作，再生成一段帮助其他开发者理解修改的说明。',steps:['代码变更','结构与编辑动作','可读的提交说明'],caption:'流程示例对应 ESGen 的研究问题；不是在线代码生成服务。'},
      questions:[
        {title:'模型写出的代码，为什么看起来对却不能用？',term:'代码生成与幻觉检测',text:'模型可能引用不存在的 API，或生成不能满足需求的逻辑。研究重点包括如何检测错误、利用约束和测试改进结果。'},
        {title:'怎样把一段代码或一次修改讲清楚？',term:'代码理解与文档生成',text:'把代码与自然语言联系起来，生成注释、摘要或提交说明；还要检查说明是否准确表达了代码行为。',paper:'esgen'},
        {title:'如何把代码分析用到链上的安全问题？',term:'程序分析与软件可靠性',text:'分析调用关系、执行状态和缺陷位置。在智能合约场景中，还要考虑交易与资金流的特殊性。',related:'blockchain',paper:'dappfl'}
      ],
      papers:['codebert','qwen','esgen','ewapa'],
      prerequisites:[{name:'程序设计与 Git',why:'理解代码、提交和版本变化。',level:'先有基础'},{name:'程序分析',why:'理解语法树和代码结构等分析方法。',level:'边做边补',course:'program-analysis'},{name:'概率统计与线性代数',why:'阅读学习模型和实验评价时使用。',level:'边做边补'},{name:'深度学习与 NLP',why:'深入理解代码预训练和语言模型。',level:'按需深入'}],
      learning:[{name:'从代码结构开始',type:'学院课程',description:'了解语法树、分析方法与代码行为；课程由黄袁老师讲授。',course:'program-analysis'},{name:'认识代码与语言的共同表示',type:'入门论文',description:'先读 CodeBERT 的问题和任务，再决定是否深入模型细节。',paper:'codebert'},{name:'试着理解一个提交说明任务',type:'论文案例',description:'对照修改前后的代码，想一想一条好的提交说明需要包含什么。',paper:'esgen'}],
      sources:['huang','su','codebert','qwen','esgen','ewapa']
    },
    timeseries: {
      name:'时序分析与工业智能',english:'TIME SERIES & INDUSTRIAL AI',color:'green',icon:'network',
      subtitle:'读懂随时间变化的数据，发现异常、预测未来。',
      definition:'研究如何从按时间记录的数据中识别规律，进行预测、异常检测与缺失数据恢复。',
      intro:'设备温度、能耗和传感器读数都会随时间变化。研究者不仅要预测下一时刻的数值，还要处理缺失记录、识别异常，并解释异常可能意味着什么。工业数据治理、故障诊断和预测性维护都与这些问题有关。',
      example:{title:'设备连续两小时没有上传温度，缺失的数据怎么补？',text:'只连接缺口两端可能忽略设备状态变化。可以结合其他传感器、较长时间范围的变化规律和缺口附近的观测，研究怎样恢复更合理的记录。',steps:['多传感器记录','时序与关联规律','缺失恢复与检查'],caption:'学习用问题示例，不构成对真实设备的维护判断。'},
      questions:[
        {title:'不是少了几个点，而是整段记录丢了，怎么办？',term:'时序缺失恢复与数据治理',text:'连续缺失和不同采样频率带来的缺口，比随机丢失单个数值更难。需要同时考虑长时间规律与局部变化。',paper:'c4trm'},
        {title:'能不能用一个模型预测很多不同的序列？',term:'时序基础模型',text:'通过大量序列预训练，探索模型对不同数据、历史长度和预测长度的适应能力。',paper:'timesfm'},
        {title:'一个异常读数，是设备故障还是正常波动？',term:'异常检测与故障诊断',text:'把时间变化、传感器关联和领域知识结合起来判断。检测到异常与确定故障原因，是两个不同的研究任务。'}
      ],
      papers:['brits','timesfm','c4trm'],
      prerequisites:[{name:'Python 与数据处理',why:'读取数据、画出序列并检查缺失值。',level:'先有基础'},{name:'概率统计',why:'理解波动、误差与实验评价。',level:'先有基础'},{name:'机器学习',why:'建立简单预测和分类基线。',level:'边做边补'},{name:'深度学习',why:'需要读基础模型方法时深入。',level:'按需深入'}],
      learning:[{name:'先看懂一条时间序列',type:'开放教材',description:'从数据、趋势与季节性开始理解预测任务。',url:'https://otexts.com/fpp3/data-methods.html'},{name:'认识缺失值恢复',type:'基础论文',description:'用 BRITS 理解“利用前后信息补全缺失值”的思路。',paper:'brits'},{name:'看看学院的实际工作',type:'论文案例',description:'从 C4T-RM 的整段缺失问题，理解方法研究与工业数据的联系。',paper:'c4trm'}],
      sources:['li','brits','timesfm','c4trm']
    }
  },
  teachers: {
    wu:{name:'吴嘉婧',title:'教授',photo:'assets/wu.jpg',email:'wujiajing@mail.sysu.edu.cn',directions:['blockchain'],focus:'区块链安全、图挖掘与智能反欺诈',summary:'聚焦大模型、图学习与智能体在区块链和金融科技中的交叉应用。',bio:'中山大学教授、博士生导师。曾在香港理工大学从事博士后研究，之后在中山大学任教；2025 年起任软件工程学院教授。担任广东省区块链工程技术研究中心副主任，并承担相关学术服务。',research:[{name:'区块链安全与智能反欺诈',text:'分析链上账户关系和资金流，研究洗钱、钓鱼及可疑交易。',direction:'blockchain'},{name:'智能体驱动的代码安全分析',text:'结合代码、交易与分析工具，辅助理解链上安全事件。',direction:'blockchain'}],papers:['denseflow','dappfl'],projects:[{name:'国家自然科学基金面上项目',period:'2024—2027',role:'主持'},{name:'国家重点研发计划课题',period:'2023—2026',role:'主持'}],recruitment:'官网公开了研究生招生方向与组内联络方式，并提及本科实习生。具体本科课题、名额和要求需进一步联系确认。',courses:[],source:'wu'},
    huang:{name:'黄袁',title:'副教授',photo:'assets/huang.jpg',email:'huangyuan5@mail.sysu.edu.cn',directions:['code','blockchain'],focus:'代码生成、代码大模型幻觉与缺陷定位',summary:'研究代码大模型如何生成更可靠的代码，以及怎样理解、检测和修复软件缺陷。',bio:'博士生导师，2017 年于中山大学获得博士学位。承担国家及省级科研项目，研究代码智能与软件工程；获 2024 年优秀硕士学位论文指导教师奖项。',research:[{name:'代码生成与幻觉检测',text:'关注生成代码的准确性、安全性，以及不存在的 API 等幻觉问题。',direction:'code'},{name:'代码缺陷定位与修复',text:'研究代码静态分析、缺陷定位和修复，也涉及智能合约漏洞。',direction:'blockchain'}],papers:['esgen'],projects:[{name:'代码大模型幻觉检测与消除关键技术研究',period:'2026—2028',role:'广东省自然科学基金面上项目 · 负责人'},{name:'代码审查场景下的程序理解与分析关键技术研究',period:'2023—2025',role:'广东省自然科学基金面上项目 · 负责人'}],recruitment:'官网欢迎对智能化软件工程、大模型感兴趣的本科生和研究生联系课题组。页面提及的具体本科招募名额未标明适用年份，当前安排请邮件确认。',courses:['program-analysis'],source:'huang'},
    li:{name:'李丹',title:'副教授',photo:'assets/li.jpg',email:'lidan263@mail.sysu.edu.cn',directions:['timeseries'],focus:'时序基础模型、异常检测与设备健康管理',summary:'从传感器与工业数据出发，研究时序分析、缺失恢复、预测性维护和故障诊断。',bio:'硕士生导师，2021 年加入中山大学软件工程学院。曾在新加坡国立大学从事博士后研究，获南洋理工大学博士学位、电子科技大学学士学位。获 AIoTSys 2023、PHM-AP 2025 最佳论文奖。',research:[{name:'时序分析与缺失数据恢复',text:'处理连续缺失、采样频率不同等现实数据问题。',direction:'timeseries'},{name:'时序模型与工业故障诊断',text:'研究时序大模型与工业数据治理，并用于异常检测和预测性维护。',direction:'timeseries'}],papers:['c4trm'],projects:[{name:'小米揭榜挂帅校企合作项目',period:'2026—2027',role:'主持'},{name:'CCF–深信服“远望”科研基金',period:'2025—2026',role:'主持'}],recruitment:'官网说明长期为本科生提供从入门到进阶的科研培训，欢迎感兴趣的本科生联系。具体课题及参与安排请邮件确认。',courses:[],source:'li'},
    su:{name:'苏玉鑫',title:'副教授',photo:'assets/su.jpg',email:'suyx35@mail.sysu.edu.cn',directions:['code'],focus:'系统软件可靠性、性能优化与代码智能',summary:'研究系统软件的可靠性与性能，并探索 AI 编程在大型系统软件中的应用。',bio:'博士生导师，2021 年加入软件工程学院。承担国家重点研发计划青年科学家项目；研究操作系统、云计算、云原生系统和智能运维等。',research:[{name:'系统软件可靠性与性能优化',text:'关注操作系统、分布式系统、WebAssembly 和系统性能分析。',direction:'code'},{name:'AI 编程与系统软件',text:'探索代码智能与 Vibe Coding 在大型系统软件中的应用。',direction:'code'}],papers:['ewapa'],projects:[{name:'国家重点研发计划青年科学家项目',period:'2023—2026',role:'主持'},{name:'WebAssembly 优化校企合作项目',period:'2026',role:'主持'}],recruitment:'官网欢迎学有余力、有志继续深造的中山大学二、三年级本科生联系，提前接触科研工作。具体题目和参与安排需进一步确认。',courses:['data-structures','operating-systems'],source:'su'}
  },
  papers: {
    bitcoin:{name:'Bitcoin 白皮书',title:'没有中心机构，如何让转账记录可信？',original:'Bitcoin: A Peer-to-Peer Electronic Cash System',year:'2008',venue:'原始白皮书',category:'classic',directions:['blockchain'],teachers:[],summary:'提出一种点对点电子现金系统，用密码学、工作量证明和网络共识组织交易记录，处理重复花费问题。适合先理解区块链想解决的基础问题。',problem:'在不依赖中央机构的情况下，让网络参与者对交易顺序形成一致记录。',method:'将交易组织成由哈希连接的区块，并使用工作量证明支持对链的选择。',limit:'它解释的是比特币的基础设计，并不覆盖现代智能合约的全部安全问题。',reason:'认识区块链安全问题之前，先理解系统的信任假设。',source:'bitcoin',basis:'原始白皮书',pdf:'assets/bitcoin.pdf'},
    denseflow:{name:'DenseFlow',title:'从转账网络中寻找可疑的洗钱路径',original:'DenseFlow: Spotting Cryptocurrency Money Laundering in Ethereum Transaction Graphs',year:'2024',venue:'WWW',category:'local',directions:['blockchain'],teachers:['wu'],summary:'把以太坊转账组织成图，通过稠密子图与资金流分析识别、追踪可疑洗钱活动。它关注的不是孤立账户，而是相互连接的资金网络。',problem:'多账户、多层转账让可疑资金路径难以识别。',method:'寻找可疑的稠密账户群，并结合最大流思路追踪资金。',limit:'摘要报告的是指定以太坊数据集上的实验，不能据此认为任意交易都能可靠判定。',reason:'把数据结构中的图和网络流，连接到真实安全问题。',source:'denseflow',basis:'作者投稿摘要',code:'https://github.com/DenseFlow/DenseFlow_Tool',note:'出版年份按 WWW 2024 官方列表核对；教师官网记录为 2023。'},
    dappfl:{name:'DAppFL',title:'链上应用出错以后，定位可疑函数',original:'DAppFL: Just-in-Time Fault Localization for Decentralized Applications in Web3',year:'2024',venue:'ISSTA',category:'local',directions:['blockchain','code'],teachers:['wu'],summary:'结合执行代码与加密货币资金流，学习识别可能导致故障的函数。它为去中心化应用的故障定位提供了工具与数据集。',problem:'传统软件故障定位方法难以直接处理链上应用和资金损失特征。',method:'收集执行代码，追踪资金流，并用学习方法为可疑函数排序。',limit:'输出的是可疑位置排序，仍需要分析人员检查与验证。',reason:'理解程序分析与链上交易分析怎样结合。',source:'dappfl',basis:'会议官方摘要',code:'https://github.com/wuzhy1ng/DAppFL'},
    faultseeker:{name:'FaultSeeker',title:'让智能体协作分析复杂链上攻击',original:'FaultSeeker: LLM-Empowered Framework for Blockchain Transaction Fault Localization',year:'2025',venue:'ASE',category:'recent',directions:['blockchain','code'],teachers:[],summary:'先对攻击交易做取证、缩小范围，再让专门的智能体协作分析代码和交易。研究探索如何用大模型处理跨合约的故障定位问题。',problem:'多合约交互与复杂攻击逻辑让人工故障定位成本较高。',method:'组合交易级取证、专门分析智能体与持续的上下文管理。',limit:'作者在 115 个真实恶意交易上评价；模型推理与适用范围仍需要检验。',reason:'看看代码智能与安全分析的新交叉点。',source:'faultseeker',basis:'会议官方摘要'},
    codebert:{name:'CodeBERT',title:'让模型同时理解代码与自然语言',original:'CodeBERT: A Pre-Trained Model for Programming and Natural Languages',year:'2020',venue:'作者论文',category:'classic',directions:['code'],teachers:[],summary:'在代码与自然语言上预训练共同表示，用于自然语言代码搜索和代码文档生成。这是理解代码预训练方法的一个基础入口。',problem:'怎样把“用户的描述”和“程序代码”联系起来？',method:'结合代码–文本配对与单模态数据，通过预训练学习可迁移表示。',limit:'它展示的是特定代码搜索、文档生成任务，不等同于今天的通用编程智能体。',reason:'先理解代码模型怎样把代码与语言联系起来。',source:'codebert',basis:'作者论文摘要'},
    qwen:{name:'Qwen3-Coder',title:'从生成代码走向使用工具完成开发任务',original:'Qwen3-Coder: Agentic Coding in the World',year:'2025',venue:'团队技术介绍',category:'recent',directions:['code'],teachers:[],summary:'Qwen 团队介绍了面向编程与工具使用的代码模型，强调长上下文、代码训练和多轮环境交互。可以用它认识编程智能体的研究与工程方向。',problem:'真实开发需要规划、使用工具、读取反馈，而不只是输出代码片段。',method:'结合代码预训练、执行反馈与长程强化学习，提高多轮开发任务能力。',limit:'这里链接的是团队技术介绍，不是独立同行评审论文；性能说明属于团队报告。',reason:'了解代码智能从单次生成到多轮开发的变化。',source:'qwen',basis:'团队官方技术介绍',code:'https://github.com/QwenLM/Qwen3-Coder'},
    esgen:{name:'ESGen',title:'从代码的编辑动作生成提交说明',original:'ESGen: Commit Message Generation Based on Edit Sequence of Code Change',year:'2024',venue:'ICPC',category:'local',directions:['code'],teachers:['huang'],summary:'比较改动前后的抽象语法树，提取编辑序列，再结合代码文本生成提交说明。它研究的是如何让代码变更的描述更准确。',problem:'只看代码文本，可能遗漏一次修改的实际意图。',method:'提取 AST 编辑序列，并用双编码器结合文本与编辑信息。',limit:'实验评价面向提交说明质量；自动生成的描述仍需要检查。',reason:'从熟悉的 Git 提交，进入代码理解研究。',source:'esgen',basis:'会议官方摘要'},
    ewapa:{name:'eWAPA',title:'分析 WebAssembly 运行时的性能',original:'eWAPA: An eBPF-based WASI Performance Analysis Framework for WebAssembly Runtimes',year:'2024',venue:'IEEE Services / 作者预印本',category:'local',directions:['code'],teachers:['su'],summary:'同一个 WebAssembly 程序在不同运行时中，系统接口的实现差异可能导致性能下降。这项工作用 eBPF 观察不同 I/O 负载下的执行时间，帮助定位运行时与操作系统交互的瓶颈。',problem:'整体运行速度不足以解释瓶颈，怎样进一步观察 WASI 接口的性能？',method:'收集总执行时间、启动时间、WASI 执行时间与系统调用时间，并分析具体性能异常。',limit:'摘要分析了两个具体的 WASI 性能异常；不能据此断定所有运行时都有相同瓶颈。',reason:'认识软件工程中与系统工具、性能分析有关的工作。',source:'ewapa',basis:'作者论文摘要'},
    brits:{name:'BRITS',title:'结合前后信息，补全时间序列的缺失值',original:'BRITS: Bidirectional Recurrent Imputation for Time Series',year:'2018',venue:'作者论文',category:'classic',directions:['timeseries'],teachers:[],summary:'利用双向循环模型学习缺失数值，把多个相关时间序列的前后信息用于数据补全，并支持后续分类任务。',problem:'现实时间序列经常缺失，怎样利用其他时刻和相关序列的信息？',method:'把缺失数值纳入双向循环模型的学习过程。',limit:'这是理解学习型插补的基础方法，具体数据的缺失机制仍需考虑。',reason:'先理解时序缺失值恢复的基本任务。',source:'brits',basis:'作者论文摘要'},
    timesfm:{name:'TimesFM',title:'一个预训练模型，预测不同的时间序列',original:'A decoder-only foundation model for time-series forecasting',year:'2024',venue:'ICML',category:'recent',directions:['timeseries'],teachers:[],summary:'在大量时间序列上预训练注意力模型，探索无需为每个数据集重新训练的预测方式，适应不同的历史长度、预测长度和时间粒度。',problem:'传统任务通常需要针对每份数据训练预测模型。',method:'使用基于序列片段的解码器模型，在大量数据上预训练。',limit:'摘要评价的是公开数据集上的零样本预测，不保证任意工业场景都可直接使用。',reason:'理解时序基础模型与逐任务训练的差别。',source:'timesfm',basis:'作者论文摘要'},
    c4trm:{name:'C4T-RM',title:'连续一段数据丢失时，怎样恢复更合理？',original:'Restoring missing gaps and intervals via global consistency and local coherence',year:'2026',venue:'Expert Systems with Applications',category:'local',directions:['timeseries'],teachers:['li'],summary:'针对整段缺失和采样间隔不同的问题，同时利用通道与时间上的全局规律，以及缺口附近的局部信息，恢复多变量时间序列。',problem:'随机缺几个点的恢复方法，未必适合整段记录丢失。',method:'结合全局通道–时间一致性与局部上下文连贯性。',limit:'恢复值是模型估计，不是重新测得的真实记录。',reason:'看到工业数据中更现实的缺失问题。',source:'c4trm',basis:'出版社论文摘要',code:'https://github.com/huricha1/C4T-RM',note:'出版社卷期为 2026；教师官网列为 2025。'}
  },
  courses: {
    algorithms:{name:'数据结构与算法',type:'课程知识页',definition:'用数据结构组织问题，用算法分析和解决问题。',description:'苏玉鑫老师主页列有 SSE201 数据结构与算法、SSE203 数据结构与算法实验。与区块链分析相关的知识包括图的表示、遍历和路径。下方 MIT 6.006 是补充学习资源，不是苏老师的授课材料。',teachers:['su'],directions:['blockchain'],url:'https://ocw.mit.edu/courses/6-006-introduction-to-algorithms-spring-2020/',source:'su'},
    'program-analysis':{name:'程序分析',type:'学院课程',definition:'通过代码结构和运行信息，研究程序的行为与性质。',description:'黄袁老师的学院主页列有程序分析及程序分析实验。它与代码理解、缺陷定位、智能合约分析有联系。当前页面提供关联入口，尚未收录课程课件。',teachers:['huang'],directions:['code','blockchain'],url:'https://sse.sysu.edu.cn/teacher/127',source:'huang'},
    'data-structures':{name:'数据结构与算法',type:'学院课程',definition:'学习组织数据、设计算法和分析算法的基本方法。',description:'苏玉鑫老师主页列有 SSE201 数据结构与算法、SSE203 数据结构与算法实验。这里与算法学习入口引用同一个课程实体。',teachers:['su'],directions:['blockchain'],url:'https://sse.sysu.edu.cn/teacher/221',source:'su'},
    'operating-systems':{name:'操作系统原理',type:'学院课程',definition:'理解操作系统怎样管理程序运行、内存与设备。',description:'苏玉鑫老师主页列有 SSE202 操作系统原理、SSE204 操作系统原理实验。课程知识与系统软件可靠性、运行时性能分析有关。',teachers:['su'],directions:['code'],url:'https://sse.sysu.edu.cn/teacher/221',source:'su'}
  }
};
// Normalize course aliases so all references resolve to one course entity.
RESEARCH_DATA.teachers.su.courses = ['algorithms','operating-systems'];
delete RESEARCH_DATA.courses['data-structures'];
