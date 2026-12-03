-- 入队申请结果通知：让申请人在被通过/被婉拒后得到明确反馈。
--
-- 设计要点：
--   · 由触发器在 teams.pending_joins 发生变化时写入，无需改写已有的 RPC；
--   · 区分「申请人自己撤回」与「队长处理」：触发器内可用 auth.uid() 拿到调用者，
--     若被移出 pending_joins 的人正是调用者本人，则视为撤回，不写通知；
--   · 结果判定：此刻该用户的 profiles.team_id 已等于本队 → approved，否则 rejected；
--   · 通知持久化，客户端读取未读（seen_at is null）后展示并把 seen_at 置为当前时间。

CREATE TABLE IF NOT EXISTS public.team_join_notices (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  team_id    uuid REFERENCES public.teams(id) ON DELETE SET NULL,
  team_name  text,
  result     text NOT NULL CHECK (result IN ('approved', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  seen_at    timestamptz
);

CREATE INDEX IF NOT EXISTS idx_join_notices_unseen
  ON public.team_join_notices (user_id, created_at DESC)
  WHERE seen_at IS NULL;

ALTER TABLE public.team_join_notices ENABLE ROW LEVEL SECURITY;

-- 列级授权限制可写字段，RLS 策略限制只能操作自己的通知。
REVOKE ALL ON public.team_join_notices FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE (seen_at) ON public.team_join_notices TO authenticated;
GRANT ALL ON public.team_join_notices TO service_role;

DROP POLICY IF EXISTS join_notices_select_own ON public.team_join_notices;
CREATE POLICY join_notices_select_own ON public.team_join_notices
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS join_notices_update_own ON public.team_join_notices;
CREATE POLICY join_notices_update_own ON public.team_join_notices
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- ---------- 触发器 ----------
CREATE OR REPLACE FUNCTION public.notify_join_decision()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  removed uuid;
  actor   uuid := auth.uid();
  res     text;
BEGIN
  -- 只在 pending_joins 真的变化时处理（避免保存队名等无关更新触发）
  IF NEW.pending_joins IS NOT DISTINCT FROM OLD.pending_joins THEN
    RETURN NEW;
  END IF;

  FOR removed IN
    SELECT unnest(OLD.pending_joins)
    EXCEPT
    SELECT unnest(NEW.pending_joins)
  LOOP
    -- 申请人自己撤回申请：不给本人发"被拒"通知
    CONTINUE WHEN removed IS NOT DISTINCT FROM actor;

    SELECT CASE
             WHEN EXISTS (
               SELECT 1 FROM public.profiles p
               WHERE p.id = removed AND p.team_id = NEW.id
             ) THEN 'approved'
             ELSE 'rejected'
           END
      INTO res;

    INSERT INTO public.team_join_notices (user_id, team_id, team_name, result)
    VALUES (removed, NEW.id, NEW.name, res);
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_team_pending_joins_change ON public.teams;
CREATE TRIGGER on_team_pending_joins_change
  AFTER UPDATE OF pending_joins ON public.teams
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_join_decision();
