(() => {
  const D=window.RESEARCH_DATA;
  const topics={
    'agent-chain':['智能体驱动的代码安全分析','让模型调用工具、阅读代码与交易证据，辅助分析链上应用的安全事件。','一笔交易调用了多个合约，究竟哪一个函数导致了损失？','不能只让模型看最终结果下结论。需要把执行过程、资金变化、合约代码和工具反馈放在一起，找到可验证的可疑位置。',['dappfl','kyt','faultseeker'],'先梳理调用与资金流，再检查代码证据','code'],
    'graph-finance':['大模型赋能的图挖掘与金融科技','结合账户关系、图学习和大模型，研究金融数据中的结构、风险与可解释分析。','两个账户从未直接交易，它们却可能通过共同中间账户形成风险关联。','把账户作为节点、交易作为边，能看到孤立表格看不到的关系。图挖掘负责刻画结构，大模型可以作为解释、工具协调或知识组织的组件；不能把已有图算法论文误说成大模型论文。',['riskprop','2dynethnet','network-restoration','blockchain-book'],'理解关系网络，再讨论风险评估与解释','blockchain'],
    'code-hallucination':['代码大模型幻觉检测与消除','检查模型生成的代码是否引用不存在的接口、错误事实或不符合实际环境的行为。','生成的函数写得很像真的，却调用了库里不存在的方法。','语法正确不代表代码能运行，也不代表符合需求。研究可以从程序分析、统计检验和输入约束等不同角度切入，区分接口不存在、逻辑错误和环境不匹配。',['scg-agent','outdated-comments','comment-traps'],'先检查接口与执行，再分析错误来源','code'],
    'defect-repair':['代码缺陷定位与修复','找出软件的可疑位置，并研究怎样生成、推荐和验证修复。','一次提交后测试失败，怎样从几十个修改位置缩小排查范围？','缺陷预测回答有没有风险，定位回答在哪里，修复回答如何改。三个任务相关但不能混为一谈。还需要区分测试通过、修复正确以及没有引入新问题。',['jit-smart','defectreviewer','attacker-contracts','vulkey','contract-repair'],'把预测、定位与修复分开理解','code'],
    'systems':['系统软件可靠性分析与软件性能优化','研究运行时、操作系统和存储组件为何失效或变慢，以及怎样观察和优化。','同一段程序换一个运行时后，文件读写突然慢了很多。','用户看到的是总耗时，研究者要进一步分解启动、接口调用、系统调用和资源管理等阶段。可靠性和性能是不同目标，优化一种指标时也要检查是否影响另一种。',['ewapa','wacp','anole','fuses','working-set','li-wac'],'从可观测数据进入系统行为','os'],
    'os':['操作系统','理解系统怎样管理进程、内存和设备，并研究这些机制的可靠性与效率。','给程序更多内存，速度一定会提高吗？','程序使用过的地址范围并不等于当前真正需要的内存。缓存、分页和工作集等机制需要通过实验观察。学术问题往往从系统接口和资源分配机制进入，而不只比较最终运行时间。',['working-set','anole','fuses','ewapa'],'读懂资源管理机制，再设计对照实验','systems'],
    'distributed':['分布式系统','研究多个节点怎样协同提供服务，以及怎样处理延迟、部分失效和资源变化。','一个服务没完全宕机，只是响应变慢，为什么其他服务也排队了？','不同节点没有统一瞬时视图，网络和机器也可能部分失效。研究需要结合通信、依赖、数据一致性与故障传播，明确系统在什么假设下工作。',['fuses','anole','microres','eadro','tracemesh'],'看清节点关系与故障传播','cloud'],
    'cloud':['云计算与云原生系统','研究云服务、微服务和无服务器应用怎样可靠、高效地运行。','一个页面慢了，究竟是网关、数据库还是下游服务的问题？','云应用由多个组件组成。日志说明发生了什么，指标显示资源或延迟变化，调用追踪记录服务依赖。把这些观测联系起来，才能讨论定位、资源分配和韧性。',['eadro','microres','spes','tracemesh','microagent','maat','heterogeneous-anomaly'],'从服务依赖与多种观测进入','logs'],
    'logs':['日志分析','把软件日志从大量文本组织成结构、序列和证据，用于理解系统行为。','系统打印了上万行日志，哪条信息能解释一个配置错误？','日志中有固定模板，也有时间、路径、用户等变量。解析、压缩、异常检测和根因定位是不同任务。日志可以提供证据，但遗漏或低质量记录也会限制分析。',['face-it','semparser','evlog','autolog','logfold','conflogger','logexpertsolver'],'先解析日志，再建立序列与上下文','cloud'],
    'aiops':['云系统可靠性与智能运维（AIOps）','用数据分析与学习方法辅助异常检测、故障排查和运维决策。','服务的 CPU 看起来正常，但用户请求失败了，怎样综合其他信号？','智能运维不等于让模型自动处理一切。要先明确可观测数据、异常定义、根因与评估方式；报警是否及时、定位是否准确和处理是否安全需要分别检查。',['eadro','maat','heterogeneous-anomaly','microres'],'区分异常、根因和运维动作','cloud'],
    'wasm':['WebAssembly','研究可移植字节码与独立运行时，关注系统接口、互操作和性能。','一个应用能在不同设备上运行，但升级和跨语言调用仍可能有额外开销。','WebAssembly 不只用于浏览器。独立运行时与 WASI 接口把它连接到操作系统；轻量容器与 Python 互操作等问题，则涉及应用隔离、接口实现和性能分析。',['ewapa','wacp','li-wac'],'从字节码、运行时与系统接口开始','systems'],
    'timeseries-multimodal':['时序多模态大模型','把时间序列与图像、文本或领域知识结合起来，研究预测、分类与推理。','一段心电波形旁边还有文字知识，这些信息怎样共同帮助分类？','不同模态提供的信息粒度不同。需要说明输入如何表示、如何对齐、何时有助于任务，以及是否存在测试信息泄露。把序列画成图，也不自动等于模型真正理解时间变化。',['mecka','vlm-timeseries','ts-embedding','process-ts-reasoning'],'先区分数据模态和目标任务','timeseries'],
    'data-quality':['工业数据治理、数据质量控制与评估','研究数据是否完整、可靠且对任务有价值，以及怎样处理现实数据问题。','连续两小时传感器记录丢失，还能直接拿去训练吗？','数据治理既包括缺失恢复，也包括质量评估和数据价值判断。恢复出来的值是估计，不是重新测量的真值；一份数据质量高，也不一定对每个模型和任务都有同样价值。',['c4trm','incomplete-hvac','ts-quality','ts-valuation'],'先看缺失机制与用途，再选择处理方法','timeseries'],
    'anomaly':['异常检测、故障诊断与预测性维护','发现数据中的异常行为，进一步分析原因，并研究设备状态和剩余寿命。','温度突然上升，是传感器坏了、负载增加，还是设备本身出了故障？','异常检测只说明与常态不同；诊断要追问是什么原因；预测性维护还要考虑未来风险和剩余寿命。研究需要处理少标签、未知故障、跨设备差异等现实条件。',['mad-gan','mad-sgcn','llm-fault-diagnosis','unseen-faults','battery-soh','bace-rul','mp-gan'],'把发现异常、解释原因和预测寿命分开','timeseries'],
    'stat-learning':['统计学习方法','从数据中学习规律，同时用统计假设和评价方法检查规律是否可靠。','两个传感器的读数一起变化，能否据此识别设备状态？','研究需要区分相关与因果、训练与测试，以及样本内表现与泛化。线性判别、树形学习和深度模型只是不同工具，先明确问题和数据条件比先选复杂模型更重要。',['chiller-lda','tree-cooling','sensor-configuration'],'先建立简单基线，再判断复杂模型是否必要','timeseries'],
    'math-model':['数学建模','把现实问题变成可讨论、可计算、可验证的变量、关系和约束。','怎样定义设备故障，怎样把传感器选择写成优化问题？','建模不仅是套公式。需要先决定观察哪些变量、希望优化什么、有哪些约束和不确定性。模型适用于什么条件，以及实验是否验证了这些条件，同样重要。',['sensor-configuration','unseen-faults','tree-cooling'],'从变量、假设和评价目标开始','stat-learning'],
    'data-mining':['数据挖掘','从大量数据中发现有用的结构、模式和异常，并检查这些发现的意义。','很多传感器同时记录，哪些变量之间的变化关系最值得关注？','研究可以针对图、序列、表格等不同数据结构。挖掘结果不是事实判决，还需要数据质量、任务评价和领域知识来解释。数据量很大也不能消除错误标签与偏差。',['mad-sgcn','vc-gan','sensor-configuration'],'看清数据结构，再设计发现与验证过程','timeseries'],
    'sequence':['序列预测 / 数据生成','研究如何利用过去的序列预测未来，或者生成具有合理结构的序列数据。','根据过去的负载预测下一个时段，和生成一段模拟负载，有什么区别？','预测要对照未来真实观测评估，生成则需要检查统计关系、多样性与用途。两者可能共享模型，但任务目标和评价方式不同，不能用“看起来像”代替正确性。',['timesfm','wavemoe','ts-embedding','cb-gan','bace-rul'],'区分预测、生成与各自的评价','timeseries'],
    'data-privacy':['数据生成与隐私保护','研究数据共享和生成中的隐私风险，以及如何让数据可用而不暴露敏感信息。','生成一份与真实数据相似的样本，是否就不会泄露原始记录？','合成数据不天然匿名。需要考虑模型是否记住个体、攻击者能观察什么，以及保护措施是否影响数据用途。许可合规和隐私保护也是两件不同的事，需要分别核对。',['cb-gan','licensegpt','ts-valuation'],'先定义隐私威胁和使用边界','ai-safety'],
    'ai-safety':['AI 安全与数据合规','研究模型行为的安全性，以及训练、微调和数据使用中的风险边界。','模型原本拒绝危险请求，换一种计算近似或微调后还会保持吗？','安全可以受模型、训练、部署和输入影响。数据合规关注可用权限与义务，不能把模型给出的判断当成授权。研究要说明威胁条件、评价任务及人工检查的角色。',['licensegpt','finetune-safety','activation-safety','cdta'],'明确威胁模型，而不只比较一个分数','code'],
    'hci':['人机交互与 AI 应用','研究人在具体生活和工作场景中怎样理解、使用和选择不使用 AI。','两个人发生分歧时，AI 的介入一定能让他们更好沟通吗？','人机交互研究不只评估技术能否完成任务，还关注体验、关系、意愿和控制感。访谈、观察和设计研究的证据，与算法准确率不是同一种证据，不能简单互相替代。',['aside','clumsiness-love'],'从人的情境、需求和体验开始','code']
  };
  D.directions.blockchain.name='区块链安全与智能反欺诈';
  Object.entries(topics).forEach(([id,[name,definition,exampleText,intro,papers,entry,related]])=>{
    const existing=D.directions[id];
    D.directions[id]={...existing,name,english:'RESEARCH DIRECTION',color:['systems','cloud','logs','wasm'].includes(id)?'green':'violet',icon:'network',subtitle:definition,definition,intro,
      example:{title:exampleText,text:intro,steps:['现实问题','可观察的证据','可验证的判断'],caption:'编辑提供的教学例子，不是论文实验或导师承诺。'},
      questions:[{title:exampleText,term:'任务与问题定义',text:'先把想得到的结果说清楚，再区分输入数据、需要预测或分析的对象，以及结果如何判断。'+intro,paper:papers[0]},{title:'已有方法在哪些条件下会不够用？',term:'假设、数据与适用范围',text:'研究通常从现有方法的一个限制出发。读论文时检查数据是否完整、标签是否可靠、环境是否变化，并区分作者解决的具体困难和仍未解决的部分。',paper:papers[1]},{title:'怎样检查结果确实有用，而不是看起来合理？',term:'评价、基线与复现',text:'把提出的方法与简单基线放在相同任务中比较。除了模型分数，还要看错误案例、实验数据来源、运行成本和对真实使用条件的要求。教学例子只能帮助理解，不能替代实验。',related}],
      papers:papers.filter(p=>D.papers[p]),
      prerequisites:[{name:'程序设计与数据处理',why:'能读取输入、检查数据并实现一个小型例子。',level:'先有基础'},{name:'相关领域的基本概念',why:entry,level:'先有基础',related},{name:'统计与实验评价',why:'理解训练和测试的区别，以及指标在衡量什么。',level:'边做边补'},{name:'论文使用的专门工具',why:'按选读工作补充工具，不要求先学完全部领域。',level:'按需深入'}],
      learning:[{name:'先说清一个问题',type:'教学入口',description:entry+'。先用例子描述希望解决的问题，而不是从模型名开始。',related,paper:papers[0]},{name:'带着输入和输出读一篇工作',type:'论文导读',description:'对照中文问题解释、术语和教学例子，再读原文摘要与方法图；标记自己不能理解的步骤。',paper:papers[1]||papers[0]},{name:'从一个小实验建立直觉',type:'阅读与验证',description:'检查第三篇工作提出的评价方法，尝试建立简单基线。尚无可读原文的条目不编造实验结论。',paper:papers[2]||papers[0]}],
      sources:[...new Set(papers.filter(p=>D.papers[p]).map(p=>D.papers[p].source))]
    };
  });
  // Complete all direction-to-work links; collecting a list never removes an original entry.
  Object.entries(D.papers).forEach(([id,p])=>p.directions.forEach(direction=>{const d=D.directions[direction];if(d&&!d.papers.includes(id))d.papers.push(id);}));
  Object.entries(D.teachers).forEach(([teacher,t])=>{
    const associated={wu:{'agent-chain':['dappfl','kyt'],'graph-finance':['riskprop','2dynethnet','network-restoration'],'blockchain':['asset-flows','denseflow','tracer','phishing-gangs']},huang:{'code-hallucination':['scg-agent','outdated-comments','comment-traps'],'defect-repair':['jit-smart','defectreviewer','attacker-contracts','contract-repair']},li:{'timeseries-multimodal':['mecka','vlm-timeseries','ts-embedding'],'data-quality':['c4trm','ts-quality','ts-valuation'],'anomaly':['mad-gan','mad-sgcn','bace-rul','battery-soh'],'stat-learning':['chiller-lda','tree-cooling','sensor-configuration'],'math-model':['sensor-configuration','tree-cooling','unseen-faults'],'data-mining':['mad-sgcn','vc-gan','sensor-configuration'],'sequence':['timesfm','wavemoe','ts-embedding'],'data-privacy':['cb-gan','licensegpt','ts-valuation']},su:{os:['working-set','anole','fuses'],distributed:['fuses','anole','microres'],aiops:['eadro','maat','heterogeneous-anomaly'],wasm:['ewapa','wacp','li-wac']}}[teacher]||{};
    Object.entries(associated).forEach(([dir,ids])=>ids.forEach(id=>{if(!D.papers[id])return;D.papers[id].directions=[...new Set([...D.papers[id].directions,dir])];if(!D.directions[dir].papers.includes(id))D.directions[dir].papers.push(id);}));
  });
  Object.values(D.directions).forEach(d=>{d.sources=[...new Set([...d.sources,...d.papers.map(id=>D.papers[id].source)])];});
})();
