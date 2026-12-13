-- 选手票邀请码：一人一码、码绑发码时队伍、一码最多三票。
--
-- 设计口径（与组织者确认）：
--   * 发码对象是发码时仍在队伍中的成员，有没有提交作品都发；
--   * 无队伍的注册用户按规则第八条计入玩家票，不走邀请码；
--   * 邀请码绑定发码时的队伍，队伍后续改组/退队/解散不重绑；
--   * 选手票只统计通过本次邀请码投出的票，与第三方问卷的玩家票分开。
--
-- 站点公布的《活动规则》不变；本迁移只是第八条的执行实现。

begin;

alter table game_jam_showcase.votes add column if not exists vote_code text;
create index if not exists game_jam_showcase_votes_code
  on game_jam_showcase.votes (vote_code) where vote_code is not null;

create table if not exists game_jam_showcase.vote_codes (
  code text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  team_id uuid references public.teams(id) on delete set null,
  votes integer not null default 0 check (votes between 0 and 3),
  created_at timestamptz not null default now(),
  last_vote_at timestamptz,
  used_at timestamptz,
  unique (user_id)
);
create index if not exists game_jam_showcase_vote_codes_team
  on game_jam_showcase.vote_codes (team_id);
alter table game_jam_showcase.vote_codes enable row level security;

alter table game_jam_showcase.settings
  add column if not exists vote_code_opens_at timestamptz not null
    default timestamptz '2026-12-13 20:00:00+08',
  add column if not exists vote_code_closes_at timestamptz not null
    default timestamptz '2026-12-17 00:00:00+08';

-- 邀请码票按发码时队伍认定，不随换队重分类；否则会出现“票被撤销但码的
-- 3 票额度没有返还”的不一致。旧的无码票保持原有重分类行为。
create or replace function game_jam_showcase.reclassify_votes(account_id uuid, current_team uuid)
returns void language sql set search_path = '' as $$
  update game_jam_showcase.votes v
  set kind = case when current_team is null then 'player' else 'developer' end,
      voided = coalesce(p.team_id = current_team, false)
  from game_jam_showcase.projects p, game_jam_showcase.settings s, (select clock_timestamp() as at_time) t
  where v.voter_id = account_id and not v.voided and v.project_id = p.id
    and v.vote_code is null
    and (
      (v.is_test and game_jam_showcase.test_voting_open(s, t.at_time))
      or (not v.is_test and game_jam_showcase.phase(t.at_time, s.opens_at, s.closes_at) = 'open')
    );
$$;

create or replace function game_jam_showcase.new_vote_code()
returns text language sql volatile set search_path = '' as $$
  select 'GJ-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
$$;

-- 管理员：为当前在队的成员补发邀请码；已有码的人不重发、不重绑。
create or replace function public.issue_game_jam_vote_codes()
returns table (
  user_id uuid, name text, email text, team_id uuid, team_name text,
  code text, votes integer, used_at timestamptz, last_vote_at timestamptz, created_at timestamptz
) language plpgsql security definer set search_path = '' as $$
declare
  r record;
  candidate text;
begin
  if not public.is_game_jam_admin() then
    raise exception 'Only the event administrator can issue vote codes' using errcode = '42501';
  end if;

  for r in
    select p.id, p.name, p.team_id, t.name as team_name,
           coalesce(u.email, p.email)::text as email
    from public.profiles p
    join public.teams t on t.id = p.team_id
    left join auth.users u on u.id = p.id
    where p.team_id is not null
  loop
    if not exists (select 1 from game_jam_showcase.vote_codes c where c.user_id = r.id) then
      loop
        candidate := game_jam_showcase.new_vote_code();
        begin
          insert into game_jam_showcase.vote_codes (code, user_id, team_id)
          values (candidate, r.id, r.team_id);
          exit;
        exception when unique_violation then
          -- 码碰撞就重试；user_id 已有码则说明并发补发，直接退出。
          if exists (select 1 from game_jam_showcase.vote_codes c where c.user_id = r.id) then
            exit;
          end if;
        end;
      end loop;
    end if;
  end loop;

  return query
    select c.user_id, p.name, coalesce(u.email, p.email)::text, c.team_id, t.name,
           c.code, c.votes, c.used_at, c.last_vote_at, c.created_at
    from game_jam_showcase.vote_codes c
    join public.profiles p on p.id = c.user_id
    left join auth.users u on u.id = c.user_id
    left join public.teams t on t.id = c.team_id
    order by t.name nulls last, p.name nulls last;
end;
$$;

-- 持码人打开投票页时读取；不返回任何身份/邮箱。
create or replace function public.get_game_jam_vote_code(p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c game_jam_showcase.vote_codes%rowtype;
  s game_jam_showcase.settings%rowtype;
  status text;
  projects jsonb := '[]';
  own uuid;
begin
  select * into c from game_jam_showcase.vote_codes where code = p_code;
  if not found then
    return jsonb_build_object('status', 'invalid');
  end if;

  select * into strict s from game_jam_showcase.settings where singleton;

  status := case
    when c.votes >= 3 then 'used'
    when now() < s.vote_code_opens_at then 'scheduled'
    when now() >= s.vote_code_closes_at then 'closed'
    else 'open'
  end;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'team_name', p.team_name, 'authors', p.authors, 'title', p.title,
    'description', p.description, 'download_url', p.download_url,
    'cover_url', p.cover_url, 'screenshots', p.screenshots
  ) order by p.published_at, p.id), '[]'::jsonb)
  into projects
  from game_jam_showcase.projects p
  where p.published;

  select p.id into own
  from game_jam_showcase.projects p
  where p.team_id = c.team_id and p.published
  limit 1;

  return jsonb_build_object(
    'status', status,
    'team_name', (select t.name from public.teams t where t.id = c.team_id),
    'remaining', greatest(3 - c.votes, 0),
    'projects', projects,
    'voted_project_ids', (
      select coalesce(jsonb_agg(v.project_id), '[]'::jsonb)
      from game_jam_showcase.votes v
      where v.vote_code = c.code and not v.voided
    ),
    'own_project_id', own,
    'opens_at', s.vote_code_opens_at,
    'closes_at', s.vote_code_closes_at,
    'server_time', now()
  );
end;
$$;

-- 匿名可调用（邀请码就是凭证），服务端强制三票、每件一票、本队回避。
create or replace function public.cast_game_jam_vote_with_code(
  p_code text, p_project_id uuid, p_ballot_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c game_jam_showcase.vote_codes%rowtype;
  s game_jam_showcase.settings%rowtype;
  observed_at timestamptz := clock_timestamp();
  entry_team uuid;
  remaining integer;
begin
  if p_code is null or p_project_id is null or p_ballot_id is null then
    raise exception 'Invalid ballot' using errcode = '22023';
  end if;

  select * into c from game_jam_showcase.vote_codes where code = p_code for update;
  if not found then
    return jsonb_build_object('status', 'invalid', 'remaining', null);
  end if;

  select * into strict s from game_jam_showcase.settings where singleton;
  remaining := greatest(3 - c.votes, 0);

  if observed_at < s.vote_code_opens_at then
    return jsonb_build_object('status', 'scheduled', 'remaining', remaining);
  end if;
  if observed_at >= s.vote_code_closes_at then
    return jsonb_build_object('status', 'closed', 'remaining', remaining);
  end if;
  if c.votes >= 3 then
    return jsonb_build_object('status', 'quota_used', 'remaining', 0);
  end if;

  -- 同一账号（无论走哪条路径）对同一作品只算一票。
  if exists (
    select 1 from game_jam_showcase.votes v
    where v.voter_id = c.user_id and v.project_id = p_project_id and not v.voided
  ) then
    return jsonb_build_object('status', 'already_recorded', 'remaining', remaining);
  end if;

  select p.team_id into entry_team
  from game_jam_showcase.projects p
  where p.id = p_project_id and p.published;
  if not found then
    return jsonb_build_object('status', 'unavailable', 'remaining', remaining);
  end if;
  if c.team_id is not null and c.team_id = entry_team then
    return jsonb_build_object('status', 'own_work', 'remaining', remaining);
  end if;

  insert into game_jam_showcase.votes
    (ballot_id, project_id, kind, cast_at, voter_id, is_test, vote_code, voided)
  values
    (p_ballot_id, p_project_id, 'developer', observed_at, c.user_id, false, c.code, false)
  on conflict do nothing;
  if not found then
    return jsonb_build_object('status', 'unavailable', 'remaining', remaining);
  end if;

  update game_jam_showcase.vote_codes
  set votes = votes + 1,
      last_vote_at = observed_at,
      used_at = case when votes + 1 >= 3 then observed_at else used_at end
  where code = c.code;

  return jsonb_build_object('status', 'recorded', 'remaining', remaining - 1);
end;
$$;

create or replace function public.admin_game_jam_vote_codes()
returns table (
  user_id uuid, name text, email text, team_id uuid, team_name text,
  code text, votes integer, used_at timestamptz, last_vote_at timestamptz, created_at timestamptz
) language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_game_jam_admin() then
    raise exception 'Only the event administrator can read vote codes' using errcode = '42501';
  end if;
  return query
    select c.user_id, p.name, coalesce(u.email, p.email)::text, c.team_id, t.name,
           c.code, c.votes, c.used_at, c.last_vote_at, c.created_at
    from game_jam_showcase.vote_codes c
    join public.profiles p on p.id = c.user_id
    left join auth.users u on u.id = c.user_id
    left join public.teams t on t.id = c.team_id
    order by t.name nulls last, p.name nulls last;
end;
$$;

create or replace function public.admin_game_jam_vote_results()
returns table (project_id uuid, title text, team_name text, developer_votes bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_game_jam_admin() then
    raise exception 'Only the event administrator can read vote results' using errcode = '42501';
  end if;
  return query
    select p.id, p.title, p.team_name,
      count(v.ballot_id) filter (
        where not v.is_test and not v.voided and v.kind = 'developer' and v.vote_code is not null
      )
    from game_jam_showcase.projects p
    left join game_jam_showcase.votes v on v.project_id = p.id
    where p.published
    group by p.id, p.title, p.team_name
    order by 4 desc, p.title;
end;
$$;

create or replace function public.admin_game_jam_vote_summary()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  total_codes integer;
  used_codes integer;
  total_votes integer;
  voters integer;
  opens_at timestamptz;
  closes_at timestamptz;
begin
  if not public.is_game_jam_admin() then
    raise exception 'Only the event administrator can read vote summary' using errcode = '42501';
  end if;
  select count(*), count(*) filter (where votes > 0),
         count(distinct user_id) filter (where votes > 0)
  into total_codes, used_codes, voters
  from game_jam_showcase.vote_codes;
  select count(*) into total_votes
  from game_jam_showcase.votes
  where vote_code is not null and not voided and not is_test and kind = 'developer';
  select s.vote_code_opens_at, s.vote_code_closes_at into opens_at, closes_at
  from game_jam_showcase.settings s where s.singleton;
  return jsonb_build_object(
    'codes', total_codes, 'used_codes', used_codes, 'votes', total_votes, 'voters', voters,
    'opens_at', opens_at, 'closes_at', closes_at
  );
end;
$$;

revoke all on function public.issue_game_jam_vote_codes() from public, anon, authenticated;
grant execute on function public.issue_game_jam_vote_codes() to authenticated;

revoke all on function public.get_game_jam_vote_code(text) from public, anon, authenticated;
grant execute on function public.get_game_jam_vote_code(text) to anon, authenticated;

revoke all on function public.cast_game_jam_vote_with_code(text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.cast_game_jam_vote_with_code(text, uuid, uuid) to anon, authenticated;

revoke all on function public.admin_game_jam_vote_codes() from public, anon, authenticated;
grant execute on function public.admin_game_jam_vote_codes() to authenticated;

revoke all on function public.admin_game_jam_vote_results() from public, anon, authenticated;
grant execute on function public.admin_game_jam_vote_results() to authenticated;

revoke all on function public.admin_game_jam_vote_summary() from public, anon, authenticated;
grant execute on function public.admin_game_jam_vote_summary() to authenticated;

commit;
