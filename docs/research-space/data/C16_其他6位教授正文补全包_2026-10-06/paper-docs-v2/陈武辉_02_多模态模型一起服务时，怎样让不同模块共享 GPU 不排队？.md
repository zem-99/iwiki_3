# 多模态模型一起服务时，怎样让不同模块共享 GPU 不排队？

> Efficient Multimodal Serving via Module Multiplexing

**年份 / 刊会**：2026 / EuroSys 2026
**摘要来源**：https://researchportal.hkust.edu.hk/en/publications/efficient-multimodal-serving-via-module-multiplexing/
**证据等级**：A 高校研究门户/论文摘要

## 01 摘要导读

> 摘要导读 · 未作全文评审

### 解决什么问题

多模态模型由视觉、语言等模块组成，若把整个模型当成单体服务，容易造成GPU利用率不足和不同模态请求互相等待。

### 作者怎么做

Eevee按模块进行复用和并发调度，让不同模态模块独立批处理和分配资源，提高模块级并行度。

### 结论与适用边界

在文中测试的CLIP、BLIP、LLaVA、InternVL等模型/工作负载上提高吞吐与GPU利用率；收益取决于模块结构和请求分布。

**整理依据**：依据公开摘要/作者公开稿/出版社或会议页面整理；不声称阅读全文。

## 02 原始资料与附件

- 摘要来源：https://researchportal.hkust.edu.hk/en/publications/efficient-multimodal-serving-via-module-multiplexing/
- 论文官网 / DOI：复用上方公开来源；如后续补到更直接的出版社、会议或作者页面，应更新为最权威来源。
- 代码 / PDF：仅在已有真实链接时显示，不补造。

## 03 关联的方向与老师

- 关联导师：陈武辉
- 研究方向：由现有 canonical Direction / PaperDirection 关系匹配；不得新建近义方向。
