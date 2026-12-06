// 列出全部接口（方法与路径），用于核对 docs/接口文档.md
import { buildApp } from '../src/app.js';
import { pool } from '../src/db.js';

const app = await buildApp({ logger: false });
await app.ready();
console.log(app.printRoutes({ commonPrefix: false }));
await app.close();
await pool.end();
