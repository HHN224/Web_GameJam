-- 比赛主题公布
--
-- 需求：主题先定好，在 2026-12-06 08:00（北京时间）于网站公布，
-- 同时给所有报名选手群发邮件。
--
-- 设计要点：
--   · 主题与发布时间存在 game_jam_schedule（单行配置表）；
--   · 公开 RPC get_game_jam_theme() 只在「到达发布时间」之后返回主题文本，
--     因此网页可以提前部署、到点自动出现，无需人工操作；
--   · 邮件端同样以 theme_published_at 作为闸门（见 Edge Function announce_theme），
--     即便有人提前触发也不会发出去；
--   · 每位收件人的幂等键写在 email_log.dedupe_key（theme:<user_id>），
--     重复触发不会重复发信。

BEGIN;

ALTER TABLE public.game_jam_schedule
  ADD COLUMN IF NOT EXISTS theme text,
  ADD COLUMN IF NOT EXISTS theme_published_at timestamptz;

COMMENT ON COLUMN public.game_jam_schedule.theme IS
  '比赛主题（一句话）。配合 theme_published_at 到点自动公开。';
COMMENT ON COLUMN public.game_jam_schedule.theme_published_at IS
  '主题公开时间；早于该时刻时，公开 RPC 返回 NULL、邮件函数拒绝发送。';

-- 公开读取：未到时间返回 NULL，避免提前泄露
CREATE OR REPLACE FUNCTION public.get_game_jam_theme()
RETURNS TABLE (theme text, published_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
           WHEN s.theme IS NOT NULL
            AND s.theme_published_at IS NOT NULL
            AND s.theme_published_at <= now()
           THEN s.theme
           ELSE NULL
         END,
         s.theme_published_at
  FROM public.game_jam_schedule AS s;
$$;

-- Edge Function 以 service_role 读取本表；该表此前只 REVOKE 未回授，需显式补上。
GRANT SELECT ON public.game_jam_schedule TO service_role;

REVOKE ALL ON FUNCTION public.get_game_jam_theme() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_game_jam_theme() TO anon, authenticated;

COMMIT;
