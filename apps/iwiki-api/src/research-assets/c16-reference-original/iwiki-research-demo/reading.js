/* 阅读预算独立于官网完整收录：每位导师 8 篇，非入选论文只展示题名与著录。 */
(() => {
  const D=window.RESEARCH_DATA;
  const selections={
    wu:['denseflow','dappfl','network-restoration','riskprop','tracer','kyt','asset-flows','2dynethnet'],
    huang:['bytecue','jit-smart','attacker-contracts','outdated-comments','change-patterns','tg-cup','transaction-replay','dl-se-survey'],
    li:['c4trm','licensegpt','wavemoe','mad-gan','mecka','unseen-faults','bace-rul','finetune-safety'],
    su:['ewapa','repo-reasoning','eadro','face-it','microres','tracemesh','miohint','semparser']
  };
  const reasons={
    denseflow:'交易图中的洗钱群体检测；WWW 成果，区别于单地址风险评分。',
    dappfl:'面向链上应用的函数级故障定位；ISSTA 成果，区别于交易检测。',
    'network-restoration':'复杂网络的级联失效与恢复优化；补充网络科学基础，而非重复区块链检测。',
    riskprop:'连续账户风险评分；TDSC 成果，区别于二分类与资金路径追踪。',
    tracer:'大规模、多关系交易追踪；展示图算法如何服务资金追踪。',
    kyt:'通用交易语义表示；WWW 成果，关注数据表示而非直接检测攻击。',
    'asset-flows':'TIFS 实证研究与数据集建设；说明洗钱行为如何被观察和整理。',
    '2dynethnet':'TIFS 动态图与增量训练；关注持续增长数据，而非静态交易图。',
    bytecue:'TOSEM 字节码注释生成；兼顾底层程序表示与自然语言解释。',
    'jit-smart':'FSE 多任务缺陷预测与定位；关注开发流程中的代码质量。',
    'attacker-contracts':'TSE 智能合约重入攻击检测；补充区别于常规代码生成的安全任务。',
    'outdated-comments':'ASE 对大模型上下文误导的实证研究；区别于提出注释生成模型。',
    'change-patterns':'TSE 代码修改影响分析；利用跨项目历史改动，不是生成文本。',
    'tg-cup':'TOSEM 注释更新；区别于从零生成注释，研究代码变化后的同步。',
    'transaction-replay':'TSC 历史交易重放与合约验证；展示工程测试平台。',
    'dl-se-survey':'SCIS 面向任务的综述；用于理解领域地图，不当成新模型实验。',
    c4trm:'ESWA 长段缺失时序恢复；关注数据完整性，不是未来预测。',
    licensegpt:'FSE 数据许可证辅助分析；补充时序之外的数据使用问题。',
    wavemoe:'近期时序基础模型；考察时间域、频率域与专家路由，预印本状态单独标注。',
    'mad-gan':'ICANN 多变量无监督异常检测；成熟的工业时序研究切入点。',
    mecka:'BSPC 多模态心电知识增强；展示领域知识与信号结合。',
    'unseen-faults':'Energy and Buildings 未见故障识别；研究知识驱动的跨故障泛化。',
    'bace-rul':'TII 设备剩余寿命预测；关注寿命而非故障类别。',
    'finetune-safety':'近期大模型微调安全；补充安全对齐研究，预印本状态单独标注。',
    ewapa:'ISSRE WebAssembly 性能分析；补充系统运行时主题。',
    'repo-reasoning':'ACL 仓库级代码推理诊断；区分理解瓶颈与简单代码生成。',
    eadro:'ICSE 微服务端到端故障排查；结合多种观测数据定位原因。',
    'face-it':'ISSTA 配置错误定位；关注最终用户能取得的日志。',
    microres:'ICSE 微服务韧性评估；关注降级传播而非仅定位故障。',
    tracemesh:'CLOUD 追踪采样（官网标注最佳论文）；关注可观测性成本。',
    miohint:'ICSE 大模型辅助 API 白盒测试；关注难覆盖的目标代码。',
    semparser:'ICSE 日志语义解析；作为后续运维任务的数据表示基础。'
  };
  // 以下仅整理公开摘要中的问题、方法概要和作者报告的结论，不声称阅读全文。
  const abstracts={
    'asset-flows':{
      url:'https://ieeexplore.ieee.org/document/10371347/',label:'IEEE · 论文摘要',
      problem:'加密资产被盗以后，资金往往经历分散、转移和兑换，最后才进入可兑现的渠道。只有“正常 / 非法”标签的数据，难以说明这个过程具体怎样发生。这项工作研究的是洗钱行为与资金流的实证规律，不是提出一个包治所有诈骗的分类器。',
      approach:'作者提出 XBlockFlow，从已知以太坊盗窃事件中的犯罪源账户出发，用污点分析逐层追踪后续地址和交易，再识别末端的服务提供者。由此构建 EthereumHeist 数据集，按洗钱的不同阶段分析特征、演化，以及代币交换等以太坊特有操作。',
      conclusion:'摘要报告观察到包括创建仿冒代币、伪装为投机交易者等更复杂的洗钱方式。它的价值是提供行为证据和数据资源，帮助后续检测研究更接近真实资金流；已知事件样本与追踪规则仍会限制覆盖面，不能把被追踪到的所有账户直接认定为犯罪账户。'
    },
    '2dynethnet':{
      url:'https://link.springer.com/chapter/10.1007/978-981-97-4430-5_6',label:'作者同名框架章节 · 公开摘要',basis:'依据作者介绍 2DynEthNet 的同主题章节摘要；期刊论文 DOI 与官网著录另行保留。未比较两个版本的全文。',
      problem:'以太坊交易不是一张固定的图，而是不断新增的交易流。如果把一段时间的记录压成静态关系图，可能看不到账户行为随时间变化的线索；每来一批数据都重新训练，也会带来较大成本。论文研究怎样在持续增长的数据里识别钓鱼地址。',
      approach:'2DynEthNet 从两个层次处理变化：在一个时间片内，把每笔交易的信息放在图的边上，流式更新表示；在不同时间片之间，用元学习快速调整模型参数。直观上，既要跟上每笔新交易，也要适应整段时间里行为规律的变化，而不是反复从零开始。',
      conclusion:'作者公开章节摘要报告在大规模真实以太坊数据上，检测效果和训练效率优于所比较的方法，并提供保留未标注账户的 ETGraph 数据集。这里只概述作者结论，不把某个数据集上的效果说成对未来诈骗的保证；未标注账户也不等于正常账户。'
    },
    kyt:{
      url:'https://research.polyu.edu.hk/en/publications/know-your-transactions-real-time-and-generic-transaction-semantic/',label:'作者所在机构 · 论文摘要',
      problem:'区块链浏览器能列出金额、地址和调用，但一笔交易可能同时发生交换、转移和多层合约操作，新手很难看出“到底做了什么”。依赖专家为每种协议单独写规则，也不容易跟上快速变化的 Web3 应用。',
      approach:'MoTS 用交易中的局部结构模式，也就是 motif，构造实时的交易语义表示。这里的“语义”不是把金额翻译成一句话，而是为不同操作建立可比较的数据表示，让后续分析不必只面对原始转账记录。',
      conclusion:'机构收录的摘要报告，该表示能实时区分不同交易语义，并支持多种后续分析任务。它提供理解交易的新入口，但不等于直接知道用户真实意图或自动完成安全审计；跨协议适用范围仍需结合实验条件理解。'
    },
    bytecue:{
      url:'https://api.crossref.org/works/10.1145/3772717',label:'ACM 登记的论文摘要 · Crossref',
      problem:'软件包里常能得到 Java 字节码，却未必能取得源码和可用的注释。字节码比源码更难直接阅读，仅凭低层指令生成一句说明，也可能丢掉程序调用了什么外部能力。ByteCue 研究如何从这些编译产物自动生成更有信息量的注释。',
      approach:'作者把字节码的控制流图、API 调用信息等转换成可供模型使用的表示，再用 Transformer 生成自然语言说明。控制流帮助表达“程序按什么分支执行”，API 信息补充“它调用了什么功能”，而不是只把指令字符串当普通文本。',
      conclusion:'出版社登记摘要报告，作者构建来自开源 Maven JAR 的方法级数据，并通过自动生成指标与用户研究评价注释质量，相比所比较方法取得改善。文本指标不等于业务含义完全正确；生成结果仍应与程序实际行为对照。'
    },
    'outdated-comments':{
      url:'https://conf.researchr.org/details/ase-2026/ase-2026-research-track/29/When-Comments-Mislead-An-Empirical-Study-of-Outdated-Comments-in-LLM-Based-Code-Comp',label:'ASE 官方 · 论文摘要',
      problem:'代码已经修改，注释却保留旧逻辑，大模型会相信哪一边？现实项目里这种不完全错误、却局部过时的描述很常见。研究关注它如何误导代码补全，而不是只问注释多一点是否有帮助。',
      approach:'作者实证比较过时注释对模型补全的影响，并分析函数签名、长度、复杂度和上下文等因素。关键观察对象是生成代码是否继续沿用旧行为：整体看起来合理，可能恰好在真正修改过的位置出错。',
      conclusion:'会议摘要报告过时注释会造成系统性的补全偏向，更丰富的上下文也并非总能消除影响。结论提醒开发者：提供更多文字不等于提供更可靠的信息，注释维护与代码维护需要同步。这里不把特定模型、任务上的发现推广成所有注释都有害。'
    },
    'change-patterns':{
      url:'https://ira.lib.polyu.edu.hk/handle/10397/101438',label:'作者所在机构 · 论文摘要',
      problem:'修改一个函数后，哪些其他文件、方法或类也可能受影响？只看眼前的调用和依赖关系，可能无法准确判断真正需要检查的位置。修改影响分析的目标是缩小检查范围，而不是把整个项目都判为受影响。',
      approach:'作者从历史改动里学习哪些实体常以什么模式一起变化，并把跨项目的历史变化模式映射到当前任务。已有工具先给出候选影响集合，再根据候选实体与起始位置是否符合这些模式，提高相应候选的置信度。',
      conclusion:'机构公开摘要报告，这种增强方式在 ImpactMiner、JRipples 和 ROSE 三类已有分析工具上提高了准确性。贡献是用历史变化补充传统分析，不是彻底替换依赖分析；历史模式是否适用于当前项目，仍会影响结果。'
    },
    'tg-cup':{
      url:'https://api.crossref.org/works/10.1145/3708474',label:'ACM 登记的论文摘要 · Crossref',
      problem:'注释生成和注释更新不是同一任务：代码从旧版本变成新版本后，原来的说明哪些部分该保留、哪些必须改？如果只把改动当一串文本，可能错过结构变化，也难处理注释变化不能简单从单个代码词推出来的情况。',
      approach:'TG-CUP 结合旧注释、代码编辑序列和抽象语法树的差异图。Transformer 处理文本序列，图神经网络处理结构变化，再共同用于更新注释。直观上，它同时比较“文字怎么改了”和“程序结构怎么改了”。',
      conclusion:'出版社登记摘要报告，相比所比较的方法，更新准确性与候选召回有所改善，对较难的非直接代码指示型更新也有帮助。研究支持结构信息的价值，但没有保证每次改动都能自动写出正确注释，特别是需要业务知识的时候。'
    },
    'transaction-replay':{
      url:'https://huangyuan-hy.github.io/',label:'作者主页 · EthReplayer 公开介绍',basis:'依据作者公开介绍整理工具用途与结论概要；未复核全文实验，不转述未核实的速度数字。',
      problem:'修复或优化智能合约之后，怎样判断它面对真实交易还会按预期执行？随手构造的测试交易不一定覆盖用户曾经遇到的情况，而历史交易依赖执行当时的账户状态，不能只把交易参数再发送一次。',
      approach:'EthReplayer 面向以太坊历史交易重放，利用执行所需的状态输入恢复交易环境，并支持为测试目的修改交易。可以把它理解为让历史输入在可控环境里再跑一次，以比较修改前后的合约行为，而不是重新在主网上操作资产。',
      conclusion:'作者介绍该平台能较快且忠实地重放历史交易，并用于合约修复验证、gas 优化验证等任务。这里不填未经原始摘要进一步复核的加速比例，也不将“测试通过”当成合约不存在其他漏洞的证明。'
    },
    'dl-se-survey':{
      url:'https://arxiv.org/abs/2410.13110',label:'作者公开 · 综述摘要',
      problem:'深度学习在软件工程里应用很多，但按模型名称罗列论文，不容易回答“它在开发的哪一步帮忙”。这篇综述从工程任务出发，整理需求、开发、测试、维护与协作等环节的研究版图，帮助读者先找问题，再认识方法。',
      approach:'作者以任务为组织方式归纳软件生命周期中的多个领域，对相关方法、数据集、面临的挑战和研究机会进行梳理。读者可以沿着自己关心的代码理解、测试或维护任务寻找入口，而不必一开始掌握所有深度学习模型。',
      conclusion:'主要产出是一张任务导向的领域地图和开放问题清单，不是一个新模型的性能纪录。它适合用于建立整体认识和找后续阅读；综述覆盖受检索范围、时间和分类方式限制，不能当作未来研究的完整目录。'
    },
    mecka:{
      url:'https://www.sciencedirect.com/science/article/abs/pii/S1746809426012929',label:'Elsevier · 论文摘要',
      problem:'心电信号里既有随时间变化的波形，也有频率特征，单一表示可能遗漏识别心律失常的线索。MECKA 研究如何结合这些信号表示与相关知识，让不同数据条件下的分类更可靠。这里是学术方法介绍，不提供个人诊断。',
      approach:'作者用双路结构提取时间和频率信息，并利用经过专门调整的大模型形成与心搏相关的文字知识。再通过跨模态对比学习对齐信号与知识，并做知识蒸馏，目标是既利用额外知识，又控制实际分类模型的运行成本。',
      conclusion:'出版社摘要报告，这种知识增强和多模态组合在所测试的跨数据集心律失常分类中取得较好的效果与效率。它说明知识可能帮助信号理解，不代表对任何人群、设备和临床场景都有效，更不能据此替代医生诊断。'
    },
    wavemoe:{
      url:'https://arxiv.org/abs/2604.10544',label:'作者预印本 · WaveMoE 摘要',basis:'依据作者公开预印本摘要；未将预印本单独视作已确认的正式会议版本。',
      problem:'时间序列可能同时包含慢变化趋势、反复出现的周期和短时突变。只从单一时间表示学习，一个统一模型未必能兼顾各种形态。WaveMoE 研究如何让时序基础模型同时看到时间变化与频率信息，并适应不同序列。',
      approach:'模型使用时间域与小波域两条路径，小波可以把信号分解到不同尺度；两路表示按时间对齐后，用共享的混合专家路由处理。直观上，不同专家分担不同模式，路由决定当前信息该交给谁，而不是为每个数据集单独训练完全独立的模型。',
      conclusion:'预印本摘要报告在多个公开预测数据集上，与比较方法相比取得较强的误差表现。它展示多尺度表示与专家分工的潜力，但这些实验不保证对任意未知业务序列都最好；数据切分、预测长度和成本仍需要在具体应用中验证。'
    },
    'unseen-faults':{
      url:'https://escholarship.org/uc/item/2738q3h1',label:'作者研究机构 · 论文摘要',
      problem:'建筑设备的某些故障很少发生，训练集可能根本没有对应样本。如果分类器只学过已有类别，就很难识别新故障。研究希望把专家知道的故障症状，与传感器数据联系起来，减少对每种故障都收集大量样本的依赖。',
      approach:'EK-UFI 将专家知识编码成故障特征关系，刻画已见与未见故障的相似性，再结合数据学习潜在表示和迁移关系。可以把它理解为：先知道不同故障各有什么症状组合，再让这些关系帮助模型处理没见过的类别。',
      conclusion:'机构公开摘要报告在实际建筑数据上验证了方法对未见故障识别的作用。贡献是知识与数据的结合，并不是仅凭常识自动发现所有故障；专家知识的完整性、设备差异和传感器质量都会影响可迁移性。'
    },
    'bace-rul':{
      url:'https://arxiv.org/abs/2503.11730',label:'作者公开 · BACE-RUL 摘要',
      problem:'设备是否还能工作一年，通常不能只凭当前某个读数判断，还需要看随时间变化的退化过程。剩余使用寿命预测要利用传感器等协变量，在复杂退化轨迹里估计离寿命终点还有多久，这与“有没有故障”不同。',
      approach:'BACE-RUL 在当前已观察到的生命周期信息条件下，结合条件生成与寿命预测，通过双向对抗学习增强两者的关联。直观上，模型既学习怎样形成与退化条件一致的表示，也学习这些信息怎样支持寿命估计。',
      conclusion:'摘要报告在涡扇发动机和锂电池退化数据上优于所比较的预测方法。它给出受数据和实验设置约束的寿命估计，不是对具体设备剩余时间的保证；运行条件变了，误差也可能变化。'
    },
    'finetune-safety':{
      url:'https://arxiv.org/abs/2601.10141',label:'作者预印本 · 微调安全摘要',basis:'依据作者公开预印本摘要；正式出版状态仍按官网著录与原始来源分别显示。',
      problem:'一个原本有安全约束的大模型，即使用看似无害的数据做业务微调，也可能减弱原有安全行为。为什么提升任务能力会影响安全？研究关注微调更新怎样与安全相关的参数方向发生冲突，而不只是检查训练数据里有没有危险内容。',
      approach:'作者分析安全梯度所在的低秩子空间与更广泛的任务梯度之间的冲突，提出 SPF，移除更新中冲突的梯度分量。直观上，尽量保留对业务有帮助的改动，同时减少沿着破坏原有安全行为的方向调整。',
      conclusion:'作者摘要报告，在评估条件下能够维持下游任务性能并恢复安全对齐表现。贡献是提供解释和更新约束方法，不是证明模型从此安全；换数据、模型或攻击方式后，仍需重新评估。'
    },
    tracemesh:{
      url:'https://arxiv.org/abs/2406.06975',label:'作者公开 · TraceMesh 摘要',
      problem:'一次用户请求可能穿过许多微服务，留下很长的调用追踪。全部保存成本高，随机删掉又可能丢失少见却关键的异常路径。TraceMesh 研究如何在持续到来的追踪记录里，保留有代表性和新变化的信息。',
      approach:'方法先用局部敏感哈希把追踪投影到低维表示，尽量让相似记录仍接近，并处理新出现的特征；再通过不断演化的聚类做流式采样。直观上，重复很多次的常见路径不必全部保留，但新的或变化的模式值得关注。',
      conclusion:'摘要报告在开源微服务与生产环境基准上，采样质量和效率优于比较方法。它帮助平衡观测价值与成本，不是保证每个罕见故障都不会漏掉；采样预算和追踪表示会影响最终保留的信息。'
    },
    'repo-reasoning':{
      url:'https://aclanthology.org/2026.acl-long.399/',label:'ACL Anthology · 论文摘要',
      problem:'模型能解释一小段代码，不等于能理解跨文件的真实仓库。失败可能来自没读到关键信息、无法模拟执行，或不会整合多个模块。研究希望把这些能力分开诊断，而不是只给一个总分，让人不知道究竟卡在哪里。',
      approach:'作者构造基于执行和代码变异的可验证任务，并用动态切片分析需要阅读、模拟和跨模块整合的范围。通过白盒诊断，将断言验证中的不同难度因素拆开，检查模型在仓库级推理中具体哪里失效。',
      conclusion:'会议摘要报告，所测试模型在跨文件信息整合上仍存在明显瓶颈。这提示仓库级理解不能只靠扩大上下文，还要检查信息如何被组合；结果针对论文评估的模型与任务，不代表所有后续模型都具有同样问题。'
    },
    miohint:{
      url:'https://arxiv.org/abs/2504.05738',label:'作者公开 · MioHint 摘要',
      problem:'测试 API 时，很多随机或一般规则生成的输入只能走到常见分支。某个深层条件需要特定输入组合，测试覆盖率就可能停滞。MioHint 研究怎样利用大模型生成更有针对性的输入，去触达这些难覆盖的代码。',
      approach:'方法通过语句级数据依赖找到与目标有关的定义、使用和被调用函数，把必要代码上下文提供给大模型，再请求面向目标的输入变异。它不是把整个仓库一股脑交给模型，而是先用静态分析缩小需要理解的上下文。',
      conclusion:'摘要报告在 16 个真实 REST API 服务上，覆盖率与输入变异有效性相比基线有所提升。研究说明程序分析和模型可以互补，但覆盖率提高不等于不存在漏洞，也不保证每个困难分支都能被触达。'
    },
    semparser:{
      url:'https://arxiv.org/abs/2112.12636',label:'作者公开 · SemParser 摘要',
      problem:'日志常由固定文字和变化的路径、参数、编号组成。传统解析能抽出模板，却可能不知道参数代表什么。若后续系统只得到一堆字符串格式，就会丢失对异常检测和故障识别有用的语义信息。',
      approach:'SemParser 先从单条日志中挖掘显式语义，再借助上下文知识库共同推断隐含语义并生成结构化结果。它不仅区分哪些字符固定、哪些在变化，还希望保留这些内容在系统事件中承担的角色。',
      conclusion:'作者摘要报告，在六类系统日志中能抽取较丰富的语义，并帮助所测试的异常检测和故障识别模型改善表现。它是日志理解的基础步骤，不是独立完成根因定位；不同系统的命名方式与领域语义仍会影响效果。'
    }
  };
  const selected=new Set(Object.values(selections).flat());
  for(const [teacher,ids] of Object.entries(selections)){
    const t=D.teachers[teacher];
    if(ids.some(id=>!t.papers.includes(id)))throw new Error(`入选成果不在官网清单：${teacher}`);
    t.selectedPapers=ids;t.previewPapers=ids.slice(0,3);
    t.selectionBasis='优先覆盖不同研究问题，综合官网刊会标注、成果贡献与新手阅读价值；是编辑选读，不是客观排名。近期探索与预印本单独标明。';
  }
  for(const [id,p] of Object.entries(D.papers)){
    const a=abstracts[id],g=p.guide;
    // 学院清单未入选的成果，不再生成题名猜测式长导读。
    const isBackground=!p.citations?.length&&g?.status==='verified';
    p.readingMode=selected.has(id)||isBackground?'digest':'title';
    if(p.readingMode==='title'){p.digest=null;p.summary='仅保留中文题名与完整著录；本轮不作论文拆解。';p.basis='题名翻译与官网完整著录，不据题名推测方法或结果。';continue;}
    if(a){
      const sourceId=`digest-${id}`;D.sources[sourceId]={url:a.url,label:a.label};p.source=sourceId;
      p.digest={problem:a.problem,approach:a.approach,conclusion:a.conclusion};
      p.basis=a.basis||'仅依据公开摘要整理问题、方法概要和作者结论；未作全文评审。';
    }else if(g?.status==='verified'){
      p.digest={problem:`${g.background} ${g.problem}`,approach:g.method,conclusion:`${g.result} ${g.limit}`};
      p.basis='依据已核对的公开摘要 / 作者资料整理概要；不声称阅读全文。';
    }else throw new Error(`入选论文缺少摘要依据：${id}`);
    p.summary=p.digest.problem;
    p.problem=p.digest.problem;p.method=p.digest.approach;p.limit=p.digest.conclusion;
    p.selectionReason=reasons[id]||'帮助建立领域基础认识的公开阅读材料。';
  }
  D.readingPolicy={maxPerTeacher:8,initial:3,selectionCount:selected.size,scope:'摘要与结论概要；非入选条目仅翻译题名，完整著录折叠保留。'};
})();
