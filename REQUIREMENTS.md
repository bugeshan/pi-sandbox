# Pi 安全沙盒扩展 - 功能需求文档

## Epic: 安全沙盒扩展 (Security Sandbox Extension)

### 背景与动机
Pi 作为 AI 编程助手，具备强大的文件操作和命令执行能力。但在某些场景下（如生产环境、敏感代码库），需要严格限制 Pi 的操作范围，并对高危操作进行人工确认，以防止意外损坏。

### 目标 (SMART)
- **Specific**: 创建一个 Pi 扩展，实现工作目录限制 + 高危操作确认
- **Measurable**: 越界操作 100% 被拦截，高危操作 100% 需确认
- **Achievable**: 基于 Pi 的 `tool_call` 事件拦截机制实现
- **Relevant**: 保护用户数据安全，防止误操作
- **Time-bound**: 需求明确后即可开发

---

## Feature 1: 工作目录沙盒限制

### 目标
严格限制 Pi 只能在指定的工作目录内操作，禁止访问目录之外的任何文件或执行可能越界的命令。

### Story 1.1: 目录限制基础功能
**作为** 用户
**我希望** Pi 只能在当前工作目录内操作
**以便** 防止 Pi 意外修改其他目录的文件

#### Task 1.1.1: 路径边界检测
- 拦截 `read`, `write`, `edit` 工具调用
- 检查目标路径是否在允许的工作目录内
- 阻止越界操作并给出明确提示

#### Task 1.1.2: 符号链接和相对路径处理
- 解析符号链接到真实路径
- 规范化相对路径（`../`, `./` 等）
- 防止通过路径遍历绕过限制

#### Task 1.1.3: 配置化允许目录
- 支持主配置项：`allowedPaths: string[]`
- 支持通配符或 glob 模式
- 默认值为 `cwd`，可额外配置其他安全目录

### Story 1.2: 命令执行目录限制
**作为** 用户
**我希望** bash 命令也不能越界操作
**以便** 全面保护系统安全

#### Task 1.2.1: 工作目录锁定
- 所有 bash 命令在指定工作目录下执行
- 禁止 `cd` 到允许目录之外的命令
- 拦截包含绝对路径越界的命令

#### Task 1.2.2: 危险命令模式检测
- 检测 `rm`, `sudo`, `chmod 777`, `dd`, `mkfs` 等高危命令
- 检测管道和子 shell 中的危险操作
- 检测环境变量篡改尝试

---

## Feature 2: 高危操作人工确认

### 目标
对可能造成不可逆影响的操作，强制要求用户显式确认后方可执行。

### Story 2.1: 文件操作确认
**作为** 用户
**我希望** 删除或覆盖文件前需要确认
**以便** 防止误删重要文件

#### Task 2.1.1: 删除文件确认
- 拦截 `write` 覆盖已存在文件
- 拦截外部命令中的 `rm`, `unlink` 等
- 显示文件路径和操作类型，请求确认

#### Task 2.1.2: 批量操作确认
- 检测批量删除模式（`rm -rf`, `find ... -delete`）
- 统计受影响文件数量和大小
- 显示前 5 个受影响文件路径示例

#### Task 2.1.3: 受保护路径特殊处理
- 可配置 `protectedPaths: string[]`
- 对这些路径的操作需要额外确认
- 支持通配符匹配（如 `*.config.js`, `.env*`）

### Story 2.2: 系统命令确认
**作为** 用户
**我希望** 执行系统级高危命令前需要确认
**以便** 防止系统被意外修改

#### Task 2.2.1: 高危命令列表
需要确认的默认命令类别：
- 文件系统：`rm -rf`, `dd`, `mkfs`, `fdisk`
- 权限：`sudo`, `su`, `chmod 777`, `chown`
- 网络：`curl | sh`, `wget | bash`, 外部脚本执行
- 包管理：`npm install -g`, `pip install`, 系统包管理器
- Git 危险操作：`git push --force`, `git reset --hard`

#### Task 2.2.2: 命令风险评估
- 低风险：直接允许（如 `ls`, `cat`, `grep`）
- 中风险：记录日志，不阻断
- 高风险：必须人工确认
- 极高风险：默认拒绝（可配置覆盖）

#### Task 2.2.3: 确认对话框优化
- 显示完整命令内容
- 显示风险评估等级
- 提供 "允许一次"/"允许本次会话"/"拒绝" 选项
- 支持快捷键操作（Y/N）

### Story 2.3: 网络操作确认
**作为** 用户
**我希望** 下载或执行远程内容前需要确认
**以便** 防止执行恶意代码

#### Task 2.3.1: 下载管道检测
- 检测 `curl ... | sh`, `wget ... | bash` 模式
- 检测 `fetch` 后接执行的模式
- 显示远程 URL 和目标操作

#### Task 2.3.2: 外部脚本执行确认
- 检测执行远程下载的脚本文件
- 检测 `source` 或 `.` 命令加载外部文件
- 提供查看脚本内容的选项

---

## Feature 3: 配置与规则引擎

### Story 3.1: 配置文件支持
**作为** 用户
**我希望** 通过配置文件自定义安全规则
**以便** 适应不同项目需求

#### Task 3.1.1: 配置文件位置
- 项目级：`.pi/sandbox-config.json`
- 用户级：`~/.pi/sandbox-config.json`
- 合并策略：项目级覆盖用户级

#### Task 3.1.2: 配置项定义
```typescript
interface SandboxConfig {
  // 允许的操作目录（默认为 cwd）
  allowedPaths?: string[];
  
  // 受保护的路径（需要额外确认）
  protectedPaths?: string[];
  
  // 高危命令模式（正则表达式数组）
  dangerousPatterns?: string[];
  
  // 完全禁止的命令（不可覆盖）
  blockedCommands?: string[];
  
  // 自动允许的模式（无需确认）
  allowedPatterns?: string[];
  
  // 确认超时时间（秒）
  confirmTimeout?: number;
  
  // 是否允许覆盖默认高危命令列表
  extendDefaultRules?: boolean;
  
  // 非交互模式行为: 'block' | 'allow' | 'warn'
  nonInteractiveMode?: 'block' | 'allow' | 'warn';
}
```

### Story 3.2: 动态规则更新
**作为** 用户
**我希望** 不重启 Pi 就能更新安全规则
**以便** 快速调整安全策略

#### Task 3.2.1: 热重载命令
- 提供 `/sandbox-reload` 命令
- 监听配置文件变更自动重载
- 显示规则加载状态

#### Task 3.2.2: 规则验证
- 配置加载时验证语法
- 检测冲突规则并警告
- 显示生效的规则摘要

---

## Feature 4: 审计与日志

### Story 4.1: 操作审计
**作为** 用户
**我希望** 查看被拦截或确认的操作记录
**以便** 审计 Pi 的行为

#### Task 4.1.1: 会话日志
- 记录所有高危操作请求
- 记录用户确认/拒绝决策
- 记录越界尝试（包括尝试访问的路径）

#### Task 4.1.2: 日志查看命令
- `/sandbox-log` 显示当前会话审计日志
- 按操作类型、风险等级筛选
- 导出日志到文件

### Story 4.2: 统计与报告
**作为** 用户
**我希望** 了解 Pi 的操作安全状况
**以便** 优化安全策略

#### Task 4.2.1: 会话统计
- 总操作数
- 拦截/确认/允许的比例
- 最常触发的规则 Top 5

#### Task 4.2.2: 安全报告
- `/sandbox-report` 生成安全摘要
- 显示潜在风险操作建议
- 建议优化的规则配置

---

## 非功能性需求

### 性能
- 工具调用拦截延迟 < 10ms
- 配置加载时间 < 100ms
- 不显著影响 Pi 的响应速度

### 可靠性
- 配置错误时优雅降级（使用默认安全策略）
- 非交互模式下默认阻断高危操作
- 不会因扩展错误导致 Pi 崩溃

### 可用性
- 确认对话框简洁明了
- 提供 "记住本次选择" 选项
- 错误信息包含解决建议

### 安全性
- 配置文件权限检查（防止恶意篡改）
- 规则优先级明确（拒绝 > 确认 > 允许）
- 防止通过环境变量或别名绕过限制

---

## 实现技术方案

### 事件拦截点
1. `tool_call` - 拦截所有工具调用
2. `user_bash` - 拦截用户直接执行的 bash 命令
3. `before_agent_start` - 注入安全上下文提示

### 核心模块
1. **PathGuard** - 路径边界检查
2. **CommandRiskAnalyzer** - 命令风险分析
3. **ConfirmationDialog** - 确认对话框管理
4. **ConfigManager** - 配置加载与验证
5. **AuditLogger** - 审计日志记录

### 依赖
- `@mariozechner/pi-coding-agent` - Pi 扩展 API
- `@sinclair/typebox` - 配置验证（可选）
- `minimatch` - Glob 模式匹配（可选）

---

## 验收标准

### 功能验收
- [ ] 尝试访问工作目录外的文件被阻止
- [ ] `rm -rf` 命令触发确认对话框
- [ ] 覆盖受保护文件触发额外确认
- [ ] `curl | sh` 模式被检测并确认
- [ ] 配置热重载正常工作
- [ ] 审计日志完整记录

### 场景测试
- [ ] 正常读写工作目录内文件无阻碍
- [ ] 符号链接指向外部目录被阻止
- [ ] `cd / && rm -rf` 被阻止
- [ ] 非交互模式下高危操作默认阻断
- [ ] 配置错误时 Pi 仍可正常使用

---

## 优先级

### P0 - 核心功能（必须实现）
1. 工作目录边界限制（read/write/edit）
2. 高危 bash 命令确认（rm -rf, sudo）
3. 基础配置支持

### P1 - 重要功能（建议实现）
1. 受保护路径特殊处理
2. 网络管道命令检测
3. 审计日志
4. 配置热重载

### P2 - 增强功能（可选实现）
1. 规则统计报告
2. 智能风险等级评估
3. 自定义确认超时
4. 安全策略建议

---

## 附录

### 参考扩展
- `permission-gate.ts` - 命令确认示例
- `protected-paths.ts` - 路径保护示例
- `confirm-destructive.ts` - 对话框交互示例

### 风险等级定义

| 等级 | 描述 | 处理方式 |
|------|------|----------|
| Low | 只读操作，无风险 | 直接允许 |
| Medium | 可能修改文件但可恢复 | 记录日志 |
| High | 可能造成不可逆损失 | 必须确认 |
| Critical | 系统级风险 | 默认拒绝 |

### 默认高危命令正则

```javascript
const DEFAULT_DANGEROUS_PATTERNS = [
  /\brm\s+(-[rf]+|--recursive)/i,           // rm -rf
  /\bsudo\s/i,                              // sudo
  /\b(su|su\s+-)\b/i,                       // su
  /\bchmod\s+.*777/i,                       // chmod 777
  /\bchown\s+/i,                            // chown
  /\bdd\s+if=/i,                            // dd
  /\bmkfs\./i,                              // mkfs
  /\b(fdisk|parted)\s/i,                    // fdisk/parted
  /\bcurl\s+.*\|\s*(sh|bash)/i,             // curl | sh
  /\bwget\s+.*\|\s*(sh|bash)/i,             // wget | bash
  /\bgit\s+push\s+.*--force/i,              // git push --force
  /\bgit\s+reset\s+.*--hard/i,              // git reset --hard
  /\bnpm\s+(i|install)\s+-g/i,              // npm install -g
  /\b(rm|del)\s+.*\*/i,                     // 通配符删除
];

const DEFAULT_BLOCKED_COMMANDS = [
  /\brm\s+(-rf\s+|\s+.*\/\s*\*\s*)\/\s*$/i,  // rm -rf /
  /\bdd\s+if=.*of=\/dev\/(sd|hd|disk)/i,       // dd to disk
  /\bmkfs\./i,                                 // mkfs
];

const DEFAULT_PROTECTED_PATHS = [
  '.env',
  '.env.*',
  '.git/',
  '.gitignore',
  'node_modules/',
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
];
```

---

*文档版本: 1.0*
*创建日期: 2026-03-13*
*作者: Pi Agent*
