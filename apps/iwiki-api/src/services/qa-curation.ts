// Public classification and curated guides from the user-provided 2026-10-09 QA package.
// Native questions, replies and access permissions remain the source of truth.
export const QA_CURATION = {
  "themes": [
    {
      "id": "campus",
      "name": "校园生活",
      "description": "宿舍、校园卡、吃饭与日常设施",
      "icon": "home"
    },
    {
      "id": "study",
      "name": "学业发展",
      "description": "选课、绩点、考试与升学准备",
      "icon": "book"
    },
    {
      "id": "services",
      "name": "办事与信息",
      "description": "常用入口、软件、奖助与校园服务",
      "icon": "file"
    },
    {
      "id": "travel",
      "name": "出行与周边",
      "description": "跨校区交通、返乡与周边生活",
      "icon": "bus"
    }
  ],
  "groups": [
    {
      "id": "repair",
      "theme": "campus",
      "name": "宿舍报修"
    },
    {
      "id": "dorm",
      "theme": "campus",
      "name": "宿舍与搬迁"
    },
    {
      "id": "card",
      "theme": "campus",
      "name": "校园卡与缴费"
    },
    {
      "id": "food",
      "theme": "campus",
      "name": "食堂与日常设施"
    },
    {
      "id": "library",
      "theme": "campus",
      "name": "自习与图书馆"
    },
    {
      "id": "sports",
      "theme": "campus",
      "name": "运动与场馆"
    },
    {
      "id": "course",
      "theme": "study",
      "name": "选课与课程"
    },
    {
      "id": "gpa",
      "theme": "study",
      "name": "成绩与绩点"
    },
    {
      "id": "exam",
      "theme": "study",
      "name": "考试与学籍"
    },
    {
      "id": "research",
      "theme": "study",
      "name": "科研与升学"
    },
    {
      "id": "career",
      "theme": "study",
      "name": "实习与求职"
    },
    {
      "id": "network",
      "theme": "services",
      "name": "校园网与软件"
    },
    {
      "id": "information",
      "theme": "services",
      "name": "校务信息与账号"
    },
    {
      "id": "visitor",
      "theme": "services",
      "name": "访客与证件"
    },
    {
      "id": "health",
      "theme": "services",
      "name": "就医与身心支持"
    },
    {
      "id": "funding",
      "theme": "services",
      "name": "奖助与勤工助学"
    },
    {
      "id": "community",
      "theme": "services",
      "name": "组织与志愿"
    },
    {
      "id": "transport",
      "theme": "travel",
      "name": "跨校区与出行"
    },
    {
      "id": "around",
      "theme": "travel",
      "name": "周边生活"
    }
  ],
  "guides": [
    {
      "id": "dorm-repair",
      "title": "宿舍的门、花洒或水电坏了，怎么报修？",
      "group": "repair",
      "theme": "campus",
      "sourceIds": [
        "13f184e9-f576-4ca3-be14-6f56e6afa367",
        "7550b97b-db41-4ac9-abb5-2c141e78ee3c"
      ],
      "summary": "两份历史回答都指向企业微信中的后勤报修入口；预约后记得安排宿舍成员配合。",
      "steps": [
        "企业微信 → 工作台 → 后勤服务报修系统。",
        "填写故障位置与具体情况，再按系统要求提交。",
        "维修人员到访时，安排宿舍成员配合。收费范围和入口名称请以当前系统为准。"
      ],
      "aliases": "报修 保修 花洒 水龙头 漏水 门锁 后勤 维修 宿舍坏了",
      "verified": false
    },
    {
      "id": "south-zhuhai",
      "title": "从南校去珠海校区，在哪查车、怎么买票？",
      "group": "transport",
      "theme": "travel",
      "sourceIds": [
        "1cfd9357-d1dc-4869-8ec8-a5ecfc714c5b",
        "343f3723-e087-4294-b9a5-a19a00d48304",
        "632352d3-c983-4a5f-bc79-280483a68e27",
        "78e75056-9714-469d-816f-8d6daaa6f7e7"
      ],
      "summary": "历史回答提到“岐关拱运巴士”与统一门户的班车信息。出发前核对目的地、班次、候车点和票价。",
      "steps": [
        "微信查找“岐关拱运巴士”，核对中大校园线路。",
        "按实际出发地、目的地和日期查询。",
        "其他校园的班车也可从中山大学统一门户查看；旧记录的票价与耗时不作为当前承诺。"
      ],
      "aliases": "中珠 珠海 跨校区 岐关 歧关 校巴 校车 巴士 南校 交通",
      "verified": false
    },
    {
      "id": "study-quiet",
      "title": "南校有哪些能安静自习的地方？",
      "group": "library",
      "theme": "campus",
      "sourceIds": [
        "1714ede8-90f7-49a9-b21d-0d4d7b8e28ae",
        "28db6535-a30a-494e-8921-e0086ab6ed01",
        "52c171e8-3ff6-4f66-91f6-f7706c4aab6f",
        "7607c64d-a420-4c18-9d04-dcc3d7781893"
      ],
      "summary": "已有经验覆盖图书馆和可用教室。可以先查当天开放的自习室，再决定去哪里。",
      "steps": [
        "企业微信 → 工作台 → 本科教务系统 → 自习室查询。",
        "按时间与地点查看可用教室。",
        "图书馆也是历史回答中的常见选择；关于伍舜德闭馆时间，记录存在不同说法，请查看当前公告。"
      ],
      "aliases": "自习 安静 复习 学习 地方 图书馆 座位",
      "verified": false
    },
    {
      "id": "study-talk",
      "title": "想和同学讨论或开组会，可以去哪？",
      "group": "library",
      "theme": "campus",
      "sourceIds": [
        "0d0a21b9-ea65-4748-b043-a4624ba97443",
        "47ebaa57-60d6-4c1d-ab7d-866b8605e698"
      ],
      "summary": "历史回答提供了有声自习室查询和一站式学生社区活动室预约两个方向。",
      "steps": [
        "企业微信 → 本科教务系统 → 自习室查询，查找有声自习室。",
        "企业微信 → 大学服务中心 → 全部服务，查找“一站式”学生社区活动室预约。",
        "核对场地的预约条件、可用时段及讨论要求。"
      ],
      "aliases": "讨论 小组 组会 开会 有声 会议 室 预约",
      "verified": false
    },
    {
      "id": "gpa-types",
      "title": "课程绩点、学年绩点和学业绩点怎么区分？",
      "group": "gpa",
      "theme": "study",
      "sourceIds": [
        "18976ef4-07ff-4c91-84bb-6a6f800f686c",
        "1f73c82e-7135-4de7-922c-d4b1617fd6e4",
        "6f0ada46-c0ef-499f-b818-d29199e5728b",
        "7cb35aab-c5dc-40d8-abf5-b5d91888eb4a"
      ],
      "summary": "先分清单门课程的绩点、不同时间范围的平均绩点，以及不同评选用途的统计口径。",
      "steps": [
        "课程学分绩点数：课程学分 × 课程绩点；平均绩点按学分加权。",
        "历史回答区分了学年、学业及保研用途的绩点，纳入课程的范围并不完全相同。",
        "在教务系统查看成绩与说明；涉及排名、奖学金和保研时，以对应学院当年的口径为准。"
      ],
      "aliases": "绩点 GPA 分数 成绩 平均 加权 学年 学业 保研 排名",
      "verified": false
    },
    {
      "id": "campus-network",
      "title": "校园网、有线网和校外 VPN 怎么找？",
      "group": "network",
      "theme": "services",
      "sourceIds": [
        "0ae1aec6-d5e6-4430-b301-caa500440d4f",
        "1941750a-f585-4710-a653-0ce95c0cf007",
        "299f559e-0bd0-4a53-96f5-ffe033372328",
        "61daa0ab-c5ff-4728-a6a1-2ba1469719b8"
      ],
      "summary": "把宿舍有线连接、无线校园网、校外访问和假期暂停分开查，先找到符合你场景的原始回答。",
      "steps": [
        "宿舍网口与无线网络的接入方式不同，按设备和场景查看对应来源。",
        "校外访问可查看历史记录中的 VPN 指引。",
        "网络缴费与暂停信息可在校园网服务入口查询，当前设置和暂停条件需确认。"
      ],
      "aliases": "校园网 宽带 网络 wifi 无线 有线 连接 断网 VPN 校外 认证",
      "verified": false
    },
    {
      "id": "licensed-software",
      "title": "Office、PDF 编辑器等正版软件去哪找？",
      "group": "network",
      "theme": "services",
      "sourceIds": [
        "04f3669f-487e-4360-b5df-e6c6fab353a8",
        "0bd79550-e11f-4200-9547-ef18f7bb4698",
        "1a9287f1-304e-492b-9975-edb7b5db7c46",
        "6a4415e5-aa24-4334-b548-0464e443c514"
      ],
      "summary": "多条历史回答提到学校的软件与云服务，可先查自己需要的软件是否仍在授权范围内。",
      "steps": [
        "从学校网络与信息服务相关入口进入“软件及云服务”。",
        "使用校内身份登录，查找所需软件及安装、激活说明。",
        "软件品类和授权期限可能调整，请以当前服务页为准。"
      ],
      "aliases": "软件 正版 Office Adobe PDF 福昕 WPS Windows PPT 模板",
      "verified": false
    },
    {
      "id": "visitor-entry",
      "title": "亲友来学校参观，怎么预约入校？",
      "group": "visitor",
      "theme": "services",
      "sourceIds": [
        "0bccff17-d4fd-418c-bc4c-dc0650c2ccc7",
        "507f3a0a-4da6-4b08-aa4b-4a93268de808"
      ],
      "summary": "历史回答提到企业微信中的“逸码通行”预约；入校与进入宿舍是不同的管理场景。",
      "steps": [
        "企业微信 → 工作台 → 逸码通行，查看访客预约。",
        "按要求提前申请并等待审批，核对预约校门。",
        "宿舍探访另有管理要求，请向宿舍管理人员确认。"
      ],
      "aliases": "亲友 亲朋 家长 访客 参观 进校 入校 预约",
      "verified": false
    },
    {
      "id": "sports-points",
      "title": "体育积分怎么查、有哪些获取渠道？",
      "group": "sports",
      "theme": "campus",
      "sourceIds": [
        "34fb5b0c-c622-4323-8106-69e1b1ef592e",
        "4cba1ee4-2d86-4ecf-9f48-3e59c639c87f",
        "51b3d80c-7f4c-47f8-b31e-ddd4a21783c9",
        "3db3d35f-3546-4e2f-9666-0a637687b05b"
      ],
      "summary": "查询入口与获取方式分开看：先了解自己已有的积分，再查看本学期可参加的活动。",
      "steps": [
        "企业微信 → 工作台 → 体测查询 → 课外积分。",
        "历史记录提到长跑月、定向越野和部分体育活动。",
        "活动积分、奖励门槛和认定方式按本学期通知确认。"
      ],
      "aliases": "体育 积分 体育章 长跑 越野 查询 体测",
      "verified": false
    },
    {
      "id": "delivery-address",
      "title": "南校和珠海的快递地址怎么填？",
      "group": "dorm",
      "theme": "campus",
      "sourceIds": [
        "5257551d-66d9-4322-b2ab-47e4218e4cfb"
      ],
      "summary": "已有回答分别给出南校与珠海校区的地址线索，取件位置也要按校区确认。",
      "steps": [
        "打开原始回答，选择实际所在校区的地址。",
        "寄件前核对宿舍、校内收件点和快递公司的要求。",
        "不同快递可能在不同取件区，请以物流通知为准。"
      ],
      "aliases": "快递 地址 取件 包裹 京东 顺丰 邮寄 新生",
      "verified": false
    },
    {
      "id": "campus-card",
      "title": "实体校园卡和手机逸仙卡，余额互通吗？",
      "group": "card",
      "theme": "campus",
      "sourceIds": [
        "00de70f9-674c-4265-9f26-2204d52c97bb",
        "1c5f46b4-5749-4c08-a017-9f195c5f431d",
        "6453abd2-6409-4385-a73f-7e57a1fc76f9",
        "6d56c543-2756-42b3-a8c5-61beb6c71f69"
      ],
      "summary": "历史回答区分了实体卡余额、手机支付与不同消费入口，充值前先确认实际扣款方式。",
      "steps": [
        "查看所用的是实体卡、虚拟卡还是手机支付入口。",
        "历史回答指出部分手机支付会从绑定支付账户扣款，并不等于实体卡余额。",
        "充值、补登和扣费方式以当前校园卡页面提示为准。"
      ],
      "aliases": "校园卡 逸仙卡 虚拟卡 实体卡 余额 充值 扣费",
      "verified": false
    },
    {
      "id": "student-jobs",
      "title": "想找勤工助学岗位，可以从哪里开始？",
      "group": "funding",
      "theme": "services",
      "sourceIds": [
        "315547e8-914d-4e08-9fb7-c0fc023262a4",
        "45bd2799-62ff-410c-a963-801a6f478169",
        "57038bea-2787-48ba-be6b-176418a6f323",
        "6518d424-86c7-41d4-88bd-176e52f56b13"
      ],
      "summary": "几条经验都提到学工系统、学院通知和辅导员转发的招聘信息，可先从这些校内渠道查找。",
      "steps": [
        "查看企业微信、学工系统中的学生助理或勤工助学信息。",
        "留意学院及辅导员发布的岗位通知。",
        "申请前核对工作内容、时间、条件与报酬，以具体招聘公告为准。"
      ],
      "aliases": "勤工 助学 学生助理 兼职 岗位 工作 招聘",
      "verified": false
    }
  ],
  "scenes": [
    {
      "id": "fresh",
      "name": "刚到学校",
      "hint": "宿舍 · 校园卡 · 快递",
      "guides": [
        "delivery-address",
        "campus-card",
        "campus-network",
        "visitor-entry"
      ],
      "groups": [
        "dorm",
        "card",
        "visitor"
      ]
    },
    {
      "id": "learn",
      "name": "找个地方学习",
      "hint": "自习 · 小组讨论 · 图书馆",
      "guides": [
        "study-quiet",
        "study-talk"
      ],
      "groups": [
        "library"
      ]
    },
    {
      "id": "digital",
      "name": "连网与软件",
      "hint": "校园网 · VPN · 正版软件",
      "guides": [
        "campus-network",
        "licensed-software"
      ],
      "groups": [
        "network"
      ]
    },
    {
      "id": "semester",
      "name": "安排好这一学期",
      "hint": "选课 · 绩点 · 体育积分",
      "guides": [
        "gpa-types",
        "sports-points"
      ],
      "groups": [
        "course",
        "gpa",
        "exam",
        "sports"
      ]
    }
  ],
  "records": [
    {
      "id": "00694337-b88a-4945-ae38-30231ba875e0",
      "theme": "study",
      "group": "gpa"
    },
    {
      "id": "00de70f9-674c-4265-9f26-2204d52c97bb",
      "theme": "campus",
      "group": "card"
    },
    {
      "id": "0116afe7-3eac-45c2-997f-a5f76b26ed09",
      "theme": "services",
      "group": "network"
    },
    {
      "id": "03379c5f-060e-4f04-ae12-aaf4ad3f599a",
      "theme": "services",
      "group": "information"
    },
    {
      "id": "03b599e1-238f-40f7-ac98-51c789ac4982",
      "theme": "travel",
      "group": "around"
    },
    {
      "id": "04929fe8-444e-4f58-88ad-351f2a04c5b1",
      "theme": "services",
      "group": "health"
    },
    {
      "id": "04f3669f-487e-4360-b5df-e6c6fab353a8",
      "theme": "services",
      "group": "network"
    },
    {
      "id": "04f4c593-898c-4fe1-8917-c0a8572ff36c",
      "theme": "study",
      "group": "exam"
    },
    {
      "id": "05814e4c-dc73-4dc8-997f-6cc66a626c8f",
      "theme": "campus",
      "group": "dorm"
    },
    {
      "id": "07839989-b868-494d-acd1-4e540320fa2c",
      "theme": "services",
      "group": "funding"
    },
    {
      "id": "0a76d17a-7a0d-4427-9911-32f8c50eda10",
      "theme": "services",
      "group": "information"
    },
    {
      "id": "0ae1aec6-d5e6-4430-b301-caa500440d4f",
      "theme": "services",
      "group": "network"
    },
    {
      "id": "0bccff17-d4fd-418c-bc4c-dc0650c2ccc7",
      "theme": "services",
      "group": "visitor"
    },
    {
      "id": "0bd79550-e11f-4200-9547-ef18f7bb4698",
      "theme": "services",
      "group": "network"
    },
    {
      "id": "0d0a21b9-ea65-4748-b043-a4624ba97443",
      "theme": "campus",
      "group": "library"
    },
    {
      "id": "0dd0022a-e69f-4c06-81d9-c5051cba55ae",
      "theme": "study",
      "group": "course"
    },
    {
      "id": "1067bf40-512e-48e0-b13e-10a5d0a8ab00",
      "theme": "campus",
      "group": "food"
    },
    {
      "id": "1192c6c3-fe20-4032-8215-3f68e4e90e72",
      "theme": "travel",
      "group": "transport"
    },
    {
      "id": "11b259ff-84b7-4f2d-a76f-1d1091a3c085",
      "theme": "campus",
      "group": "repair"
    },
    {
      "id": "11bd91d9-d6e4-4727-aa35-f661a9dae6a9",
      "theme": "campus",
      "group": "food"
    },
    {
      "id": "11f42c73-c331-4485-b201-388cdf10a8bd",
      "theme": "study",
      "group": "research"
    },
    {
      "id": "12935dc0-a4da-4c4f-902d-75d7225b67d2",
      "theme": "study",
      "group": "career"
    },
    {
      "id": "12cc3527-54b3-432e-8eea-d64428659673",
      "theme": "campus",
      "group": "dorm"
    },
    {
      "id": "13f184e9-f576-4ca3-be14-6f56e6afa367",
      "theme": "campus",
      "group": "repair"
    },
    {
      "id": "145ed1c0-202a-4194-b14b-022010d1491d",
      "theme": "study",
      "group": "course"
    },
    {
      "id": "14a7b9d5-4de1-434e-9228-18a9293aebc0",
      "theme": "study",
      "group": "exam"
    },
    {
      "id": "14bc025d-f782-4e7c-93b6-7a1bddeb5822",
      "theme": "services",
      "group": "community"
    },
    {
      "id": "14f2fdcb-0e04-4cf5-8d45-04b5f5c60506",
      "theme": "services",
      "group": "network"
    },
    {
      "id": "1560a998-104d-42f3-8fe3-a92ec743226e",
      "theme": "study",
      "group": "course"
    },
    {
      "id": "15a1fb7a-112e-44f4-b161-8e318877535e",
      "theme": "study",
      "group": "course"
    },
    {
      "id": "15f06d88-a9d0-4e99-9442-d63975cb7f13",
      "theme": "study",
      "group": "course"
    },
    {
      "id": "1714ede8-90f7-49a9-b21d-0d4d7b8e28ae",
      "theme": "campus",
      "group": "library"
    },
    {
      "id": "18976ef4-07ff-4c91-84bb-6a6f800f686c",
      "theme": "study",
      "group": "gpa"
    },
    {
      "id": "1941750a-f585-4710-a653-0ce95c0cf007",
      "theme": "services",
      "group": "network"
    },
    {
      "id": "198441b5-802d-471e-b994-81bde276a247",
      "theme": "study",
      "group": "research"
    },
    {
      "id": "1a215aba-21e5-4db9-a667-8740637925d4",
      "theme": "study",
      "group": "course"
    },
    {
      "id": "1a9287f1-304e-492b-9975-edb7b5db7c46",
      "theme": "services",
      "group": "network"
    },
    {
      "id": "1adf4680-b172-4605-bb00-9eb9d4ef1053",
      "theme": "services",
      "group": "community"
    },
    {
      "id": "1bc8ab12-adf4-4309-ad47-f542978d9b5b",
      "theme": "services",
      "group": "visitor"
    },
    {
      "id": "1c5f46b4-5749-4c08-a017-9f195c5f431d",
      "theme": "campus",
      "group": "card"
    },
    {
      "id": "1cfd9357-d1dc-4869-8ec8-a5ecfc714c5b",
      "theme": "travel",
      "group": "transport"
    },
    {
      "id": "1da68c4f-ef4d-4b69-b458-93bf2a239f3b",
      "theme": "study",
      "group": "exam"
    },
    {
      "id": "1e9e7695-9783-42b7-a218-c2863b308393",
      "theme": "campus",
      "group": "food"
    },
    {
      "id": "1ee51471-c247-4dca-8afb-cb74e1cf20f7",
      "theme": "services",
      "group": "information"
    },
    {
      "id": "1f73c82e-7135-4de7-922c-d4b1617fd6e4",
      "theme": "study",
      "group": "gpa"
    },
    {
      "id": "1f8d58bb-8c93-4247-b430-2d17f373c91e",
      "theme": "campus",
      "group": "library"
    },
    {
      "id": "1f9dedea-e597-492d-bb7d-0a4f78847184",
      "theme": "campus",
      "group": "library"
    },
    {
      "id": "20be09ff-a05b-4944-b1f3-0baacdbbd7ec",
      "theme": "services",
      "group": "community"
    },
    {
      "id": "2195fcb6-26f6-4ede-969d-45d70084c386",
      "theme": "services",
      "group": "health"
    },
    {
      "id": "2317ce76-e70b-482c-968f-0c03ee6de1dc",
      "theme": "campus",
      "group": "sports"
    },
    {
      "id": "2363ce17-f6d4-4565-8227-ea91a9337d6e",
      "theme": "campus",
      "group": "dorm"
    },
    {
      "id": "252cd66f-c46f-420f-ab0b-6ebac1f00373",
      "theme": "services",
      "group": "visitor"
    },
    {
      "id": "253f6ef2-d0a7-4a0b-83dd-d2b71cae7c05",
      "theme": "services",
      "group": "community"
    },
    {
      "id": "25483e19-858b-4013-bd38-27bbf3661a99",
      "theme": "travel",
      "group": "around"
    },
    {
      "id": "262bad95-f84c-4d2a-bf84-675cd71daa3f",
      "theme": "campus",
      "group": "library"
    },
    {
      "id": "264cfbc3-7cc1-4783-bd7a-3cf50ee32f5f",
      "theme": "campus",
      "group": "dorm"
    },
    {
      "id": "280c3ebf-5c58-4680-85b7-e7801bb6d9ef",
      "theme": "study",
      "group": "research"
    },
    {
      "id": "28db6535-a30a-494e-8921-e0086ab6ed01",
      "theme": "campus",
      "group": "library"
    },
    {
      "id": "299f559e-0bd0-4a53-96f5-ffe033372328",
      "theme": "services",
      "group": "network"
    },
    {
      "id": "2a993a0e-ccf9-47c4-a706-81728431ad32",
      "theme": "services",
      "group": "network"
    },
    {
      "id": "2b386331-b7af-492a-8c5b-134cc251175a",
      "theme": "study",
      "group": "course"
    },
    {
      "id": "2d6b3d8c-ab7a-4f02-96a0-ac3847cb5f73",
      "theme": "campus",
      "group": "food"
    },
    {
      "id": "3126240a-e267-4968-9962-f7e2bb3a2117",
      "theme": "study",
      "group": "course"
    },
    {
      "id": "315547e8-914d-4e08-9fb7-c0fc023262a4",
      "theme": "services",
      "group": "funding"
    },
    {
      "id": "31c01950-6b0a-4288-817f-55b4c58ab5cc",
      "theme": "travel",
      "group": "transport"
    },
    {
      "id": "343f3723-e087-4294-b9a5-a19a00d48304",
      "theme": "travel",
      "group": "transport"
    },
    {
      "id": "346514e1-045b-4e31-8e7d-22b6cbae3fed",
      "theme": "study",
      "group": "exam"
    },
    {
      "id": "34fb5b0c-c622-4323-8106-69e1b1ef592e",
      "theme": "campus",
      "group": "sports"
    },
    {
      "id": "356b54b4-ebcc-4407-9cad-e66376d614e0",
      "theme": "services",
      "group": "information"
    },
    {
      "id": "35970b6a-50c1-4a2a-8213-c7b77ce10ce2",
      "theme": "services",
      "group": "community"
    },
    {
      "id": "35a968da-4697-4210-9984-2285912dc5bb",
      "theme": "services",
      "group": "community"
    },
    {
      "id": "360bfe24-2aac-4fb4-ac47-3e61576df8c7",
      "theme": "study",
      "group": "exam"
    },
    {
      "id": "36f9b4c3-2f8b-4b27-a282-0b9266c311dc",
      "theme": "campus",
      "group": "dorm"
    },
    {
      "id": "37059bb6-83bc-4a6d-abfa-d4606a9d2266",
      "theme": "study",
      "group": "course"
    },
    {
      "id": "371533f8-7da2-4635-be75-fc6177b507b6",
      "theme": "services",
      "group": "community"
    },
    {
      "id": "381b7a39-40c0-442b-88ea-c096ec62e7de",
      "theme": "services",
      "group": "community"
    },
    {
      "id": "395dfb26-949e-45b7-8234-dbff5380fc5e",
      "theme": "study",
      "group": "course"
    },
    {
      "id": "3b8c630b-58d7-4053-b70b-6fb50153461a",
      "theme": "services",
      "group": "community"
    },
    {
      "id": "3c410599-b365-4995-acfc-758e02205355",
      "theme": "study",
      "group": "research"
    },
    {
      "id": "3d7f09df-c20e-4cdb-85cd-6264a120ef41",
      "theme": "services",
      "group": "information"
    },
    {
      "id": "3db3d35f-3546-4e2f-9666-0a637687b05b",
      "theme": "campus",
      "group": "sports"
    },
    {
      "id": "3deb352b-01a1-40f7-8fe1-145c24ccb26c",
      "theme": "campus",
      "group": "card"
    },
    {
      "id": "410afbf8-e262-4be4-9dd0-bdd8779312ee",
      "theme": "study",
      "group": "exam"
    },
    {
      "id": "4150e2b6-59ca-4d05-8ba0-7e9d2647bb9d",
      "theme": "study",
      "group": "course"
    },
    {
      "id": "419e13e3-5400-4510-84e3-17d4c1a8fa37",
      "theme": "study",
      "group": "course"
    },
    {
      "id": "43276c9f-47e9-480a-9a6d-6641121a6e4c",
      "theme": "travel",
      "group": "transport"
    },
    {
      "id": "4378f0df-49c3-4935-8f62-aa1ef554f4ab",
      "theme": "campus",
      "group": "dorm"
    },
    {
      "id": "45bd2799-62ff-410c-a963-801a6f478169",
      "theme": "services",
      "group": "funding"
    },
    {
      "id": "45fde849-6304-467b-8dd7-6f6f1e0768ce",
      "theme": "campus",
      "group": "sports"
    },
    {
      "id": "462f15ad-d808-46b1-a343-7b4a7ad46073",
      "theme": "campus",
      "group": "food"
    },
    {
      "id": "464cdb69-b7aa-4918-b083-d24e4aae5ba1",
      "theme": "study",
      "group": "research"
    },
    {
      "id": "468e9966-96eb-4c0a-8ea6-3945226539d6",
      "theme": "travel",
      "group": "around"
    },
    {
      "id": "470d6178-4c53-4206-940a-fde464894f34",
      "theme": "study",
      "group": "career"
    },
    {
      "id": "47919466-8804-45f8-88e4-dd0eaa40d74e",
      "theme": "campus",
      "group": "food"
    },
    {
      "id": "47ebaa57-60d6-4c1d-ab7d-866b8605e698",
      "theme": "campus",
      "group": "library"
    },
    {
      "id": "4871e732-5b77-43ee-b486-9fdfff1c380a",
      "theme": "study",
      "group": "research"
    },
    {
      "id": "488f36dc-6090-467e-92e0-f8ea1f6fec3c",
      "theme": "travel",
      "group": "transport"
    },
    {
      "id": "49352da4-613e-47ad-bd2d-383568e1e5c9",
      "theme": "campus",
      "group": "food"
    },
    {
      "id": "49cc7d59-da58-41e1-9f10-b13ffc6a28f0",
      "theme": "campus",
      "group": "food"
    },
    {
      "id": "4a3cd7a6-fc0e-44d2-bfc3-14cc312e1b6b",
      "theme": "campus",
      "group": "sports"
    },
    {
      "id": "4c1f6b8b-938e-423c-8286-bd822fd2bd38",
      "theme": "campus",
      "group": "dorm"
    },
    {
      "id": "4cba1ee4-2d86-4ecf-9f48-3e59c639c87f",
      "theme": "campus",
      "group": "sports"
    },
    {
      "id": "4d3da601-1ded-4ad2-b63b-c4c106982096",
      "theme": "services",
      "group": "information"
    },
    {
      "id": "4ddd96de-c556-44d3-bab6-1d33c734c6d6",
      "theme": "travel",
      "group": "around"
    },
    {
      "id": "4edb6b42-4b1d-418c-8b28-6bebe9db4797",
      "theme": "study",
      "group": "exam"
    },
    {
      "id": "4fa2f151-259f-4502-9a64-465a64be9274",
      "theme": "campus",
      "group": "sports"
    },
    {
      "id": "4fa96e33-c418-46cc-ba36-f9395e914354",
      "theme": "services",
      "group": "community"
    },
    {
      "id": "505cfa77-5fb1-4689-9b09-8bf236065617",
      "theme": "services",
      "group": "visitor"
    },
    {
      "id": "5072f480-1bfb-4d71-89bc-96038c209af2",
      "theme": "services",
      "group": "funding"
    },
    {
      "id": "507f3a0a-4da6-4b08-aa4b-4a93268de808",
      "theme": "campus",
      "group": "dorm"
    },
    {
      "id": "512f730c-e7a2-4d78-8869-5dc22a02a4c4",
      "theme": "study",
      "group": "research"
    },
    {
      "id": "51b3d80c-7f4c-47f8-b31e-ddd4a21783c9",
      "theme": "campus",
      "group": "sports"
    },
    {
      "id": "51f65dd1-eeff-49c7-9469-aa415053a268",
      "theme": "study",
      "group": "course"
    },
    {
      "id": "5257551d-66d9-4322-b2ab-47e4218e4cfb",
      "theme": "campus",
      "group": "dorm"
    },
    {
      "id": "52c171e8-3ff6-4f66-91f6-f7706c4aab6f",
      "theme": "campus",
      "group": "library"
    },
    {
      "id": "52f90bc6-463b-40ab-8c56-b05177a643d7",
      "theme": "campus",
      "group": "food"
    },
    {
      "id": "532d6064-98e8-4fca-b34f-47539a81a5ce",
      "theme": "campus",
      "group": "food"
    },
    {
      "id": "54a05c7d-b7e8-4b38-8a31-b9fe9a613621",
      "theme": "services",
      "group": "community"
    },
    {
      "id": "557a1be4-10f0-49f9-b439-acf151949f31",
      "theme": "campus",
      "group": "library"
    },
    {
      "id": "57038bea-2787-48ba-be6b-176418a6f323",
      "theme": "services",
      "group": "funding"
    },
    {
      "id": "5811e7b3-d181-44a2-9b75-40f03745d82b",
      "theme": "services",
      "group": "information"
    },
    {
      "id": "58b92fe1-55bf-4c4f-95e1-6c7a49fea4a5",
      "theme": "campus",
      "group": "dorm"
    },
    {
      "id": "58f2df5f-7466-4db6-a6a0-e2d1d5851ca4",
      "theme": "campus",
      "group": "dorm"
    },
    {
      "id": "59ada367-854e-494e-b0a8-18325b6f53c4",
      "theme": "services",
      "group": "visitor"
    },
    {
      "id": "59f6fb05-af2a-40bc-a375-822573ee1b70",
      "theme": "study",
      "group": "exam"
    },
    {
      "id": "5bd3d23f-35aa-4c4e-adca-7a5923726053",
      "theme": "campus",
      "group": "dorm"
    },
    {
      "id": "5c41dece-ba5d-4d2d-9f52-f1fd494f80a7",
      "theme": "campus",
      "group": "food"
    },
    {
      "id": "5de76f0c-56d4-45b7-ba04-a51bdd9f9728",
      "theme": "study",
      "group": "research"
    },
    {
      "id": "5e961925-3f3b-4884-bf10-529749ab8680",
      "theme": "campus",
      "group": "dorm"
    },
    {
      "id": "5ef9d9a6-a5f6-4f13-a293-20f2cd0ef615",
      "theme": "study",
      "group": "course"
    },
    {
      "id": "5f8d6232-5957-415f-886f-c26478b05184",
      "theme": "study",
      "group": "research"
    },
    {
      "id": "60650fd3-2439-4de9-8b05-f691a410ec3b",
      "theme": "campus",
      "group": "dorm"
    },
    {
      "id": "6095a920-97a0-4472-8d6d-69f6c58614b7",
      "theme": "travel",
      "group": "around"
    },
    {
      "id": "61daa0ab-c5ff-4728-a6a1-2ba1469719b8",
      "theme": "services",
      "group": "network"
    },
    {
      "id": "6242ee24-5cb5-41b0-8b89-e510b1feb31a",
      "theme": "study",
      "group": "gpa"
    },
    {
      "id": "632352d3-c983-4a5f-bc79-280483a68e27",
      "theme": "travel",
      "group": "transport"
    },
    {
      "id": "6453abd2-6409-4385-a73f-7e57a1fc76f9",
      "theme": "campus",
      "group": "card"
    },
    {
      "id": "6518d424-86c7-41d4-88bd-176e52f56b13",
      "theme": "services",
      "group": "funding"
    },
    {
      "id": "68dfabec-ea56-4290-a686-a39fa744f721",
      "theme": "services",
      "group": "community"
    },
    {
      "id": "69083757-cd8e-40de-9d0c-880c86d42d26",
      "theme": "services",
      "group": "health"
    },
    {
      "id": "6a4415e5-aa24-4334-b548-0464e443c514",
      "theme": "services",
      "group": "network"
    },
    {
      "id": "6a4d8b28-9683-4289-94bb-e4d02581e132",
      "theme": "services",
      "group": "health"
    },
    {
      "id": "6aa753d7-6b66-4f41-b2aa-c86668095a61",
      "theme": "services",
      "group": "community"
    },
    {
      "id": "6ab4f3ee-f3bf-4b20-b4c7-bc2adf91c834",
      "theme": "study",
      "group": "exam"
    },
    {
      "id": "6b210198-abcd-4a98-9347-25b3ca173722",
      "theme": "services",
      "group": "funding"
    },
    {
      "id": "6ba09be7-0569-4cd3-a209-b79c48a1032f",
      "theme": "campus",
      "group": "food"
    },
    {
      "id": "6bd2a5e6-8af6-4e58-aa89-d25ea31b0919",
      "theme": "study",
      "group": "course"
    },
    {
      "id": "6c0c4dbc-8364-4d5d-88cb-505e61fdfcff",
      "theme": "campus",
      "group": "sports"
    },
    {
      "id": "6c7b96a8-2f65-48e8-bed5-9f2c2cab8aa5",
      "theme": "services",
      "group": "information"
    },
    {
      "id": "6ca1f516-9e3f-4918-97aa-74f1975beb9f",
      "theme": "campus",
      "group": "dorm"
    },
    {
      "id": "6cb22261-d621-4464-90ce-5988735e7b14",
      "theme": "travel",
      "group": "transport"
    },
    {
      "id": "6cef10e6-7623-404b-8db8-6efff645814b",
      "theme": "study",
      "group": "gpa"
    },
    {
      "id": "6d3b703e-d2bc-4b0b-9d53-93644c7d28df",
      "theme": "study",
      "group": "research"
    },
    {
      "id": "6d56c543-2756-42b3-a8c5-61beb6c71f69",
      "theme": "campus",
      "group": "card"
    },
    {
      "id": "6e54c61a-1e47-4665-a75b-133b24d1e8a3",
      "theme": "study",
      "group": "exam"
    },
    {
      "id": "6f0ada46-c0ef-499f-b818-d29199e5728b",
      "theme": "study",
      "group": "gpa"
    },
    {
      "id": "6fd09cf4-f3a9-41b8-a625-22e61c272b8d",
      "theme": "services",
      "group": "health"
    },
    {
      "id": "7118a598-7e76-40bf-937f-98b9000222f1",
      "theme": "campus",
      "group": "library"
    },
    {
      "id": "71e7f5a3-545a-4421-9dc1-0aee66b184e9",
      "theme": "services",
      "group": "funding"
    },
    {
      "id": "72902268-b66c-4ee1-b5df-86b61ae337eb",
      "theme": "campus",
      "group": "sports"
    },
    {
      "id": "72a5a183-be7b-4682-8c77-762eaf48f382",
      "theme": "campus",
      "group": "dorm"
    },
    {
      "id": "739958c1-2e63-425e-86e3-544c6509e121",
      "theme": "campus",
      "group": "sports"
    },
    {
      "id": "74739e61-6422-40c9-a15e-3beb80025908",
      "theme": "study",
      "group": "course"
    },
    {
      "id": "748470f1-eae8-4fd5-ab3b-9ec837b90987",
      "theme": "campus",
      "group": "dorm"
    },
    {
      "id": "748b2683-7195-48a3-ab4c-04c87955e726",
      "theme": "study",
      "group": "course"
    },
    {
      "id": "7550b97b-db41-4ac9-abb5-2c141e78ee3c",
      "theme": "campus",
      "group": "repair"
    },
    {
      "id": "7607c64d-a420-4c18-9d04-dcc3d7781893",
      "theme": "campus",
      "group": "library"
    },
    {
      "id": "7610800d-eb09-4e53-a10a-606392bf1077",
      "theme": "campus",
      "group": "dorm"
    },
    {
      "id": "768e02a3-6f9b-4793-b69d-42b811203030",
      "theme": "study",
      "group": "course"
    },
    {
      "id": "769fcdad-b5ce-4d7a-8fb5-b56969b27420",
      "theme": "travel",
      "group": "around"
    },
    {
      "id": "782b0b4e-e951-48f7-9bf2-d3ce17a5996b",
      "theme": "travel",
      "group": "transport"
    },
    {
      "id": "78e75056-9714-469d-816f-8d6daaa6f7e7",
      "theme": "travel",
      "group": "transport"
    },
    {
      "id": "79ae0125-ead6-461c-8df5-06256562e8f2",
      "theme": "services",
      "group": "information"
    },
    {
      "id": "7cb35aab-c5dc-40d8-abf5-b5d91888eb4a",
      "theme": "study",
      "group": "gpa"
    },
    {
      "id": "7e0688af-fdf6-4523-b9ac-0a6117a5ecb7",
      "theme": "campus",
      "group": "card"
    },
    {
      "id": "7e2e1e6a-92d8-4550-b1d2-1338c2fc743b",
      "theme": "campus",
      "group": "food"
    },
    {
      "id": "7f0c8756-4e25-4d57-b55a-d9faf638c4a8",
      "theme": "campus",
      "group": "food"
    },
    {
      "id": "804929e0-527a-4e05-a099-635b9c4c5132",
      "theme": "campus",
      "group": "dorm"
    },
    {
      "id": "816a9436-f3bd-483c-9bc8-23079fa8cf61",
      "theme": "travel",
      "group": "around"
    },
    {
      "id": "8191858c-853c-4fc3-af23-1b4946d63c11",
      "theme": "travel",
      "group": "around"
    },
    {
      "id": "832092b9-331b-4fbd-b509-87926758f955",
      "theme": "campus",
      "group": "dorm"
    },
    {
      "id": "85d51181-a38c-4104-906f-574f8decde9f",
      "theme": "study",
      "group": "course"
    },
    {
      "id": "87ebe0f1-5442-4e97-aa01-5e0a19027da2",
      "theme": "services",
      "group": "community"
    }
  ]
} as const;
