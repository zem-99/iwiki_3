# MoE 模型放到边缘设备上，怎样提前知道下一层要用哪些专家？

> Fate: Fast Edge Inference of Mixture-of-Experts Models via Cross-Layer Gate

**年份 / 刊会**：2026 / WWW 2026
**摘要来源**：https://researchportal.hkust.edu.hk/en/publications/fate-fast-edge-inference-of-mixture-of-experts-models-via-cross-l/
**证据等级**：A 高校研究门户/论文摘要

## 01 摘要导读

> 摘要导读 · 未作全文评审

### 解决什么问题

MoE在边缘设备上受内存容量和专家加载开销限制，专家预测不准会让CPU/GPU频繁搬运权重。

### 作者怎么做

利用相邻层门控输入预测后续活跃专家，结合缓存、预取及量化等机制减少专家加载等待。

### 结论与适用边界

在论文给定MoE模型与边缘设备上缩短prefill和decode时间；具体倍率只适用于其测试环境，不应泛化到所有设备。

**整理依据**：依据公开摘要/作者公开稿/出版社或会议页面整理；不声称阅读全文。

## 02 原始资料与附件

- 摘要来源：https://researchportal.hkust.edu.hk/en/publications/fate-fast-edge-inference-of-mixture-of-experts-models-via-cross-l/
- 论文官网 / DOI：复用上方公开来源；如后续补到更直接的出版社、会议或作者页面，应更新为最权威来源。
- 代码 / PDF：仅在已有真实链接时显示，不补造。

## 03 关联的方向与老师

- 关联导师：陈武辉
- 研究方向：由现有 canonical Direction / PaperDirection 关系匹配；不得新建近义方向。
