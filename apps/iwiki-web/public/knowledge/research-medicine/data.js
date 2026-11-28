window.MEDICINE_RESEARCH_DATA = {
  meta: {
    title: '中山医科研',
    subtitle: '中山大学 · 中山医学院',
    updated: '2026.11',
    notice: '演示版 · 资料整理自中山医学院官网、公开论文与大创选题榜单'
  },
  sources: {
    'xu-ting-profile': {
      label: '徐婷 · 中山医学院导师档案',
      url: 'https://zssom.sysu.edu.cn/teacher/xuting'
    },
    'advs-2024-doi': {
      label: 'Advanced Science (2024) 原文 · DOI: 10.1002/advs.202401855',
      url: 'https://doi.org/10.1002/advs.202401855'
    },
    'zssom-news-10769': {
      label: '中山医学院科研报道 · 2024',
      url: 'https://zssom.sysu.edu.cn/article/10769'
    },
    'dachuang-2027-topics': {
      label: '《中山医学院2027年本科生大创项目选题榜单》工作表 1，第 3、4 行'
    },
    'dachuang-2022-pdf': {
      label: '2022 年大学生创新训练计划项目结题验收答辩评审结果（学院官网 PDF）',
      url: 'https://zssom.sysu.edu.cn/sites/default/files/2022-12/2022%E5%B9%B4%E5%A4%A7%E5%AD%A6%E7%94%9F%E5%88%9B%E6%96%B0%E8%AE%AD%E7%BB%83%E8%AE%A1%E5%88%92%E9%A1%B9%E7%9B%AE%E5%8F%8A2021%E5%B9%B4%E5%BB%B6%E6%9C%9F%E9%A1%B9%E7%9B%AE%E7%BB%93%E9%A2%98%E9%AA%8C%E6%94%B6%E7%AD%94%E8%BE%A9%E8%AF%84%E5%AE%A1%E7%BB%93%E6%9E%9C.pdf'
    }
  },
  directions: {
    'chronic-pain-depression': {
      id: 'chronic-pain-depression',
      name: '慢性疼痛与抑郁共病',
      english: 'CHRONIC PAIN & DEPRESSION COMORBIDITY',
      discipline: '基础学科 / 生理学',
      subtitle: '从神经科学角度理解长时间的疼痛如何伴随情绪变化，以及哪些脑回路可能分别参与两类行为。',
      definition: '研究慢性疼痛状态下，大脑如何处理躯体痛觉与情绪反应，以及痛觉信号与抑郁样行为背后的神经环路机制。',
      intro: '为什么慢性疼痛患者常常同时出现情绪低落？传统上容易把情绪变化看作疼痛长期困扰后的心理反应，但神经科学从脑环路出发，进一步追问大脑中究竟是同一批通路同时驱动两类表现，还是存在各自独立或交叉调控的神经回路。',
      example: {
        title: '同一种神经损伤后，疼痛和情绪低落是同一条脑回路在起作用吗？',
        text: '如果在实验模型中同时观察到对刺激更敏感（疼痛行为）和主动行为减少（抑郁样行为），本科生初读文献时可以先拆开来看：同一个脑区里不同亚区投射到不同下游核团，可能各自对应一类行为表现。',
        steps: ['神经损伤模型', '丘脑室旁核分流 (aPVT / pPVT)', '分别调控疼痛与抑郁样行为'],
        caption: '对照阅读：《神经损伤后，疼痛与抑郁样行为如何发生？》（Advanced Science, 2024）'
      },
      questions: [
        {
          id: 'q-brain-changes',
          title: '慢性疼痛状态下，大脑对疼痛和情绪的处理发生了哪些变化？',
          term: '中枢敏化与痛情绪共病',
          boundary: '慢性疼痛不仅是外周损伤部位的信号持续传入，还涉及脊髓与脑内多个核团对信号加工方式的长期改变。',
          challenge: '疼痛感受与情绪体验在行为层面交织出现，需要借助动物行为学测评与神经环路工具加以区分。',
          approach: '在明确建模条件和行为学指标的前提下，结合分子生物学检测与多模态影像或环路追踪技术观察特定脑区变化。',
          evidence: '可对照往届大创课题《基于多模态fMRI数据探究导致大鼠慢性疼痛共患抑郁症的神经环路》与小胶质细胞-神经元交互作用相关课题理解不同切入尺度。',
          paperId: 'pain-depression-circuits'
        },
        {
          id: 'q-distinct-circuits',
          title: '疼痛行为和抑郁样行为由共同的神经环路驱动，还是分别涉及不同通路？',
          term: '神经环路特异性',
          boundary: '当疼痛与抑郁样行为在同一模型中共存时，需要检验两类行为背后是否共享同一条上下游投射。',
          challenge: '同一脑区内部常存在解剖位置相邻但投射目标不同的神经元亚群，笼统干预整个脑区难以区分各自贡献。',
          approach: '通过环路示踪与针对性调控，分别观察丘脑室旁核前区（aPVT）与后区（pPVT）向不同皮层下核团投射时对应的行为变化。',
          evidence: '2024 年发表于 Advanced Science 的工作在小鼠模型中观察到两条并行通路分别参与两类行为，但人体机制与临床用途仍需进一步验证。',
          paperId: 'pain-depression-circuits'
        }
      ],
      readingSteps: [
        {
          step: '1',
          type: '先建立问题直觉',
          name: '区分“疼痛行为”与“抑郁样行为”',
          description: '初读神经环路文章时，先把两类行为指标分开看，再理解研究者为什么关注共病模型中的不同脑区投射。',
          actionLabel: '阅读论文导读',
          href: '#/paper/pain-depression-circuits'
        },
        {
          step: '2',
          type: '对照本科生选题',
          name: '从往届大创课题看切入角度',
          description: '对比影像学（多模态 fMRI）与细胞分子机制（TNFα-NLRP3 / 小胶质细胞-神经元交互）两种不同实验视角。',
          actionLabel: '查看大创档案',
          href: '#/projects'
        },
        {
          step: '3',
          type: '联系学院研究',
          name: '了解导师方向与公开资料',
          description: '核对导师的研究方法（动物行为学、分子生物学、神经环路追踪）以及学院官网与公开报道。',
          actionLabel: '查看徐婷副教授档案',
          href: '#/teacher/xu-ting'
        }
      ],
      papers: ['pain-depression-circuits'],
      teachers: ['xu-ting'],
      projects: ['202210748', '202210680'],
      keywords: ['慢性疼痛', '抑郁共病', '神经科学', '脑科学', '慢痛', '神经环路', '基础医学', '生理学', 'PVT'],
      sources: ['xu-ting-profile', 'advs-2024-doi', 'zssom-news-10769', 'dachuang-2022-pdf']
    }
  },
  teachers: {
    'xu-ting': {
      id: 'xu-ting',
      name: '徐婷',
      monogram: '徐',
      englishName: 'Ting Xu',
      title: '副教授',
      role: '硕士生导师（学院档案）',
      department: '中山医学院 · 生理学教研室',
      email: 'xuting8@mail.sysu.edu.cn',
      officialUrl: 'https://zssom.sysu.edu.cn/teacher/xuting',
      summary: '关注慢性疼痛及痛相关情绪。档案汇集研究方向、代表论文和往届大创记录。',
      researchIntro: '研究慢性疼痛的外周与中枢机制，以及疼痛相关情绪的神经环路。公开资料列出的研究方法包括动物行为学、分子生物学和神经环路追踪。',
      methods: ['动物行为学', '分子生物学', '神经环路追踪'],
      mentoring: [
        { label: '本科生进组', value: '当期安排待确认', status: 'pending' },
        { label: '竞赛指导', value: '待确认', status: 'pending' },
        { label: '研究生招生', value: '当期名额待确认', status: 'pending' }
      ],
      contactTips: '如需咨询本科生进组、大创或研究生招生安排，建议提前阅读代表论文导读与大创题目，在邮件中简要说明年级、已修基础课程与感兴趣的问题方向。',
      directions: ['chronic-pain-depression'],
      papers: ['pain-depression-circuits'],
      projects: ['202210748'],
      keywords: ['徐婷', 'Ting Xu', 'Xuting', '中山医学院', '生理学教研室', '副教授', '慢性疼痛', '导师'],
      sources: ['xu-ting-profile', 'advs-2024-doi', 'zssom-news-10769', 'dachuang-2022-pdf']
    }
  },
  papers: {
    'pain-depression-circuits': {
      id: 'pain-depression-circuits',
      name: '神经损伤后，疼痛与抑郁样行为如何发生？',
      chineseTitle: '神经损伤后，疼痛与抑郁样行为如何发生？',
      originalTitle: 'Distinct Thalamo-Subcortical Circuits Underlie Painful Behavior and Depression-Like Behavior Following Nerve Injury',
      journal: 'Advanced Science',
      year: '2024',
      doi: '10.1002/advs.202401855',
      pmid: '38973158',
      doiUrl: 'https://doi.org/10.1002/advs.202401855',
      newsUrl: 'https://zssom.sysu.edu.cn/article/10769',
      summary: '研究在小鼠模型中发现，丘脑室旁核的前区和后区参与了不同的行为。后区通往腹外侧导水管周围灰质的环路参与疼痛行为，前区经伏隔核的环路则参与抑郁样行为。',
      digest: {
        problem: '神经损伤引起的慢性疼痛常伴随抑郁样情绪变化，需要厘清这两类行为是由单一共同环路驱动，还是由同一脑区内的不同神经通路分别介导。',
        approach: '在小鼠神经损伤模型中，结合神经环路追踪与行为学测试，分别考察丘脑室旁核（PVT）不同亚区及下游投射通路的作用。',
        findings: '丘脑室旁核的前区（aPVT）和后区（pPVT）参与了不同的行为：后区通往腹外侧导水管周围灰质（vlPAG）的环路参与疼痛行为，前区经伏隔核（NAc）的环路则参与抑郁样行为。',
        boundary: '论文观察的是小鼠模型中的疼痛行为与抑郁样行为，人体中的对应神经机制和临床转化用途仍需进一步验证。'
      },
      undergraduateGuide: '读这篇文章时，可以先把两种行为分开看。它们在同一疾病模型中出现，研究者却在同一个脑区找到分别对应它们的两条通路。先记住“前区→伏隔核（情绪/抑郁样行为）”与“后区→腹外侧导水管周围灰质（疼痛行为）”的对照结构，再去看具体实验工具如何验证因果关系。',
      circuits: {
        origin: '神经损伤模型（小鼠）',
        hub: '丘脑室旁核 (PVT)',
        tracks: [
          {
            id: 'pain',
            zone: 'PVT 后区 (pPVT)',
            target: '腹外侧导水管周围灰质 (vlPAG)',
            outcome: '参与疼痛行为',
            tone: 'teal'
          },
          {
            id: 'depression',
            zone: 'PVT 前区 (aPVT)',
            target: '伏隔核 (NAc)',
            outcome: '参与抑郁样行为',
            tone: 'violet'
          }
        ]
      },
      directions: ['chronic-pain-depression'],
      teachers: ['xu-ting'],
      keywords: ['Advanced Science', '2024', '10.1002/advs.202401855', '38973158', '神经环路', '慢性疼痛', '抑郁样行为', 'PVT', '丘脑室旁核', '伏隔核', '导水管周围灰质', '论文'],
      sources: ['advs-2024-doi', 'zssom-news-10769', 'xu-ting-profile']
    }
  },
  projects: [
    {
      id: '2027-topic-chen-tingjin',
      kind: 'topic',
      year: '2027',
      type: '创新训练项目',
      title: '深圳市人群肠道携带tet(X4)耐药基因的大肠埃希菌的分子流行病学调查',
      advisor: '陈庭金',
      unit: '中山大学附属第七医院',
      discipline: '医学微生物与感染',
      summary: '面向深圳社区开展细菌耐药监测，了解人群中的携带情况。',
      requirements: '榜单登记时仍有名额。',
      sourceId: 'dachuang-2027-topics',
      keywords: ['大创', '选题', '附属第七医院', '深圳', '耐药监测', '医学微生物']
    },
    {
      id: '2027-topic-xie-yuan',
      kind: 'topic',
      year: '2027',
      type: '创新训练项目',
      title: '胶质瘤异质性及微环境互作的多维组学解析',
      advisor: '谢源',
      unit: '中山大学肿瘤防治中心',
      discipline: '肿瘤学（血液系统除外）',
      summary: '整合多种组学数据，研究胶质瘤细胞的差异及其与周围细胞的相互作用。',
      requirements: '拟招 3–5 人，以大二、大三为主，可考虑大一，专业不限。',
      sourceId: 'dachuang-2027-topics',
      keywords: ['大创', '选题', '中山大学肿瘤防治中心', '神经外科', '脑肿瘤', '肿瘤学']
    },
    {
      id: '202210748',
      code: '202210748',
      year: '2022',
      level: '校级',
      result: '结题良好',
      title: '基于多模态fMRI数据探究导致大鼠慢性疼痛共患抑郁症的神经环路',
      advisor: '徐婷',
      advisorId: 'xu-ting',
      directionIds: ['chronic-pain-depression'],
      sourceId: 'dachuang-2022-pdf',
      keywords: ['2022', '202210748', '校级', '结题良好', '大创', '徐婷', 'fMRI', '多模态', '大鼠', '慢性疼痛', '抑郁症', '神经环路']
    },
    {
      id: '202210680',
      code: '202210680',
      year: '2022',
      level: '校级',
      result: '结题通过',
      title: 'TNFα-NLRP3促前扣带皮层小胶质细胞-神经元交互作用介导慢性痛和痛情绪反应的机制研究',
      advisor: '臧颖',
      advisorId: null,
      directionIds: ['chronic-pain-depression'],
      sourceId: 'dachuang-2022-pdf',
      keywords: ['2022', '202210680', '校级', '结题通过', '大创', '臧颖', 'TNFα-NLRP3', '前扣带皮层', '小胶质细胞', '神经元', '慢性痛', '痛情绪']
    }
  ],
  seedNotes: [
    {
      id: 'sample-pain-1',
      page: 'direction:chronic-pain-depression',
      type: 'question',
      author: '阅读示例',
      sample: true,
      date: '阅读示例',
      quote: '疼痛行为和抑郁样行为由共同的神经环路驱动，还是分别涉及不同通路？',
      text: '大创阶段如果只用动物行为学或公开 fMRI 数据，可以从哪里入手理解这两类行为的区别？',
      answer: '可以先对照论文《神经损伤后，疼痛与抑郁样行为如何发生？》区分两类行为指标，再对比 2022 年两项大创分别采用的多模态 fMRI 视角与细胞分子机制视角。',
      resolved: true
    },
    {
      id: 'sample-paper-1',
      page: 'paper:pain-depression-circuits',
      type: 'question',
      author: '阅读示例',
      sample: true,
      date: '阅读示例',
      quote: '论文观察的是小鼠的抑郁样行为，人体中的机制和临床用途仍需进一步验证。',
      text: '读这类动物神经环路论文时，为什么不能直接把“抑郁样行为”等同于临床抑郁症？',
      answer: '动物模型中的行为学测试反映的是特定诱发条件下的行为变化，与人类复杂的临床症状、主观体验和诊疗环境存在边界，需要严格区分实验结论与临床外推。',
      resolved: false
    }
  ]
};
