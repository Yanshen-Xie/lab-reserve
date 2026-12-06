import Fastify, { type FastifyServerOptions } from 'fastify';
import fstatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { authPlugin } from './auth.js';
import { config } from './config.js';
import { setFakeNow } from './db.js';
import { errorHandler } from './errors.js';
import './validate.js';
import adminRoutes, { dictionaryRoutes } from './routes/admin.js';
import authRoutes from './routes/auth.js';
import certRoutes from './routes/certs.js';
import deviceRoutes from './routes/devices.js';
import metaRoutes from './routes/meta.js';
import notificationRoutes from './routes/notifications.js';
import reservationRoutes from './routes/reservations.js';
import statsRoutes from './routes/stats.js';
import violationRoutes from './routes/violations.js';
import waitlistRoutes from './routes/waitlist.js';
import { z } from './validate.js';

export async function buildApp(opts: FastifyServerOptions = {}) {
  const app = Fastify({ bodyLimit: 256 * 1024, ...opts });
  app.setErrorHandler(errorHandler);
  await app.register(authPlugin);

  for (const routes of [
    metaRoutes, authRoutes, deviceRoutes, reservationRoutes, waitlistRoutes, certRoutes,
    violationRoutes, notificationRoutes, statsRoutes, adminRoutes, dictionaryRoutes,
  ]) {
    await app.register(routes);
  }

  // 测试环境专用：拨动数据库时钟，模拟"到了签到时间""过了确认时限"等场景
  if (process.env.NODE_ENV === 'test') {
    app.post('/api/test/clock', async (req) => {
      const { now } = z.object({ now: z.string().datetime({ offset: true }) }).parse(req.body);
      await setFakeNow(now);
      return { now };
    });
  }

  // 生产环境下由后端直接托管前端构建产物，前后端同源部署
  if (existsSync(config.webDist)) {
    // 通配模式：每次请求按路径查找文件，前端重新构建后不必重启后端；找不到的路径交给下面的处理器返回 index.html
    await app.register(fstatic, { root: config.webDist });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.status(404).send({ error: 'NOT_FOUND', message: '接口不存在' });
      return reply.sendFile('index.html');
    });
  }
  return app;
}
