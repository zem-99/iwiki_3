---
name: start-iwiki
description: 当用户要求启动 iwiki 前后端服务时使用。触发词：启动前后端、启动服务、start iwiki、run dev。
---

# 启动 iwiki 服务

工作目录：`D:\vscode\Program\iwiki`

## 步骤

1. 检查端口 3001 和 5173 是否已被占用。
2. 如果已在运行，报告状态并停止。
3. 如果未运行，在后台启动前后端（最小化窗口）：

```powershell
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd 'D:\vscode\Program\iwiki'; npm run dev:api" -WindowStyle Minimized
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd 'D:\vscode\Program\iwiki'; npm run dev:web" -WindowStyle Minimized
```

4. 等待约 10 秒，然后验证服务是否正常：

```powershell
Invoke-WebRequest -Uri "http://localhost:3001/api/health" -UseBasicParsing -TimeoutSec 5
Invoke-WebRequest -Uri "http://localhost:5173" -UseBasicParsing -TimeoutSec 5
```

5. 报告结果：

| 服务 | 地址 | 状态 |
|------|------|------|
| 后端 API | http://localhost:3001 | ✓/✗ |
| 前端 Web | http://localhost:5173 | ✓/✗ |
