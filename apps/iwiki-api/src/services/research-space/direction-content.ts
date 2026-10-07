export interface DirectionContentProfile {
  definition: string;
  intro: string;
  questions: Array<{ title: string; term: string; text: string }>;
  prerequisites: Array<{ name: string; level: string; why: string }>;
  learning: Array<{ name: string; type: string; description: string }>;
}

const placeholderPattern = /(详细(?:内容|介绍)?正在补充|后续补充|动态生成|正在补充|方向资料正在整理)/;

export function firstRealDirectionText(...values: Array<string | null | undefined>): string {
  return values.map((value) => value?.trim() ?? '').find((value) => value && !placeholderPattern.test(value)) ?? '';
}

// These canonical supplements are distilled from the professor source text and
// selected-paper digests in the C16 data packages. They cover only directions
// whose database row currently has no prose; detailed legacy directions still
// use their own VK document payload.
const profiles: Record<string, DirectionContentProfile> = {
  'direction:software-code': {
    definition: '研究如何理解、分析、生成和维护软件代码，用自动化方法提升软件开发质量、效率与可靠性。',
    intro: '该方向连接软件工程、程序分析与代码智能，关注代码缺陷、自动修复、测试、代码生成和开发过程中的质量保障。',
    questions: [], prerequisites: [], learning: [],
  },
  'direction:blockchain-web3': {
    definition: '研究区块链与 Web3 系统中的协议、智能合约、交易行为和安全风险，并用可验证的方法分析与防护。',
    intro: '该方向覆盖区块链安全、智能合约分析、交易风险与智能反欺诈，强调真实数据、威胁模型和可复现实验。',
    questions: [], prerequisites: [], learning: [],
  },
  'direction:systems-cloud-edge': {
    definition: '研究操作系统、分布式系统以及云边端环境中的资源管理、可靠性与性能问题。',
    intro: '该方向从系统软件到云边端协同，关注运行效率、故障诊断、资源调度和可观测性。',
    questions: [], prerequisites: [], learning: [],
  },
  'direction:llm-agents': {
    definition: '研究大模型的训练与推理系统、工具调用和智能体协作，以及它们在代码、安全分析和智能服务任务中的可靠使用。',
    intro: '学院现有材料覆盖大模型系统软件栈、训练与推理加速、端侧部署、代码智能体和智能服务。这个方向既关心模型能做什么，也关心系统效率、任务边界与安全风险。',
    questions: [
      { title: '怎样让大模型系统运行得更高效？', term: '训练与推理系统', text: '围绕算子生成与调优、训练和推理加速、端侧部署，比较不同系统方案的速度、资源消耗与适用条件。' },
      { title: '智能体怎样稳定完成多步任务？', term: '工具调用与协作', text: '研究任务分解、工具选择、上下文管理和多智能体协作，并记录失败路径与可复现证据。' },
      { title: '怎样识别大模型应用的安全边界？', term: '智能体安全', text: '从提示注入、越权调用和不可靠输出等问题出发，在更强的自适应攻击下检验防护是否仍然有效。' },
    ],
    prerequisites: [
      { name: '程序设计与数据结构', level: '基础', why: '用于实现任务流程、工具接口和实验脚本。' },
      { name: '机器学习基础', level: '入门', why: '帮助理解训练、推理、评测和误差分析。' },
      { name: '计算机系统基础', level: '建议', why: '便于理解部署、资源开销和系统优化。' },
    ],
    learning: [
      { name: '复现一个公开基线', type: '实践', description: '先跑通数据、模型、工具与评测流程，记录可复现环境。' },
      { name: '分析失败案例', type: '研究', description: '按任务步骤检查错误来源，再选择一个可验证的问题继续深入。' },
    ],
  },
  'direction:computer-vision': {
    definition: '研究如何从图像和视觉数据中提取可计算的信息，并完成识别、分割、抠图等任务。',
    intro: '现有教授与论文资料涉及图像分类、透明物体抠图和视觉模型优化。本科生可以从公开数据集和可复现实验入手，观察模型在复杂边界、遮挡和分布变化下的表现。',
    questions: [
      { title: '模型怎样识别图像中的目标？', term: '视觉表征', text: '比较不同视觉表征和训练策略，分析类别混淆与分布变化带来的错误。' },
      { title: '怎样处理透明物体和复杂边界？', term: '图像抠图', text: '研究前景、背景和透明度之间的关系，并用边界细节与整体质量共同评估结果。' },
      { title: '怎样让视觉模型更可靠？', term: '评测与优化', text: '在相同数据与指标下比较基线、消融实验、错误案例和计算成本。' },
    ],
    prerequisites: [
      { name: 'Python 与线性代数', level: '基础', why: '用于处理图像张量和实现实验。' },
      { name: '机器学习基础', level: '入门', why: '用于理解训练、损失函数和评测。' },
    ],
    learning: [{ name: '从公开数据集开始', type: '实践', description: '复现一个分类或分割基线，再逐步分析边界和失败样本。' }],
  },
  'direction:ai-health': {
    definition: '研究如何把人工智能、多组学数据分析与医学问题结合，为精准医学和临床转化提供可验证的计算方法。',
    intro: '学院公开材料把人工智能、多组学、精准医学与临床转化列为相关研究内容。这个方向强调医学问题、数据条件与计算方法之间的对应关系，也重视可解释性和适用边界。',
    questions: [
      { title: '怎样把医学问题转成可计算任务？', term: '任务定义', text: '先明确研究对象、数据来源、预测或分析目标，以及结果能够支持的医学结论。' },
      { title: '怎样融合多组学或多模态信息？', term: '数据融合', text: '比较不同数据表示和融合方式，并处理缺失、噪声与样本规模问题。' },
      { title: '怎样验证结果具有实际意义？', term: '临床转化', text: '除模型指标外，还要检查解释、偏差、外部验证和使用边界。' },
    ],
    prerequisites: [
      { name: 'Python 与统计基础', level: '基础', why: '用于数据清洗、建模和不确定性分析。' },
      { name: '机器学习基础', level: '入门', why: '用于建立和比较可复现基线。' },
      { name: '医学背景阅读', level: '按课题补充', why: '确保计算任务与真实问题一致。' },
    ],
    learning: [{ name: '从数据说明和基线开始', type: '实践', description: '先理解数据含义与限制，再复现基线并做错误分析。' }],
  },
  'direction:ai-optimization': {
    definition: '研究如何设计智能优化算法，在非凸、混合整数、约束和多目标等复杂条件下寻找可行且有竞争力的解。',
    intro: '现有资料覆盖约束多目标优化、演化优化和算法自动设计。本科生可以从标准问题、公开基线和严格对照实验入手，理解搜索策略为何有效、何时失效。',
    questions: [
      { title: '怎样在约束下找到可行解？', term: '约束优化', text: '研究可行性处理、搜索策略与目标改进之间的平衡。' },
      { title: '多个目标冲突时怎样比较方案？', term: '多目标优化', text: '分析解集的收敛性、多样性和不同偏好下的选择。' },
      { title: '算法能否自动适配新问题？', term: '自动算法设计', text: '利用问题特征选择或生成搜索策略，并在未见任务上验证泛化。' },
    ],
    prerequisites: [
      { name: '程序设计与数据结构', level: '基础', why: '用于实现算法和实验框架。' },
      { name: '概率统计与线性代数', level: '基础', why: '用于理解采样、评价与实验结果。' },
      { name: '最优化基础', level: '建议', why: '用于理解约束、目标和可行域。' },
    ],
    learning: [{ name: '复现标准优化基线', type: '实践', description: '固定问题、预算与指标，比较多次运行结果和失败情形。' }],
  },
  'direction:system-security': {
    definition: '研究操作系统、网络与软件运行环境中的安全问题，通过漏洞分析、攻击验证和防护评测理解系统边界。',
    intro: '相关教授资料与论文覆盖系统漏洞、网络安全、代码安全和云边端环境。研究过程需要明确威胁模型，并用可复现的攻击与防护实验说明结论。',
    questions: [
      { title: '漏洞从哪里产生？', term: '漏洞分析', text: '从输入、权限、状态与资源管理等边界分析可被利用的错误。' },
      { title: '防护在更强攻击下是否有效？', term: '攻防评测', text: '明确攻击者能力，逐步增强攻击并记录防护被绕过的条件。' },
      { title: '怎样兼顾安全与系统开销？', term: '系统防护', text: '同时比较检测或防护效果、性能成本和部署限制。' },
    ],
    prerequisites: [
      { name: '操作系统与计算机网络', level: '基础', why: '用于理解系统接口、权限和通信边界。' },
      { name: '程序设计', level: '基础', why: '用于构造实验、分析代码和复现漏洞。' },
    ],
    learning: [{ name: '先建立威胁模型', type: '方法', description: '说明攻击者知道什么、能做什么，再设计可复现实验。' }],
  },
  'direction:algorithm-design-analysis': {
    definition: '研究如何为计算问题设计正确、高效的算法，并分析时间、空间、近似质量和适用条件。',
    intro: '相关资料覆盖智能优化与演化算法。这个方向从问题结构出发，要求同时说明算法思路、正确性或可行性，以及在统一条件下的实验表现。',
    questions: [
      { title: '问题结构怎样影响算法设计？', term: '问题建模', text: '识别输入规模、约束、目标和可利用的结构，再选择相应策略。' },
      { title: '怎样说明算法是正确或可行的？', term: '算法分析', text: '给出推理、边界或实验验证，避免只报告单次运行结果。' },
      { title: '怎样比较算法效率？', term: '复杂度与实验', text: '结合理论复杂度、运行时间、资源开销和解的质量进行比较。' },
    ],
    prerequisites: [
      { name: '数据结构与离散数学', level: '基础', why: '用于表达问题结构和算法过程。' },
      { name: '概率统计', level: '建议', why: '用于分析随机算法与重复实验。' },
    ],
    learning: [{ name: '从经典问题和基线开始', type: '实践', description: '先实现正确基线，再逐步加入改进并进行复杂度与实验分析。' }],
  },
  'direction:evolutionary-algorithms': {
    definition: '研究以种群搜索、变异和选择为核心的演化算法，用于处理复杂、约束或多目标优化问题。',
    intro: '现有资料涉及约束多目标优化与演化优化。本科生可以从标准测试问题和公开算法入手，比较收敛、多样性、稳定性与计算预算。',
    questions: [
      { title: '搜索怎样保持探索与利用的平衡？', term: '种群搜索', text: '分析初始化、选择、变异与更新策略对搜索过程的影响。' },
      { title: '怎样处理约束与多个目标？', term: '约束多目标优化', text: '比较可行性处理与解集维护策略，并检查不同问题上的稳定性。' },
      { title: '怎样避免只对单一测试集有效？', term: '泛化评测', text: '在统一计算预算下使用多类问题、重复实验与统计比较。' },
    ],
    prerequisites: [
      { name: '程序设计', level: '基础', why: '用于实现搜索过程和实验。' },
      { name: '概率统计与最优化', level: '建议', why: '用于理解随机搜索和结果比较。' },
    ],
    learning: [{ name: '复现一个演化算法', type: '实践', description: '在标准问题上检查收敛曲线、重复运行差异与计算成本。' }],
  },
};

export function getDirectionSupplement(externalKey: string | null | undefined): DirectionContentProfile | null {
  return externalKey ? profiles[externalKey] ?? null : null;
}
