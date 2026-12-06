#!/usr/bin/env bash
# 生产方式启动：编译后端、构建前端，由后端在同一端口托管前端页面和接口
# 用法：scripts/start.sh            （读取 server/.env 中的数据库连接与端口）
set -euo pipefail
cd "$(dirname "$0")/.."
echo "安装依赖 ..."
(cd server && npm ci --no-fund --no-audit)
(cd web && npm ci --no-fund --no-audit)
echo "构建前端与后端 ..."
(cd web && npm run build)
(cd server && npm run build)
echo "启动后端（Ctrl+C 退出）"
cd server && exec node dist/server.js
