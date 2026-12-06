-- 由数据库目录生成数据字典（Markdown）。用法见 scripts/gen_dict.sh
\pset format unaligned
\pset tuples_only on
\pset footer off
SELECT '# 数据字典' || E'\n\n' ||
       '由 scripts/gen_dict.sh 从数据库目录自动生成：表与列的说明来自 database/10_comments.sql，类型、约束、索引来自实际的库结构。' || E'\n';
SELECT string_agg(doc, E'\n' ORDER BY ord) FROM (
  SELECT c.relname AS ord,
    format(E'## %s（%s）\n\n| 列名 | 类型 | 可空 | 默认值 | 说明 |\n|---|---|---|---|---|\n%s\n\n**约束**\n\n%s\n\n**索引**\n\n%s\n',
      c.relname, obj_description(c.oid, 'pg_class'),
      (SELECT string_agg(format('| %s | %s | %s | %s | %s |', a.attname, format_type(a.atttypid, a.atttypmod),
                                CASE WHEN a.attnotnull THEN '否' ELSE '是' END,
                                COALESCE(replace(pg_get_expr(d.adbin, d.adrelid), '|', '\|'), ''),
                                COALESCE(col_description(c.oid, a.attnum), '')), E'\n' ORDER BY a.attnum)
       FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped),
      (SELECT string_agg(format('- %s `%s`：`%s`',
                                CASE con.contype WHEN 'p' THEN '主码' WHEN 'f' THEN '外码' WHEN 'u' THEN '唯一' WHEN 'c' THEN '检查'
                                                 WHEN 'x' THEN '排他' ELSE con.contype::text END,
                                con.conname, replace(pg_get_constraintdef(con.oid), '|', '\|')), E'\n'
                         ORDER BY CASE con.contype WHEN 'p' THEN 1 WHEN 'u' THEN 2 WHEN 'f' THEN 3 WHEN 'x' THEN 4 ELSE 5 END, con.conname)
       FROM pg_constraint con WHERE con.conrelid = c.oid),
      COALESCE((SELECT string_agg(format('- `%s`：`%s`', i.indexname, i.indexdef), E'\n' ORDER BY i.indexname)
                FROM pg_indexes i WHERE i.schemaname = 'public' AND i.tablename = c.relname), '无')
    ) AS doc
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r'
) t;
SELECT E'\n## 视图\n\n| 名称 | 类型 | 说明 |\n|---|---|---|\n' ||
       string_agg(format('| %s | %s | %s |', c.relname, CASE c.relkind WHEN 'm' THEN '物化视图' ELSE '视图' END,
                         COALESCE(obj_description(c.oid, 'pg_class'), '')), E'\n' ORDER BY c.relname)
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('v', 'm');
SELECT E'\n## 存储过程与函数\n\n| 名称 | 参数 | 返回 | 类型 | 以所有者身份执行 |\n|---|---|---|---|---|\n' ||
       string_agg(format('| %s | %s | %s | %s | %s |', p.proname, replace(pg_get_function_arguments(p.oid), '|', '\|'),
                         COALESCE(pg_get_function_result(p.oid), '—'), CASE p.prokind WHEN 'p' THEN '过程' ELSE '函数' END,
                         CASE WHEN p.prosecdef THEN '是' ELSE '否' END), E'\n' ORDER BY p.proname)
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND (p.proname LIKE 'sp\_%' OR p.proname LIKE 'fn\_%');
SELECT E'\n## 触发器\n\n| 表 | 触发器 | 定义 |\n|---|---|---|\n' ||
       string_agg(format('| %s | %s | `%s` |', c.relname, t.tgname, replace(pg_get_triggerdef(t.oid), '|', '\|')), E'\n' ORDER BY c.relname, t.tgname)
FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND NOT t.tgisinternal;
