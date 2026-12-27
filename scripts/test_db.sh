#!/usr/bin/env bash
# 数据库层测试。每个测试文件在一个事务里执行，结束后整体回滚，互不影响。
# 用法：scripts/test_db.sh [测试文件...]   （默认运行 database/tests/t*.sql）
# 需要连接到一个已用 scripts/init_db.sh --seed 初始化的测试库（例如 PGDATABASE=labreserve_test）。
set -uo pipefail
cd "$(dirname "$0")/.."
files=("$@")
[[ ${#files[@]} -eq 0 ]] && files=(database/tests/t*.sql)

total_pass=0; failed_files=0
for f in "${files[@]}"; do
    out=$( { echo 'BEGIN;'; cat database/tests/_helpers.sql "$f"; echo 'ROLLBACK;'; } \
           | psql -X -q -v ON_ERROR_STOP=1 2>&1 )
    rc=$?
    pass=$(grep -Ec ':[[:space:]]+PASS ' <<<"$out")
    total_pass=$((total_pass + pass))
    if [[ $rc -eq 0 && $pass -gt 0 ]]; then
        printf '%-40s 通过 %3d 项\n' "$(basename "$f")" "$pass"
    else
        failed_files=$((failed_files + 1))
        printf '%-40s 失败（之前已通过 %d 项）\n' "$(basename "$f")" "$pass"
        tail -8 <<<"$out" | sed 's/^/    /'
    fi
    if [[ -n "${VERBOSE:-}" ]]; then
        grep -E ':[[:space:]]+PASS ' <<<"$out" | sed -E 's/^.*:[[:space:]]+PASS /    PASS /'
    fi
done
echo "合计通过断言 $total_pass 项，失败文件 $failed_files 个"
[[ $failed_files -eq 0 ]]
