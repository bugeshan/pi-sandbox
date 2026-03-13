# 项目原则

1. 仅限当前目录下操作
2. 简洁中文交流
3. 系统思考 - 压缩、记忆、可检索
4. 需求优先 - 探动机、SMART 目标、客户合作
5. 规划灵活 - 发散后收敛、响应变化
6. 执行迭代 - 小步快跑、可工作软件
7. 多级列表 - Epic → Feature → Story → Task

---

## 安全沙盒扩展

本项目包含一个 Pi 扩展，用于严格限制 Pi 的操作范围，并对高危操作进行人工确认。

### 核心功能

- **工作目录限制**: Pi 只能在指定目录内操作文件
- **高危命令确认**: rm -rf, sudo 等命令需要人工确认
- **受保护路径**: .env, .git 等敏感文件特殊保护
- **审计日志**: 记录所有拦截和确认操作

### 文件结构

```
/Users/bgs/Documents/YI/
├── AGENTS.md                   # 本文件 - 项目原则
├── REQUIREMENTS.md             # 详细功能需求
├── sandbox.ts                  # Pi 扩展主文件
└── sandbox-config.example.json # 配置示例
```

### 快速开始

1. 复制配置文件到项目目录:
   ```bash
   mkdir -p .pi
   cp sandbox-config.example.json .pi/sandbox-config.json
   ```

2. 启动 Pi 时加载扩展:
   ```bash
   pi -e /Users/bgs/Documents/YI/sandbox.ts
   ```

3. 或将扩展安装到全局:
   ```bash
   mkdir -p ~/.pi/agent/extensions
   cp /Users/bgs/Documents/YI/sandbox.ts ~/.pi/agent/extensions/
   ```

### 可用命令

| 命令 | 说明 |
|------|------|
| `/sandbox-status` | 显示沙盒配置和审计摘要 |
| `/sandbox-log` | 显示安全审计日志 |
| `/sandbox-reload` | 重新加载配置 |

### 配置说明

配置文件位置（优先级从高到低）:
1. `.pi/sandbox-config.json` (项目级)
2. `~/.pi/sandbox-config.json` (用户级)

主要配置项:
- `allowedPaths`: 允许操作的目录列表
- `protectedPaths`: 受保护的路径模式
- `dangerousPatterns`: 需要确认的高危命令正则
- `blockedCommands`: 完全禁止的命令正则
- `nonInteractiveMode`: 非交互模式行为 (block/allow/warn)
- `enableAuditLog`: 是否启用审计日志
