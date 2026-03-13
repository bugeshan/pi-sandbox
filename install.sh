#!/bin/bash
# Pi 安全沙盒扩展安装脚本

set -e

EXTENSION_NAME="sandbox.ts"
EXTENSION_DIR="$HOME/.pi/agent/extensions"
CONFIG_DIR="$HOME/.pi"

echo "🔒 Pi 安全沙盒扩展安装程序"
echo ""

# 检查 Pi 是否已安装
if [ ! -d "$HOME/.pi" ]; then
    echo "⚠️ 警告: 未检测到 Pi 安装目录 ~/.pi"
    echo "请确保 Pi 已正确安装"
    echo ""
fi

# 创建扩展目录
echo "📁 创建扩展目录..."
mkdir -p "$EXTENSION_DIR"

# 复制扩展文件
echo "📋 安装扩展文件..."
cp "$EXTENSION_NAME" "$EXTENSION_DIR/"

# 检查是否已存在配置
if [ -f "$CONFIG_DIR/sandbox-config.json" ]; then
    echo "⚠️ 用户级配置已存在，跳过创建"
else
    echo "📝 创建默认用户配置..."
    cat > "$CONFIG_DIR/sandbox-config.json" << 'EOF'
{
  "allowedPaths": ["./"],
  "protectedPaths": [
    ".env",
    ".env.",
    ".git/",
    ".gitignore",
    "node_modules/",
    "package-lock.json",
    "yarn.lock",
    "pnpm-lock.yaml"
  ],
  "nonInteractiveMode": "block",
  "enableAuditLog": true
}
EOF
fi

echo ""
echo "✅ 安装完成！"
echo ""
echo "📖 使用方法："
echo "   1. Pi 启动时会自动加载扩展"
echo "   2. 使用 /sandbox-status 查看状态"
echo "   3. 使用 /sandbox-log 查看审计日志"
echo ""
echo "⚙️  配置文件位置："
echo "   用户级: ~/.pi/sandbox-config.json"
echo "   项目级: .pi/sandbox-config.json (优先级更高)"
echo ""
echo "🔧 如需卸载，删除以下文件："
echo "   $EXTENSION_DIR/$EXTENSION_NAME"
echo "   $CONFIG_DIR/sandbox-config.json"
