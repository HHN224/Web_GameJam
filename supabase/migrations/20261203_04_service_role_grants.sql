-- service_role 授权补充
--
-- 背景：Edge Function 用 service_role 访问数据库。Supabase 托管的库里，
-- 迁移中显式执行过 REVOKE 的表（profiles / teams / team_invitations 等）
-- 并不会自动把权限给回 service_role，于是函数查表返回空，
-- 表现为「队伍不存在」「邀请不存在」这类误导性错误。
--
-- 症状：组队通知邮件全部失败，email_log 里连一条记录都没有；
--       函数返回 404，但数据明明存在。
--
-- 处理：补齐函数所需的表级权限，并为后续新建表设置默认授权。

BEGIN;

GRANT SELECT ON public.teams, public.profiles, public.team_invitations TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.email_log TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.team_notices TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;

-- 后续由 postgres 新建的表默认给 service_role 全部权限
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT ALL ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT ALL ON FUNCTIONS TO service_role;

COMMIT;
