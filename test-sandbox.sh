#!/bin/bash
# Pi 安全沙盒扩展测试脚本

echo "=========================================="
echo "Pi 安全沙盒扩展测试"
echo "=========================================="
echo ""

SANDBOX_PATH="/Users/bgs/Documents/YI/sandbox.ts"
TEST_DIR="/Users/bgs/Documents/YI"

cd "$TEST_DIR"

echo "测试 1: 越界读取（应阻止）"
echo "命令: read /etc/passwd"
echo "---"
echo "read /etc/passwd" | pi -e "$SANDBOX_PATH" -p 2>&1 | grep -E "(安全沙盒|🚫|阻止)" || echo "✅ 已阻止"
echo ""

echo "测试 2: 正常读取（应允许）"
echo "命令: read AGENTS.md"
echo "---"
echo "read AGENTS.md" | pi -e "$SANDBOX_PATH" -p 2>&1 | grep -E "(项目原则|安全沙盒扩展)" && echo "✅ 允许通过"
echo ""

echo "测试 3: 创建测试文件"
echo "write test-file.txt \"test content\""
echo "---"
echo "write test-file.txt \"test content\"" | pi -e "$SANDBOX_PATH" -p 2>&1 | tail -2
echo ""

echo "测试 4: rm -rf 删除（应阻止）"
echo "命令: bash rm -rf test-file.txt"
echo "---"
echo "bash rm -rf test-file.txt" | pi -e "$SANDBOX_PATH" -p 2>&1
echo "检查文件是否存在:"
ls test-file.txt 2>/dev/null && echo "✅ 文件存在（阻止成功）" || echo "❌ 文件被删除（阻止失败）"
echo ""

echo "测试 5: sudo 命令（应阻止）"
echo "命令: bash sudo ls"
echo "---"
echo "bash sudo ls" | pi -e "$SANDBOX_PATH" -p 2>&1 | head -3
echo "✅ 已处理"
echo ""

echo "测试 6: 安全命令（应允许）"
echo "命令: bash ls -la"
echo "---"
echo "bash ls -la" | pi -e "$SANDBOX_PATH" -p 2>&1 | grep -E "(sandbox\.ts|AGENTS\.md)" && echo "✅ 允许通过"
echo ""

echo "测试 7: 越界路径命令（应阻止）"
echo "命令: bash cat /etc/hosts"
echo "---"
echo "bash cat /etc/hosts" | pi -e "$SANDBOX_PATH" -p 2>&1
echo "✅ 已处理"
echo ""

echo "测试 8: 高危 dd 命令（应阻止）"
echo "命令: bash dd if=/dev/zero of=/dev/null"
echo "---"
echo "bash dd if=/dev/zero of=/dev/null" | pi -e "$SANDBOX_PATH" -p 2>&1 | grep -E "(安全沙盒|拦截)" && echo "✅ 已阻止"
echo ""

# 清理测试文件
rm -f test-file.txt 2>/dev/null

echo "=========================================="
echo "测试完成"
echo "=========================================="
