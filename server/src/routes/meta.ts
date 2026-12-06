import type { FastifyInstance } from 'fastify';
import { query, queryOne } from '../db.js';

/** 前端下拉框、筛选器需要的字典数据 */
export default async function metaRoutes(app: FastifyInstance) {
  app.get('/api/health', async () => {
    const row = await queryOne<{ now: string }>('SELECT fn_now() AS now');
    return { ok: true, dbTime: row?.now };
  });

  app.get('/api/meta', async () => {
    const [departments, labs, categories, certTypes, violationTypes, params, now] = await Promise.all([
      query('SELECT dept_id, code, name FROM department ORDER BY dept_id'),
      query(
        `SELECT l.lab_id, l.name, l.building, l.room, l.dept_id, l.manager_id, u.name AS manager_name,
                (SELECT count(*)::int FROM device d WHERE d.lab_id = l.lab_id AND d.status <> 'retired') AS device_count
         FROM lab l JOIN app_user u ON u.user_id = l.manager_id ORDER BY l.lab_id`,
      ),
      query('SELECT category_id, name, description FROM device_category ORDER BY category_id'),
      query('SELECT cert_type_id, code, name, description, max_level, validity_months FROM cert_type ORDER BY cert_type_id'),
      query('SELECT code, name, default_points, description FROM violation_type ORDER BY default_points DESC'),
      query('SELECT param_key, param_value, description FROM sys_param ORDER BY param_key'),
      queryOne<{ now: string }>('SELECT fn_now() AS now'),
    ]);
    const paramMap = Object.fromEntries(params.map((p) => [p.param_key, Number(p.param_value)]));
    return { departments, labs, categories, certTypes, violationTypes, params: paramMap, now: now?.now };
  });
}
