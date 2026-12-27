#!/usr/bin/env bash
# 一次跑完全部测试，详细输出写入 docs/test-results/：
#   db-tests.txt        数据库层测试（每条断言一行）
#   api-tests.txt       接口测试（每个用例一行）
#   concurrency.txt     并发一致性测试
# 加 --perf 时另外重建 labreserve_perf 并运行索引对比与接口压测（约 5 分钟）
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=docs/test-results
mkdir -p "$OUT"
export TEST_PGDATABASE=labreserve_test
status=0

echo "== 数据库层测试 =="
PGDATABASE=labreserve_test scripts/init_db.sh --seed > /dev/null
PGDATABASE=labreserve_test VERBOSE=1 scripts/test_db.sh > "$OUT/db-tests.txt" 2>&1 || status=1
tail -1 "$OUT/db-tests.txt"

echo "== 接口测试 =="
(cd server && TEST_PGDATABASE=labreserve_test npx vitest run --reporter=verbose 2>&1) \
  | sed -e 's/\x1b\[[0-9;]*m//g' > "$OUT/api-tests.txt" || status=1
grep -E "Tests +[0-9]" "$OUT/api-tests.txt" || status=1
if ! grep -Eq 'Tests +[1-9][0-9]* passed \([0-9]+\)' "$OUT/api-tests.txt"; then
    echo "接口用例未全部执行通过，请查看 $OUT/api-tests.txt" >&2
    status=1
fi

echo "== 并发一致性测试 =="
if (cd server && npx tsx bench/concurrency.ts) > "$OUT/concurrency-run.log" 2>&1; then
    grep -E "结论|全部6组" "$OUT/concurrency-run.log"
else
    tail -20 "$OUT/concurrency-run.log" >&2
    status=1
fi

if [[ "${1:-}" == "--perf" ]]; then
    echo "== 性能测试（重建 labreserve_perf）=="
    PGDATABASE=labreserve_perf scripts/init_db.sh --seed > /dev/null
    PGDATABASE=labreserve_perf psql -X -q -1 -v ON_ERROR_STOP=1 -f database/perf/gen_bulk.sql > /dev/null
    (cd server && PGDATABASE=labreserve_perf npx tsx bench/perf.ts | tail -12) || status=1
    (cd server && PGDATABASE=labreserve_perf npx tsx bench/http_load.ts | tail -8) || status=1
fi
exit $status
