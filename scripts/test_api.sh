#!/usr/bin/env bash
# 接口测试：连接测试库（默认 labreserve_test），每个测试文件开始时自动重建测试库
set -euo pipefail
cd "$(dirname "$0")/../server"
export TEST_PGDATABASE="${TEST_PGDATABASE:-labreserve_test}"
npx vitest run "$@"
