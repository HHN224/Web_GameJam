-- 邮件发送记录：用于幂等去重（同一事件只发一次）与失败排查。
--
-- 权限模型说明（重要）：
--   RLS 策略本身不授予权限。必须先 GRANT SELECT，再靠 is_game_jam_admin() 收窄到管理员，
--   否则就是"策略写了但没生效"的空壳（本仓库 redeem_codes 等表踩过这个坑）。

CREATE TABLE IF NOT EXISTS public.email_log (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        text NOT NULL,
  dedupe_key  text NOT NULL UNIQUE,
  to_user_id  uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  to_email    text NOT NULL,
  subject     text,
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  attempts    int  NOT NULL DEFAULT 0,
  last_error  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  sent_at     timestamptz
);

CREATE INDEX IF NOT EXISTS idx_email_log_created ON public.email_log (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_log_status  ON public.email_log (status, created_at DESC);

ALTER TABLE public.email_log ENABLE ROW LEVEL SECURITY;

-- 只给管理员读（用于回答"谁没收到"）。写入只由 Edge Function 用 service role 完成。
REVOKE ALL ON public.email_log FROM anon, authenticated;
GRANT SELECT ON public.email_log TO authenticated;

DROP POLICY IF EXISTS email_log_admin_read ON public.email_log;
CREATE POLICY email_log_admin_read ON public.email_log
  FOR SELECT TO authenticated
  USING ((SELECT public.is_game_jam_admin()));

COMMENT ON TABLE public.email_log IS
  '组队事务邮件发送记录。dedupe_key 保证同一事件只发一次；status=failed 时允许重试，最多 3 次。';
