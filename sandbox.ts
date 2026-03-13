/**
 * Pi 安全沙盒扩展 - Security Sandbox Extension
 *
 * 核心功能：
 * 1. 工作目录边界限制 - 禁止访问允许目录之外的文件
 * 2. 高危操作人工确认 - rm -rf, sudo 等命令需确认
 * 3. 基础配置支持 - JSON 配置文件
 *
 * @version 1.0.0
 */

import type {
	ExtensionAPI,
	ExtensionContext,
	ToolCallEvent,
	UserBashEvent,
} from "@mariozechner/pi-coding-agent";
import { isToolCallEventType } from "@mariozechner/pi-coding-agent";
import { readFileSync, existsSync } from "node:fs";
import { resolve, normalize, isAbsolute, relative } from "node:path";

// ============================================================================
// 配置接口
// ============================================================================

interface SandboxConfig {
	/** 允许的操作目录（绝对路径） */
	allowedPaths: string[];
	/** 受保护的路径（需要额外确认） */
	protectedPaths: string[];
	/** 高危命令正则模式 */
	dangerousPatterns: RegExp[];
	/** 完全禁止的命令（不可覆盖） */
	blockedPatterns: RegExp[];
	/** 非交互模式行为 */
	nonInteractiveMode: "block" | "allow" | "warn";
	/** 是否启用审计日志 */
	enableAuditLog: boolean;
}

// 审计日志条目
interface AuditEntry {
	timestamp: number;
	operation: string;
	command?: string;
	path?: string;
	action: "blocked" | "confirmed" | "allowed" | "warned";
	reason?: string;
}

// ============================================================================
// 默认配置
// ============================================================================

const DEFAULT_DANGEROUS_PATTERNS: RegExp[] = [
	/\brm\s+(-[rf]+|--recursive)/i, // rm -rf
	/\bsudo\s/i, // sudo
	/\b(su|su\s+-)\b/i, // su
	/\bchmod\s+.*777/i, // chmod 777
	/\bchown\s+/i, // chown
	/\bdd\s+if=/i, // dd
	/\bmkfs\./i, // mkfs
	/\b(fdisk|parted)\s/i, // fdisk/parted
	/\bcurl\s+.*\|\s*(sh|bash)/i, // curl | sh
	/\bwget\s+.*\|\s*(sh|bash)/i, // wget | bash
	/\bgit\s+push\s+.*--force/i, // git push --force
	/\bgit\s+reset\s+.*--hard/i, // git reset --hard
	/\bnpm\s+(i|install)\s+-g/i, // npm install -g
];

const DEFAULT_BLOCKED_PATTERNS: RegExp[] = [
	/\brm\s+(-rf\s+|\s+.*\/\s*\*\s*)\/\s*$/i, // rm -rf /
	/\bdd\s+if=.*of=\/dev\/(sd|hd|disk|sda|sdb|hda|hdb)/i, // dd to disk
	/\>:\s*\/dev\/(sd|hd|disk|sda|sdb)/i, // 重定向到磁盘设备
];

const DEFAULT_PROTECTED_PATHS: string[] = [
	".env",
	".env.",
	".git/",
	".gitignore",
	"node_modules/",
	"package-lock.json",
	"yarn.lock",
	"pnpm-lock.yaml",
];

// ============================================================================
// 配置管理
// ============================================================================

class ConfigManager {
	private config: SandboxConfig;
	private configPath: string | null = null;

	constructor(cwd: string) {
		this.config = this.loadConfig(cwd);
	}

	private loadConfig(cwd: string): SandboxConfig {
		const configPaths = [
			resolve(cwd, ".pi/sandbox-config.json"),
			resolve(process.env.HOME || "", ".pi/sandbox-config.json"),
		];

		for (const path of configPaths) {
			if (existsSync(path)) {
				try {
					const content = readFileSync(path, "utf-8");
					const parsed = JSON.parse(content);
					this.configPath = path;
					return this.mergeWithDefaults(parsed, cwd);
				} catch (e) {
					console.error(`[Sandbox] Failed to load config from ${path}:`, e);
				}
			}
		}

		return this.getDefaultConfig(cwd);
	}

	private mergeWithDefaults(parsed: any, cwd: string): SandboxConfig {
		const allowedPaths = parsed.allowedPaths?.map((p: string) =>
			isAbsolute(p) ? normalize(p) : resolve(cwd, p),
		) || [cwd];

		return {
			allowedPaths,
			protectedPaths: parsed.protectedPaths || DEFAULT_PROTECTED_PATHS,
			dangerousPatterns: this.parsePatterns(
				parsed.dangerousPatterns,
				DEFAULT_DANGEROUS_PATTERNS,
			),
			blockedPatterns: this.parsePatterns(
				parsed.blockedCommands,
				DEFAULT_BLOCKED_PATTERNS,
			),
			nonInteractiveMode: parsed.nonInteractiveMode || "block",
			enableAuditLog: parsed.enableAuditLog !== false,
		};
	}

	private parsePatterns(
		patterns: string[] | undefined,
		defaults: RegExp[],
	): RegExp[] {
		if (!patterns || patterns.length === 0) return defaults;
		return patterns.map((p) => new RegExp(p, "i"));
	}

	private getDefaultConfig(cwd: string): SandboxConfig {
		return {
			allowedPaths: [cwd],
			protectedPaths: DEFAULT_PROTECTED_PATHS,
			dangerousPatterns: DEFAULT_DANGEROUS_PATTERNS,
			blockedPatterns: DEFAULT_BLOCKED_PATTERNS,
			nonInteractiveMode: "block",
			enableAuditLog: true,
		};
	}

	getConfig(): SandboxConfig {
		return this.config;
	}

	getConfigPath(): string | null {
		return this.configPath;
	}
}

// ============================================================================
// 路径守卫
// ============================================================================

class PathGuard {
	private config: SandboxConfig;

	constructor(config: SandboxConfig) {
		this.config = config;
	}

	/**
	 * 检查路径是否在允许范围内
	 */
	isPathAllowed(inputPath: string, cwd: string): boolean {
		const resolvedPath = resolve(cwd, inputPath);
		const normalizedPath = normalize(resolvedPath);

		return this.config.allowedPaths.some((allowed) => {
			const normalizedAllowed = normalize(allowed);
			const rel = relative(normalizedAllowed, normalizedPath);
			return !rel.startsWith("..") && !isAbsolute(rel);
		});
	}

	/**
	 * 检查路径是否受保护
	 */
	isPathProtected(inputPath: string): boolean {
		const normalizedPath = normalize(inputPath);

		return this.config.protectedPaths.some((protectedPattern) => {
			if (protectedPattern.endsWith("/")) {
				// 目录模式
				return normalizedPath.includes(protectedPattern);
			}
			if (protectedPattern.includes("*")) {
				// 通配符模式（简化实现）
				const regex = new RegExp(
					protectedPattern.replace(/\./g, "\\.").replace(/\*/g, ".*"),
				);
				return regex.test(normalizedPath);
			}
			// 精确匹配或包含
			return normalizedPath.includes(protectedPattern);
		});
	}

	/**
	 * 检查命令是否包含越界路径操作
	 */
	checkCommandPaths(command: string, cwd: string): boolean {
		// 检测 cd 命令
		const cdMatch = command.match(/cd\s+(\S+)/);
		if (cdMatch) {
			const targetPath = cdMatch[1];
			if (isAbsolute(targetPath) && !this.isPathAllowed(targetPath, cwd)) {
				return false;
			}
		}

		// 标准 IO 设备路径（允许重定向）
		const allowedDevices = new Set([
			"/dev/null",
			"/dev/zero",
			"/dev/random",
			"/dev/urandom",
			"/dev/stdin",
			"/dev/stdout",
			"/dev/stderr",
		]);

		// 检测绝对路径操作
		const absolutePaths = command.match(/(\/[^\s|&;<>]+)/g);
		if (absolutePaths) {
			for (const absPath of absolutePaths) {
				// 跳过标准 IO 设备
				if (allowedDevices.has(absPath)) {
					continue;
				}
				if (!this.isPathAllowed(absPath, cwd)) {
					return false;
				}
			}
		}

		return true;
	}
}

// ============================================================================
// 命令风险分析器
// ============================================================================

class CommandRiskAnalyzer {
	private config: SandboxConfig;

	constructor(config: SandboxConfig) {
		this.config = config;
	}

	/**
	 * 分析命令风险等级
	 * @returns 'blocked' | 'dangerous' | 'safe'
	 */
	analyzeRisk(command: string): "blocked" | "dangerous" | "safe" {
		// 检查是否完全禁止
		for (const pattern of this.config.blockedPatterns) {
			if (pattern.test(command)) {
				return "blocked";
			}
		}

		// 检查是否高危
		for (const pattern of this.config.dangerousPatterns) {
			if (pattern.test(command)) {
				return "dangerous";
			}
		}

		return "safe";
	}

	/**
	 * 获取风险描述
	 */
	getRiskDescription(risk: "blocked" | "dangerous" | "safe"): string {
		switch (risk) {
			case "blocked":
				return "🚫 已阻止 - 此命令存在极高风险，不允许执行";
			case "dangerous":
				return "⚠️  危险 - 此命令可能造成不可逆影响";
			case "safe":
				return "✅ 安全";
			default:
				return "";
		}
	}
}

// ============================================================================
// 审计日志
// ============================================================================

class AuditLogger {
	private entries: AuditEntry[] = [];
	private enabled: boolean;

	constructor(enabled: boolean) {
		this.enabled = enabled;
	}

	log(entry: Omit<AuditEntry, "timestamp">): void {
		if (!this.enabled) return;

		this.entries.push({
			...entry,
			timestamp: Date.now(),
		});
	}

	getEntries(): AuditEntry[] {
		return [...this.entries];
	}

	getSummary(): string {
		if (!this.enabled || this.entries.length === 0) {
			return "暂无审计记录";
		}

		const blocked = this.entries.filter((e) => e.action === "blocked").length;
		const confirmed = this.entries.filter((e) => e.action === "confirmed").length;
		const allowed = this.entries.filter((e) => e.action === "allowed").length;

		return `审计记录: ${this.entries.length} 条 | 阻止: ${blocked} | 确认: ${confirmed} | 允许: ${allowed}`;
	}
}

// ============================================================================
// 主扩展
// ============================================================================

export default function (pi: ExtensionAPI) {
	// 延迟初始化（等待 session_start 获取 cwd）
	let configManager: ConfigManager | null = null;
	let pathGuard: PathGuard | null = null;
	let riskAnalyzer: CommandRiskAnalyzer | null = null;
	let auditLogger: AuditLogger | null = null;

	// ============================================================================
	// 初始化
	// ============================================================================

	pi.on("session_start", async (_event, ctx: ExtensionContext) => {
		const cwd = ctx.cwd;

		configManager = new ConfigManager(cwd);
		const config = configManager.getConfig();

		pathGuard = new PathGuard(config);
		riskAnalyzer = new CommandRiskAnalyzer(config);
		auditLogger = new AuditLogger(config.enableAuditLog);

		// 获取配置路径
		const configPath = configManager.getConfigPath();

		// 显示状态通知
		if (ctx.hasUI) {
			if (configPath) {
				ctx.ui.notify(
					`🔒 安全沙盒已启用 (${config.allowedPaths.length} 个允许目录)`,
					"info",
				);
			} else {
				ctx.ui.notify("🔒 安全沙盒已启用（默认配置）", "info");
			}
		}

		console.log("[Sandbox] Extension loaded");
		console.log("[Sandbox] Allowed paths:", config.allowedPaths);
		if (configPath) {
			console.log("[Sandbox] Config loaded from:", configPath);
		}
	});

	// ============================================================================
	// 工具调用拦截
	// ============================================================================

	pi.on("tool_call", async (event: ToolCallEvent, ctx: ExtensionContext) => {
		if (!pathGuard || !riskAnalyzer || !auditLogger) return;

		const toolName = event.toolName;
		const cwd = ctx.cwd;

		// 拦截文件操作工具
		if (toolName === "read" && isToolCallEventType("read", event)) {
			const path = event.input.path;

			if (!pathGuard.isPathAllowed(path, cwd)) {
				auditLogger.log({
					operation: "read",
					path,
					action: "blocked",
					reason: "Path outside allowed directories",
				});

				return {
					block: true,
					reason: `🚫 安全沙盒：路径 "${path}" 超出允许范围\n允许目录: ${configManager?.getConfig().allowedPaths.join(", ")}`,
				};
			}
		}

		if (
			(toolName === "write" && isToolCallEventType("write", event)) ||
			(toolName === "edit" && isToolCallEventType("edit", event))
		) {
			const path = event.input.path;

			// 检查路径边界
			if (!pathGuard.isPathAllowed(path, cwd)) {
				auditLogger.log({
					operation: toolName,
					path,
					action: "blocked",
					reason: "Path outside allowed directories",
				});

				return {
					block: true,
					reason: `🚫 安全沙盒：路径 "${path}" 超出允许范围`,
				};
			}

			// 检查受保护路径
			if (pathGuard.isPathProtected(path)) {
				if (!ctx.hasUI) {
					const config = configManager?.getConfig();
					if (config?.nonInteractiveMode === "block") {
						auditLogger.log({
							operation: toolName,
							path,
							action: "blocked",
							reason: "Protected path (non-interactive mode)",
						});
						return {
							block: true,
							reason: `🚫 安全沙盒：路径 "${path}" 受保护（非交互模式自动阻止）`,
						};
					}
					// allow 模式下继续执行
					auditLogger.log({
						operation: toolName,
						path,
						action: "allowed",
						reason: "Protected path (non-interactive allow mode)",
					});
					return;
				}

				// 交互模式：请求确认
				const confirmed = await ctx.ui.confirm(
					"⚠️ 受保护的路径",
					`即将修改受保护文件: ${path}\n\n是否继续？`,
				);

				if (!confirmed) {
					auditLogger.log({
						operation: toolName,
						path,
						action: "blocked",
						reason: "User declined protected path operation",
					});
					return {
						block: true,
						reason: "用户取消了受保护文件的操作",
					};
				}

				auditLogger.log({
					operation: toolName,
					path,
					action: "confirmed",
					reason: "User confirmed protected path operation",
				});
			}
		}

		// 拦截 bash 命令
		if (toolName === "bash" && isToolCallEventType("bash", event)) {
			const command = event.input.command;

			// 检查路径越界
			if (!pathGuard.checkCommandPaths(command, cwd)) {
				auditLogger.log({
					operation: "bash",
					command,
					action: "blocked",
					reason: "Command attempts to access outside allowed directories",
				});

				return {
					block: true,
					reason: `🚫 安全沙盒：命令包含越界路径操作\n命令: ${command}`,
				};
			}

			// 分析风险
			const risk = riskAnalyzer.analyzeRisk(command);

			if (risk === "blocked") {
				auditLogger.log({
					operation: "bash",
					command,
					action: "blocked",
					reason: "Command matches blocked pattern",
				});

				return {
					block: true,
					reason: `🚫 安全沙盒：此命令存在极高风险，已阻止\n命令: ${command}`,
				};
			}

			if (risk === "dangerous") {
				if (!ctx.hasUI) {
					const config = configManager?.getConfig();
					if (config?.nonInteractiveMode === "block") {
						auditLogger.log({
							operation: "bash",
							command,
							action: "blocked",
							reason: "Dangerous command (non-interactive mode)",
						});
						return {
							block: true,
							reason: `🚫 安全沙盒：危险命令（非交互模式自动阻止）\n命令: ${command}`,
						};
					}
					// allow 模式继续
					auditLogger.log({
						operation: "bash",
						command,
						action: "allowed",
						reason: "Dangerous command (non-interactive allow mode)",
					});
					return;
				}

				// 交互模式：请求确认
				const confirmed = await ctx.ui.confirm(
					"⚠️ 高危操作确认",
					`即将执行可能危险的操作:\n\n  ${command}\n\n是否允许执行？`,
				);

				if (!confirmed) {
					auditLogger.log({
						operation: "bash",
						command,
						action: "blocked",
						reason: "User declined dangerous command",
					});
					return {
						block: true,
						reason: "用户取消了高危操作",
					};
				}

				auditLogger.log({
					operation: "bash",
					command,
					action: "confirmed",
					reason: "User confirmed dangerous command",
				});

				if (ctx.hasUI) {
					ctx.ui.notify("✅ 已确认执行高危操作", "info");
				}
			}
		}
	});

	// ============================================================================
	// 命令注册
	// ============================================================================

	// /sandbox-status - 显示沙盒状态
	pi.registerCommand("sandbox-status", {
		description: "显示安全沙盒配置和审计摘要",
		handler: async (_args, ctx) => {
			if (!configManager || !auditLogger) {
				ctx.ui.notify("安全沙盒尚未初始化", "error");
				return;
			}

			const config = configManager.getConfig();
			const configPath = configManager.getConfigPath();

			const lines = [
				"🔒 安全沙盒状态",
				"",
				`配置来源: ${configPath || "默认配置"}`,
				`允许目录:`,
				...config.allowedPaths.map((p) => `  • ${p}`),
				"",
				`受保护路径:`,
				...config.protectedPaths.map((p) => `  • ${p}`),
				"",
				`高危模式数: ${config.dangerousPatterns.length}`,
				`禁止模式数: ${config.blockedPatterns.length}`,
				`非交互模式: ${config.nonInteractiveMode}`,
				"",
				auditLogger.getSummary(),
			];

			ctx.ui.notify(lines.join("\n"), "info");
		},
	});

	// /sandbox-log - 显示审计日志
	pi.registerCommand("sandbox-log", {
		description: "显示安全审计日志",
		handler: async (_args, ctx) => {
			if (!auditLogger) {
				ctx.ui.notify("审计日志尚未初始化", "error");
				return;
			}

			const entries = auditLogger.getEntries();
			if (entries.length === 0) {
				ctx.ui.notify("暂无审计记录", "info");
				return;
			}

			const lines = ["📋 安全审计日志", ""];
			for (const entry of entries.slice(-20)) {
				// 显示最近20条
				const time = new Date(entry.timestamp).toLocaleTimeString();
				const actionIcon =
					entry.action === "blocked"
						? "🚫"
						: entry.action === "confirmed"
							? "✅"
							: "⚡";
				lines.push(
					`[${time}] ${actionIcon} ${entry.operation}${entry.command ? `: ${entry.command.slice(0, 50)}${entry.command.length > 50 ? "..." : ""}` : entry.path ? `: ${entry.path}` : ""}`,
				);
				if (entry.reason) {
					lines.push(`    → ${entry.reason}`);
				}
			}

			ctx.ui.notify(lines.join("\n"), "info");
		},
	});

	// /sandbox-reload - 重新加载配置
	pi.registerCommand("sandbox-reload", {
		description: "重新加载安全沙盒配置",
		handler: async (_args, ctx) => {
			const cwd = ctx.cwd;
			configManager = new ConfigManager(cwd);
			const config = configManager.getConfig();

			pathGuard = new PathGuard(config);
			riskAnalyzer = new CommandRiskAnalyzer(config);

			const configPath = configManager.getConfigPath();
			ctx.ui.notify(
				`✅ 配置已重新加载\n来源: ${configPath || "默认配置"}\n允许目录: ${config.allowedPaths.length} 个`,
				"success",
			);
		},
	});
}
