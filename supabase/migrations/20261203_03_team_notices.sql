BEGIN;

-- 组队事件通知扩展：除了「通过/婉拒」，还要覆盖「被移出队伍」「队伍解散」。
--
-- 三种事件的实现位置不同：
--   · 通过 / 婉拒          → teams.pending_joins 变化（既有触发器 notify_join_decision）
--   · 被移出 / 自行退出     → profiles.team_id 由非空变空
--   · 队伍解散            → teams 行被删除（队长走 leave_team，管理员直接 DELETE）
--                          通知必须在 BEFORE DELETE 里发，见下方说明
--
-- 为避免"解散"被误判成一串"被移出"，解散流程用会话级 GUC app.disbanding_team 做标记，
-- profiles 触发器看到该标记时直接跳过，由 teams 的 DELETE 触发器统一发通知。

-- ---------- 1. 表更名并放宽 result 取值 ----------
ALTER TABLE IF EXISTS public.team_join_notices RENAME TO team_notices;

-- 更名保留原有授权。收回早期版本 02 曾授予的整表 UPDATE 权限。
REVOKE UPDATE ON public.team_notices FROM PUBLIC, anon, authenticated;
GRANT UPDATE (seen_at) ON public.team_notices TO authenticated;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.team_notices'::regclass
      AND conname = 'team_join_notices_result_check'
  ) THEN
    ALTER TABLE public.team_notices DROP CONSTRAINT team_join_notices_result_check;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.team_notices'::regclass
      AND conname = 'team_notices_result_check'
  ) THEN
    ALTER TABLE public.team_notices
      ADD CONSTRAINT team_notices_result_check
      CHECK (result IN ('approved', 'rejected', 'kicked', 'team_disbanded'));
  END IF;
END
$$;

COMMENT ON TABLE public.team_notices IS
  '组队事件通知：入队结果、被移出、队伍解散。由触发器写入，用户只能读自己的并把 seen_at 置位。';

-- ---------- 2. 既有触发器改用新表名 ----------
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
  IF NEW.pending_joins IS NOT DISTINCT FROM OLD.pending_joins THEN
    RETURN NEW;
  END IF;

  FOR removed IN
    SELECT unnest(OLD.pending_joins)
    EXCEPT
    SELECT unnest(NEW.pending_joins)
  LOOP
    CONTINUE WHEN removed IS NOT DISTINCT FROM actor;  -- 申请人自己撤回

    SELECT CASE
             WHEN EXISTS (
               SELECT 1 FROM public.profiles p
               WHERE p.id = removed AND p.team_id = NEW.id
             ) THEN 'approved'
             ELSE 'rejected'
           END
      INTO res;

    INSERT INTO public.team_notices (user_id, team_id, team_name, result)
    VALUES (removed, NEW.id, NEW.name, res);
  END LOOP;

  RETURN NEW;
END;
$$;

-- ---------- 3. 成员被移出 / 自行退出 ----------
CREATE OR REPLACE FUNCTION public.notify_member_removed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor   uuid := auth.uid();
  team_nm text;
BEGIN
  -- 只关心「离开了某支队伍」
  IF OLD.team_id IS NULL OR NEW.team_id IS NOT NULL THEN
    RETURN NEW;
  END IF;

  -- 自己主动退出：无需通知（自己做的动作）
  IF NEW.id IS NOT DISTINCT FROM actor THEN
    RETURN NEW;
  END IF;

  -- 解散流程会自行处理，避免误判成一串"被移出"
  IF current_setting('app.disbanding_team', true) = OLD.team_id::text THEN
    RETURN NEW;
  END IF;

  SELECT name INTO team_nm FROM public.teams WHERE id = OLD.team_id;

  -- 队伍已不存在（例如先删队后清成员）：按解散处理
  INSERT INTO public.team_notices (user_id, team_id, team_name, result)
  VALUES (NEW.id,
          CASE WHEN team_nm IS NULL THEN NULL ELSE OLD.team_id END,
          COALESCE(team_nm, '原队伍'),
          CASE WHEN team_nm IS NULL THEN 'team_disbanded' ELSE 'kicked' END);

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_profile_team_left ON public.profiles;
CREATE TRIGGER on_profile_team_left
  AFTER UPDATE OF team_id ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_member_removed();

-- ---------- 4. 队伍解散 ----------
CREATE OR REPLACE FUNCTION public.notify_team_disbanded()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor uuid := auth.uid();
  m     record;
BEGIN
  -- 仍在队里的成员（管理员直接删表的场景下，他们还没有被清空 team_id）
  FOR m IN
    SELECT id FROM public.profiles
    WHERE team_id = OLD.id
      AND id IS DISTINCT FROM actor          -- 队长自己解散时不通知自己
  LOOP
    -- 父行已删除，team_id 必须置空（否则违反外键），队名已冗余保存
    INSERT INTO public.team_notices (user_id, team_id, team_name, result)
    VALUES (m.id, NULL, OLD.name, 'team_disbanded');
  END LOOP;

  -- 清理悬挂的 team_id，并标记为解散流程，避免 profiles 触发器重复发"被移出"
  PERFORM set_config('app.disbanding_team', OLD.id::text, true);
  UPDATE public.profiles SET team_id = NULL WHERE team_id = OLD.id;
  PERFORM set_config('app.disbanding_team', '', true);

  RETURN OLD;
END;
$$;

-- 必须是 BEFORE DELETE：profiles.team_id 上有 ON DELETE SET NULL 外键，
-- 一旦进入 AFTER DELETE，成员的 team_id 已被数据库清空，就查不到人、也拿不到队名。
DROP TRIGGER IF EXISTS on_team_deleted ON public.teams;
CREATE TRIGGER on_team_deleted
  BEFORE DELETE ON public.teams
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_team_disbanded();

-- ---------- 5. 队长解散改为"直接删队"，由上面的触发器统一收尾 ----------
CREATE OR REPLACE FUNCTION public.leave_team(p_team_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_leader uuid;
  v_caller uuid := auth.uid();
BEGIN
  IF v_caller IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  PERFORM public.require_game_jam_open();
  PERFORM 1 FROM public.teams WHERE id = p_team_id FOR UPDATE;

  SELECT leader_id INTO v_leader FROM public.teams WHERE id = p_team_id;
  IF v_leader IS NULL THEN RAISE EXCEPTION 'Team not found'; END IF;

  IF v_leader = v_caller THEN
    -- 删队即解散：成员清退与通知由 on_team_deleted 触发器完成
    DELETE FROM public.teams WHERE id = p_team_id;
  ELSE
    UPDATE public.profiles SET team_id = NULL
      WHERE id = v_caller AND team_id = p_team_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.leave_team(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.leave_team(uuid) TO authenticated;

COMMIT;
