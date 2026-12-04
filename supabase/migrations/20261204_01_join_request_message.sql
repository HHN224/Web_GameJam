-- 入队申请留言
--
-- 背景：原先申请加入队伍只能提交一个 UUID，队长在待审批列表里只看到昵称，
-- 无法判断申请人是谁、想做什么。这里增加一段可选留言（≤300 字），
-- 跟随申请一起送达队长（站内三处 + 邮件）。
--
-- 设计：
--   · 留言存在 teams.pending_join_notes（jsonb：user_id → 留言），
--     与既有 pending_joins 数组同生命周期；
--   · 新增独立 RPC request_game_jam_team_join(team_id, message)，
--     不改动既有 update_game_jam_join_request 的签名，避免 PostgREST 重载歧义；
--   · 视图 game_jam_team_directory 只对队长暴露留言（与 pending_joins 的遮蔽逻辑一致）；
--   · 申请结束（批准/拒绝/撤回/踢人）时由触发器自动清理对应留言。

BEGIN;

ALTER TABLE public.teams
  ADD COLUMN IF NOT EXISTS pending_join_notes jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.teams.pending_join_notes IS
  '待处理入队申请的留言：{ "<applicant uuid>": "留言内容" }，申请结束后由触发器清理。';

-- ---------- 申请（可带留言） ----------
CREATE OR REPLACE FUNCTION public.request_game_jam_team_join(
  p_team_id uuid,
  p_message text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  caller uuid := auth.uid();
  msg    text := NULLIF(left(btrim(coalesce(p_message, '')), 300), '');
  team   public.teams%ROWTYPE;
BEGIN
  IF caller IS NULL THEN
    RAISE EXCEPTION '请先登录';
  END IF;

  PERFORM public.require_game_jam_open();

  SELECT * INTO team FROM public.teams WHERE id = p_team_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION '队伍不存在';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = caller AND team_id IS NULL
  ) THEN
    RAISE EXCEPTION '请先完成报名并退出当前队伍';
  END IF;

  IF NOT (caller = ANY(team.pending_joins)) THEN
    UPDATE public.teams
       SET pending_joins = array_append(pending_joins, caller)
     WHERE id = p_team_id;
  END IF;

  IF msg IS NULL THEN
    UPDATE public.teams
       SET pending_join_notes = coalesce(pending_join_notes, '{}'::jsonb) - caller::text
     WHERE id = p_team_id;
  ELSE
    UPDATE public.teams
       SET pending_join_notes = coalesce(pending_join_notes, '{}'::jsonb)
                                || jsonb_build_object(caller::text, msg)
     WHERE id = p_team_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.request_game_jam_team_join(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_game_jam_team_join(uuid, text) TO authenticated;

-- ---------- 申请结束后清理留言 ----------
CREATE OR REPLACE FUNCTION public.clean_pending_join_notes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.pending_joins IS DISTINCT FROM OLD.pending_joins
     AND coalesce(NEW.pending_join_notes, '{}'::jsonb) <> '{}'::jsonb THEN
    NEW.pending_join_notes := coalesce((
      SELECT jsonb_object_agg(e.key, e.value)
      FROM jsonb_each(NEW.pending_join_notes) AS e
      WHERE e.key IN (SELECT u::text FROM unnest(NEW.pending_joins) AS u)
    ), '{}'::jsonb);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_team_pending_joins_clean_notes ON public.teams;
CREATE TRIGGER on_team_pending_joins_clean_notes
  BEFORE UPDATE OF pending_joins ON public.teams
  FOR EACH ROW
  EXECUTE FUNCTION public.clean_pending_join_notes();

-- ---------- 视图：留言仅对队长可见 ----------
CREATE OR REPLACE VIEW public.game_jam_team_directory AS
SELECT t.id, t.name, t.leader_id, t.avatar, t.project_idea, t.created_at,
       CASE WHEN t.leader_id = auth.uid() THEN t.contact_email END AS contact_email,
       CASE WHEN t.leader_id = auth.uid() THEN t.pending_joins
            WHEN auth.uid() = ANY(t.pending_joins) THEN ARRAY[auth.uid()]
            ELSE ARRAY[]::uuid[] END AS pending_joins,
       (SELECT count(*) FROM public.profiles AS p WHERE p.team_id = t.id) AS member_count,
       CASE WHEN t.leader_id = auth.uid() THEN t.pending_join_notes
            ELSE '{}'::jsonb END AS pending_join_notes
FROM public.teams AS t;

COMMIT;
