// 从应用配置读取连接参数，命令行变量优先，测试库由下方单独指定。
import './src/config.js';
import { defineConfig } from 'vitest/config';

// 测试时钟：以"两周后的周一 08:00（北京时间）"为第 0 天，与数据库测试 database/tests 的约定一致
function baseMonday(): string {
  const now8 = new Date(Date.now() + 8 * 3600_000);
  const isoDow = (now8.getUTCDay() + 6) % 7;
  const monday = new Date(Date.UTC(now8.getUTCFullYear(), now8.getUTCMonth(), now8.getUTCDate() - isoDow + 14));
  return monday.toISOString().slice(0, 10);
}

const base = baseMonday();

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: 'test',
      PGDATABASE: process.env.TEST_PGDATABASE ?? 'labreserve_test',
      // 接口测试同样用受限的应用账号连库，验证授权足够完成全部业务
      APP_PGUSER: process.env.APP_PGUSER ?? 'labres_app',
      APP_PGPASSWORD: process.env.APP_PGPASSWORD ?? 'labres_app_2026',
      BASE_MONDAY: base,
      FAKE_NOW: `${base}T08:00:00+08:00`,
    },
  },
});
