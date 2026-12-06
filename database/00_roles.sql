-- =====================================================================
-- 00_roles.sql：数据库角色（需要超级用户执行一次，整个实例共用）
--   labres      库的所有者，建表、建过程、跑测试
--   labres_app  后端应用使用的账号，权限受限（授权见 09_security.sql）
-- 用法：psql -U postgres -v app_password=改成实际密码 -f database/00_roles.sql
-- =====================================================================
\if :{?app_password}
\else
\set app_password labres_app_2026
\endif
SELECT format('CREATE ROLE labres_app LOGIN PASSWORD %L', :'app_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'labres_app') \gexec
-- 让所有者可以 SET ROLE labres_app，用于权限测试（database/tests/t08_security.sql）
GRANT labres_app TO labres;
