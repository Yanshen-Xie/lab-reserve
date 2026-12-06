import { buildApp } from './app.js';
import { config } from './config.js';
import { pool, query, queryOne } from './db.js';

const app = await buildApp({ logger: { level: 'info' } });
if (config.jwtSecret === 'please-change-me') {
  app.log.warn('JWT_SECRET 仍是默认值，部署时请在 server/.env 中改成随机长字符串');
}

// 定时任务：每分钟判定爽约、失效超时的审批与候补名额、自动签退；每 10 分钟刷新统计物化视图。
// 过程内部用 FOR UPDATE SKIP LOCKED，多实例同时执行也不会重复处理。
let jobTimer: NodeJS.Timeout | undefined;
let statsTimer: NodeJS.Timeout | undefined;
if (config.jobIntervalMs > 0) {
  const runJobs = async () => {
    try {
      const row = await queryOne<{ r: Record<string, number> }>('SELECT sp_run_jobs() AS r');
      if (row && Object.values(row.r).some((n) => n > 0)) app.log.info({ jobs: row.r }, '定时任务处理结果');
    } catch (err) {
      app.log.error({ err }, '定时任务执行失败');
    }
  };
  const refreshStats = async () => {
    try {
      await query('CALL sp_refresh_stats()');
    } catch (err) {
      app.log.error({ err }, '刷新统计失败');
    }
  };
  void runJobs();
  void refreshStats();
  jobTimer = setInterval(runJobs, config.jobIntervalMs);
  statsTimer = setInterval(refreshStats, config.statsRefreshMs);
}

const shutdown = async () => {
  clearInterval(jobTimer);
  clearInterval(statsTimer);
  await app.close();
  await pool.end();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ host: config.host, port: config.port });
