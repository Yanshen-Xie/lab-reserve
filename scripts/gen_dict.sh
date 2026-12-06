#!/usr/bin/env bash
# 生成 docs/数据字典.md（连接参数取自 PG* 环境变量）
set -euo pipefail
cd "$(dirname "$0")/.."
psql -X -q -f scripts/gen_dict.sql | sed 's/\r$//' > docs/数据字典.md
echo "已生成 docs/数据字典.md（$(wc -l < docs/数据字典.md) 行）"
