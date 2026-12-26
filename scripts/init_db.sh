#!/usr/bin/env bash
# 重建数据库结构。用法：
#   scripts/init_db.sh          只建结构和基础数据（参数、状态机、违规类型）
#   scripts/init_db.sh --seed   另外导入演示用的基础数据（院系、用户、设备、证书），测试库用这个
#   scripts/init_db.sh --demo   在 --seed 基础上，用真实存储过程模拟最近 6 周的使用历史
# 连接参数取自标准环境变量 PGHOST / PGPORT / PGUSER / PGDATABASE / PGPASSWORD
set -euo pipefail
cd "$(dirname "$0")/.."
export PGOPTIONS="-c client_min_messages=warning"
PSQL=(psql -X -v ON_ERROR_STOP=1 -q)

echo "重建 public 模式 ..."
"${PSQL[@]}" -c "DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;"
for f in database/01_schema.sql database/02_functions.sql database/03_triggers.sql \
         database/04_views.sql database/05_indexes.sql database/06_reference_data.sql database/11_slot_recommendations.sql; do
    echo "执行 $f"
    "${PSQL[@]}" -f "$f"
done

# 应用账号存在时（见 database/00_roles.sql）执行最小权限授权
if [[ "$("${PSQL[@]}" -tAc "SELECT 1 FROM pg_roles WHERE rolname = 'labres_app'")" == "1" ]]; then
    echo "执行 database/09_security.sql（应用账号授权）"
    "${PSQL[@]}" -f database/09_security.sql
else
    echo "提示：未找到应用账号 labres_app，跳过授权。需要时用超级用户执行 database/00_roles.sql 后重跑本脚本。"
fi
echo "执行 database/10_comments.sql"
"${PSQL[@]}" -f database/10_comments.sql

if [[ "${1:-}" == "--seed" || "${1:-}" == "--demo" ]]; then
    echo "导入演示数据 database/07_seed_demo.sql"
    "${PSQL[@]}" -f database/07_seed_demo.sql
fi
if [[ "${1:-}" == "--demo" ]]; then
    echo "模拟使用历史 database/08_simulate_history.sql（约 1 分钟）"
    "${PSQL[@]}" -f database/08_simulate_history.sql
fi
echo "完成。"
