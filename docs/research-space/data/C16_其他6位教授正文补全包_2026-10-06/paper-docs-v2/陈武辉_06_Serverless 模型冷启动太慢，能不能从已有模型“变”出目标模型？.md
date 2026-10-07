# Serverless 模型冷启动太慢，能不能从已有模型“变”出目标模型？

> Optimus: Warming Serverless ML Inference via Inter-Function Model Transformation

**年份 / 刊会**：2024 / EuroSys 2024
**摘要来源**：https://www.research-collection.ethz.ch/entities/publication/a79284ac-0d9d-40e1-9cb0-ae310daa91bc
**证据等级**：B 高校机构库

## 01 摘要导读

> 摘要导读 · 未作全文评审

### 解决什么问题

Serverless机器学习推理中，冷启动的大量时间花在模型加载，导致请求延迟高。

### 作者怎么做

利用已有暖容器中的相似模型，通过模型变换而非完整加载来构造目标模型，并设计元算子和调度策略。

### 结论与适用边界

在论文测试的大量模型与负载上降低冷启动延迟；适用性依赖模型之间可变换关系和平台特征。

**整理依据**：依据公开摘要/作者公开稿/出版社或会议页面整理；不声称阅读全文。

## 02 原始资料与附件

- 摘要来源：https://www.research-collection.ethz.ch/entities/publication/a79284ac-0d9d-40e1-9cb0-ae310daa91bc
- 论文官网 / DOI：复用上方公开来源；如后续补到更直接的出版社、会议或作者页面，应更新为最权威来源。
- 代码 / PDF：仅在已有真实链接时显示，不补造。

## 03 关联的方向与老师

- 关联导师：陈武辉
- 研究方向：由现有 canonical Direction / PaperDirection 关系匹配；不得新建近义方向。
