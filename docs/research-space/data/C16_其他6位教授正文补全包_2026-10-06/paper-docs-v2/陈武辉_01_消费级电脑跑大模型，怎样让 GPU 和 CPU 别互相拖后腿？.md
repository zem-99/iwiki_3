# 消费级电脑跑大模型，怎样让 GPU 和 CPU 别互相拖后腿？

> Kairox: Adaptive GPU-CPU Hybrid LLM Inference via Online Neuron Balancing

**年份 / 刊会**：2026 / OSDI 2026
**摘要来源**：https://www.usenix.org/conference/osdi26/presentation/jiang-yapeng
**证据等级**：A 官方会议页面

## 01 摘要导读

> 摘要导读 · 未作全文评审

### 解决什么问题

消费级设备做GPU-CPU混合大模型推理时，CPU侧专家/神经元计算和内存搬运容易成为瓶颈，固定冷热划分又难适应输入变化。

### 作者怎么做

通过在线神经元负载均衡动态调整GPU/CPU承担的神经元，并结合下一层预取、时间激活动量缓存等机制隐藏传输和调度开销。

### 结论与适用边界

在论文给定消费级平台与模型上显著提升混合推理速度；结论依赖所测硬件、模型和工作负载，不能外推为所有异构推理场景都获得相同加速。

**整理依据**：依据公开摘要/作者公开稿/出版社或会议页面整理；不声称阅读全文。

## 02 原始资料与附件

- 摘要来源：https://www.usenix.org/conference/osdi26/presentation/jiang-yapeng
- 论文官网 / DOI：复用上方公开来源；如后续补到更直接的出版社、会议或作者页面，应更新为最权威来源。
- 代码 / PDF：仅在已有真实链接时显示，不补造。

## 03 关联的方向与老师

- 关联导师：陈武辉
- 研究方向：由现有 canonical Direction / PaperDirection 关系匹配；不得新建近义方向。
