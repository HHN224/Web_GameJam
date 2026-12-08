revoke select on public.profiles from public, anon, authenticated;
grant select (id,name,email,github_id,role,avatar,themes,preferred_model,bio,discord,twitter,telegram,linkedin,website,team_id,looking_for_team,password_changed,confirmed_attendance,checked_in,approved,created_at) on public.profiles to authenticated;

create function public.admin_registration_list() returns setof jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_game_jam_admin() then raise insufficient_privilege; end if;
  return query select to_jsonb(p) from public.profiles p order by p.created_at desc;
end;
$$;
revoke all on function public.admin_registration_list() from public, anon;
grant execute on function public.admin_registration_list() to authenticated;

create function public.clear_member_search() returns trigger language plpgsql set search_path='' as $$
begin
  if new.team_id is not null then new.looking_for_team := false; end if;
  return new;
end;
$$;
create trigger clear_member_search before insert or update on public.profiles
for each row execute function public.clear_member_search();
update public.profiles set looking_for_team = false where team_id is not null and looking_for_team;

-- Preserve old test receipts while keeping only the first vote for each work active.
alter table game_jam_showcase.votes add column voided boolean not null default false;
with ranked as (
  select ballot_id, row_number() over(partition by voter_id, project_id, is_test order by cast_at, ballot_id) as n
  from game_jam_showcase.votes where voter_id is not null and is_test
)
update game_jam_showcase.votes v set voided=true from ranked r where v.ballot_id=r.ballot_id and r.n>1;
create unique index one_game_jam_vote_per_work on game_jam_showcase.votes(voter_id, project_id, is_test)
where not voided;

create or replace function public.get_game_jam_showcase()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  settings game_jam_showcase.settings%rowtype;
  observed_at timestamptz;
  current_phase text;
  gallery_open boolean;
  voting_test boolean;
  projects jsonb := '[]';
  results jsonb;
  caller uuid := auth.uid();
  remaining integer;
  own_work uuid;
begin
  select * into strict settings from game_jam_showcase.settings for share;
  observed_at := clock_timestamp();
  voting_test := game_jam_showcase.test_voting_open(settings, observed_at);
  current_phase := case when voting_test then 'open'
    else game_jam_showcase.phase(observed_at, settings.opens_at, settings.closes_at) end;
  gallery_open := coalesce(observed_at >= settings.gallery_opens_at, false);

  if gallery_open then
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'team_name', p.team_name, 'authors', p.authors, 'title', p.title,
      'description', p.description, 'download_url', p.download_url,
      'cover_url', p.cover_url, 'screenshots', p.screenshots
    ) order by p.published_at, p.id), '[]'::jsonb)
    into projects from game_jam_showcase.projects p where p.published;
  end if;

  if current_phase = 'open' and caller is not null then
    select greatest(3 - count(*), 0) into remaining from game_jam_showcase.votes v
    where v.voter_id = caller and v.is_test = voting_test and not v.voided;
    select p.id into own_work
    from public.profiles u join game_jam_showcase.projects p on p.team_id = u.team_id and p.published
    where u.id = caller;
  end if;

  if current_phase = 'closed' then
    select coalesce(jsonb_agg(to_jsonb(t) - 'published_at' order by t.published_at, t.project_id), '[]'::jsonb)
    into results from (
      select p.id as project_id, p.published_at,
        count(v.ballot_id) filter (where v.kind = 'player') as player_votes,
        count(v.ballot_id) filter (where v.kind = 'developer') as developer_votes
      from game_jam_showcase.projects p
      left join game_jam_showcase.votes v on v.project_id = p.id and not v.voided and not v.is_test
      where p.published
      group by p.id
    ) t;
  end if;

  return jsonb_build_object(
    'phase', current_phase, 'opens_at', settings.opens_at,
    'closes_at', case when voting_test then least(settings.test_voting_closes_at, settings.opens_at) else settings.closes_at end,
    'gallery_open', gallery_open, 'gallery_opens_at', settings.gallery_opens_at,
    'server_time', observed_at, 'projects', projects, 'results', results,
    'voting_test', voting_test, 'remaining_votes', remaining, 'own_project_id', own_work,
    'voted_project_ids', (select coalesce(jsonb_agg(v.project_id),'[]'::jsonb) from game_jam_showcase.votes v
      where current_phase='open' and v.voter_id=caller and v.is_test=voting_test and not v.voided)
  );
end;
$$;

create or replace function public.cast_game_jam_vote(p_project_id uuid, p_ballot_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  settings game_jam_showcase.settings%rowtype;
  observed_at timestamptz;
  current_phase text;
  voting_test boolean;
  voter_team uuid;
  entry_team uuid;
  remaining integer;
begin
  if caller is null then
    raise exception 'Sign in to vote' using errcode = '42501';
  end if;
  if p_ballot_id is null or p_project_id is null then
    raise exception 'Invalid ballot' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('game-jam-voter:' || caller::text, 0));
  select * into strict settings from game_jam_showcase.settings for share;
  observed_at := clock_timestamp();
  voting_test := game_jam_showcase.test_voting_open(settings, observed_at);
  current_phase := case when voting_test then 'open'
    else game_jam_showcase.phase(observed_at, settings.opens_at, settings.closes_at) end;
  if current_phase = 'open' then
    select greatest(3 - count(*), 0) into remaining from game_jam_showcase.votes v
    where v.voter_id = caller and v.is_test = voting_test and not v.voided;
  end if;

  if exists (
    select 1 from game_jam_showcase.votes
    where project_id = p_project_id and voter_id = caller and is_test = voting_test and not voided
  ) then
    return jsonb_build_object('status', 'already_recorded', 'remaining', remaining);
  end if;
  if current_phase <> 'open' then
    return jsonb_build_object('status', current_phase, 'remaining', null);
  end if;

  select p.team_id into entry_team from game_jam_showcase.projects p
  where p.id = p_project_id and p.published;
  if not found then
    return jsonb_build_object('status', 'unavailable', 'remaining', remaining);
  end if;
  select p.team_id into voter_team from public.profiles p where p.id = caller for share;
  if voter_team is not null and voter_team = entry_team then
    return jsonb_build_object('status', 'own_work', 'remaining', remaining);
  end if;
  if remaining = 0 then
    return jsonb_build_object('status', 'quota_used', 'remaining', 0);
  end if;

  insert into game_jam_showcase.votes (ballot_id, project_id, kind, cast_at, voter_id, is_test)
  values (p_ballot_id, p_project_id, case when voter_team is null then 'player' else 'developer' end,
          observed_at, caller, voting_test)
  on conflict do nothing;
  if not found then
    return jsonb_build_object('status', 'unavailable', 'remaining', remaining);
  end if;
  return jsonb_build_object('status', 'recorded', 'remaining', remaining - 1);
end;
$$;

create or replace function public.list_archived_game_jam_work_counts()
returns table (
  id uuid, title text, team_name text, authors text, published_at timestamptz,
  player_votes bigint, developer_votes bigint, test_player_votes bigint, test_developer_votes bigint
) language plpgsql stable security definer set search_path = '' as $$
declare
  hide_votes boolean;
begin
  if not public.is_game_jam_admin() then
    raise exception 'Only the event administrator can read archived works' using errcode = '42501';
  end if;

  select game_jam_showcase.phase(statement_timestamp(), s.opens_at, s.closes_at) = 'open'
      or game_jam_showcase.test_voting_open(s, statement_timestamp())
    into strict hide_votes from game_jam_showcase.settings s where s.singleton;

  return query
  select p.id, p.title, p.team_name, p.authors, p.published_at,
    case when not hide_votes then count(v.ballot_id) filter (where not v.is_test and v.kind = 'player') end,
    case when not hide_votes then count(v.ballot_id) filter (where not v.is_test and v.kind = 'developer') end,
    case when not hide_votes then count(v.ballot_id) filter (where v.is_test and v.kind = 'player') end,
    case when not hide_votes then count(v.ballot_id) filter (where v.is_test and v.kind = 'developer') end
  from game_jam_showcase.projects p
  left join game_jam_showcase.votes v on v.project_id = p.id and not hide_votes and not v.voided
  where not p.published
  group by p.id
  order by p.published_at desc, p.id;
end;
$$;


alter table game_jam_showcase.projects add column revision integer not null default 1;
create function game_jam_showcase.revise_work() returns trigger language plpgsql set search_path='' as $$
begin
  new.revision := old.revision + 1;
  if new.download_url is distinct from old.download_url and exists (
    select from game_jam_showcase.settings where clock_timestamp() >= submissions_close_at
  ) and not public.is_game_jam_admin() then
    raise exception 'Download link requires approval' using detail='link_locked';
  end if;
  return new;
end;
$$;
create trigger revise_work before update on game_jam_showcase.projects for each row
execute function game_jam_showcase.revise_work();

-- The administrator applies the approved URL directly, incrementing the same revision.
create function public.approve_game_jam_download(p_project_id uuid,p_download_url text,p_expected_url text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not public.is_game_jam_admin() then raise insufficient_privilege; end if;
  if p_download_url is null or p_download_url !~* '^https?://[^[:space:]]+$' then raise invalid_parameter_value; end if;
  update game_jam_showcase.projects set download_url=p_download_url
    where id=p_project_id and published and download_url=p_expected_url;
  if not found then raise exception '作品已变更，请刷新'; end if;
end;
$$;
revoke all on function public.approve_game_jam_download(uuid,text,text) from public, anon;
grant execute on function public.approve_game_jam_download(uuid,text,text) to authenticated;
create or replace function public.get_my_game_jam_work(p_team_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'revision', p.revision, 'id', p.id, 'team_name', p.team_name, 'authors', p.authors, 'title', p.title,
    'description', p.description, 'download_url', p.download_url,
    'cover_url', p.cover_url, 'screenshots', p.screenshots
  )
  from game_jam_showcase.projects p
  join public.teams t on t.id = p.team_id
  where t.id = p_team_id and t.leader_id = auth.uid();
$$;


revoke all on function public.save_game_jam_work(uuid,text,text,text,text,text,text[]), public.save_game_jam_work(uuid,text,text,text,text,text,text[],uuid) from public,anon,authenticated;
create function public.save_game_jam_work(p_team_id uuid,p_title text,p_description text,p_authors text,
  p_download_url text,p_cover_url text,p_screenshots text[],p_project_id uuid,p_revision integer)
returns uuid language plpgsql security definer set search_path='' as $$
begin
  perform from public.teams where id=p_team_id and leader_id=auth.uid() for update;
  if not found then raise insufficient_privilege; end if;
  if (select revision from game_jam_showcase.projects where team_id=p_team_id for update) is distinct from p_revision then
    raise exception 'Work changed' using detail='work_changed';
  end if;
  return public.save_game_jam_work(p_team_id,p_title,p_description,p_authors,p_download_url,p_cover_url,p_screenshots,p_project_id);
end;
$$;
revoke all on function public.save_game_jam_work(uuid,text,text,text,text,text,text[],uuid,integer) from public,anon;
grant execute on function public.save_game_jam_work(uuid,text,text,text,text,text,text[],uuid,integer) to authenticated;

-- Signup retains its own schedule. Team actions also open during formal voting.
alter function public.require_game_jam_open() rename to require_registration_open;
create or replace function public.check_game_jam_signup()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.invited_at is null then perform public.require_registration_open(); end if;
  return new;
end;
$$;
create function public.game_jam_teams_open() returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from public.game_jam_schedule where statement_timestamp() >= opens_at and statement_timestamp() < closes_at)
    or exists(select from game_jam_showcase.settings where statement_timestamp() >= opens_at and statement_timestamp() < closes_at)
$$;
create function public.require_game_jam_open() returns void language plpgsql security definer set search_path='' as $$
begin
  if not public.game_jam_teams_open() then raise exception '当前不在组队开放时间内'; end if;
end;
$$;
revoke all on function public.require_game_jam_open() from public;

create function public.admin_game_jam_downloads() returns table(id uuid,title text,download_url text)
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.is_game_jam_admin() then raise insufficient_privilege; end if;
  return query select p.id,p.title,p.download_url from game_jam_showcase.projects p where p.published order by p.title;
end;
$$;
revoke all on function public.admin_game_jam_downloads() from public, anon;
grant execute on function public.admin_game_jam_downloads() to authenticated;
