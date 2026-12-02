create schema game_jam_showcase;
revoke all on schema game_jam_showcase from public, anon, authenticated;

create table game_jam_showcase.settings (
  singleton boolean primary key default true check (singleton),
  opens_at timestamptz,
  closes_at timestamptz,
  check ((opens_at is null and closes_at is null) or
         (opens_at is not null and closes_at is not null and opens_at < closes_at))
);

insert into game_jam_showcase.settings default values;

create table game_jam_showcase.projects (
  id uuid primary key default gen_random_uuid(),
  team_id uuid unique,
  team_name text not null,
  title text not null check (char_length(title) between 1 and 80),
  description text not null check (char_length(description) between 1 and 3000),
  download_url text not null,
  cover_url text,
  screenshots text[] not null default '{}',
  published boolean not null default true,
  published_at timestamptz not null default now()
);

create table game_jam_showcase.votes (
  project_id uuid not null references game_jam_showcase.projects(id),
  kind text not null check (kind in ('player', 'developer')),
  voter_id uuid not null,
  cast_at timestamptz not null default clock_timestamp(),
  primary key (project_id, kind, voter_id)
);

create index game_jam_showcase_voter on game_jam_showcase.votes (voter_id);

alter table game_jam_showcase.settings enable row level security;
alter table game_jam_showcase.projects enable row level security;
alter table game_jam_showcase.votes enable row level security;

create function game_jam_showcase.phase(
  at_time timestamptz, opens_at timestamptz, closes_at timestamptz
) returns text language sql immutable set search_path = '' as $$
  select case
    when opens_at is null or at_time < opens_at then 'scheduled'
    when at_time < closes_at then 'open'
    else 'closed'
  end;
$$;

create function public.get_game_jam_showcase(p_voter_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  settings game_jam_showcase.settings%rowtype;
  observed_at timestamptz;
  current_phase text;
  projects jsonb;
  ballots jsonb;
  results jsonb;
begin
  select * into strict settings from game_jam_showcase.settings for share;
  observed_at := clock_timestamp();
  current_phase := game_jam_showcase.phase(observed_at, settings.opens_at, settings.closes_at);

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'team_id', p.team_id, 'team_name', p.team_name, 'title', p.title,
    'description', p.description, 'download_url', p.download_url,
    'cover_url', p.cover_url, 'screenshots', p.screenshots
  ) order by p.published_at, p.id), '[]'::jsonb)
  into projects from game_jam_showcase.projects p where p.published;

  select coalesce(jsonb_agg(jsonb_build_object('project_id', v.project_id, 'kind', v.kind)), '[]'::jsonb)
  into ballots
  from game_jam_showcase.votes v
  join game_jam_showcase.projects p on p.id = v.project_id and p.published
  where v.voter_id = p_voter_id;

  if current_phase = 'closed' then
    with totals as (
      select p.id as project_id,
        count(v.voter_id) filter (where v.kind = 'player') as player_votes,
        count(v.voter_id) filter (where v.kind = 'developer') as developer_votes,
        count(v.voter_id) as total_votes
      from game_jam_showcase.projects p
      left join game_jam_showcase.votes v on v.project_id = p.id
      where p.published and p.published_at < settings.closes_at
      group by p.id
    ), rankings as (
      select *,
        rank() over (order by player_votes desc) as player_rank,
        rank() over (order by developer_votes desc) as developer_rank,
        rank() over (order by total_votes desc) as total_rank
      from totals
    )
    select coalesce(jsonb_agg(to_jsonb(r) order by r.total_rank, r.project_id), '[]'::jsonb)
    into results from rankings r;
  end if;

  return jsonb_build_object(
    'phase', current_phase, 'opens_at', settings.opens_at, 'closes_at', settings.closes_at,
    'server_time', observed_at, 'projects', projects, 'ballots', ballots, 'results', results
  );
end;
$$;

create function public.cast_game_jam_vote(p_project_id uuid, p_kind text, p_voter_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  settings game_jam_showcase.settings%rowtype;
  observed_at timestamptz;
  current_phase text;
begin
  if p_kind is null or p_kind not in ('player', 'developer') or p_voter_id is null then
    raise exception 'Invalid ballot' using errcode = '22023';
  end if;

  select * into strict settings from game_jam_showcase.settings for update;
  observed_at := clock_timestamp();
  current_phase := game_jam_showcase.phase(observed_at, settings.opens_at, settings.closes_at);
  if current_phase <> 'open' then
    return current_phase;
  end if;

  insert into game_jam_showcase.votes (project_id, kind, voter_id, cast_at)
  select id, p_kind, p_voter_id, observed_at
  from game_jam_showcase.projects
  where id = p_project_id and published
  on conflict do nothing;

  if found then
    return 'recorded';
  end if;
  if exists (
    select 1 from game_jam_showcase.votes v
    join game_jam_showcase.projects p on p.id = v.project_id and p.published
    where v.project_id = p_project_id and v.kind = p_kind and v.voter_id = p_voter_id
  ) then
    return 'already_recorded';
  end if;
  return 'unavailable';
end;
$$;

create function public.save_game_jam_work(
  p_team_id uuid, p_title text, p_description text, p_download_url text,
  p_cover_url text, p_screenshots text[], p_github_url text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  leader uuid := auth.uid();
  selected_team_name text;
  project_id uuid;
begin
  select t.name into selected_team_name from public.teams t where t.id = p_team_id and t.leader_id = leader;
  if not found then
    raise exception 'Only the team leader can publish a work' using errcode = '42501';
  end if;

  if p_download_url is null or p_download_url !~* '^https?://[^[:space:]]+$'
     or (p_cover_url is not null and p_cover_url !~* '^https?://[^[:space:]]+$')
     or coalesce(cardinality(p_screenshots), 0) not between 1 and 6
     or exists (select 1 from unnest(p_screenshots) image where image is null or image !~* '^https?://[^[:space:]]+$')
     or (p_github_url is not null and p_github_url !~ '^https://github[.]com/[^[:space:]]+$') then
    raise exception 'Invalid download, image or repository URL' using errcode = '22023';
  end if;

  if p_github_url is not null then
    insert into public.submissions (team_id, github_url, submitted_by, submitted_at)
    values (p_team_id, p_github_url, leader, now())
    on conflict (team_id) do update set
      github_url = excluded.github_url, submitted_by = excluded.submitted_by, submitted_at = excluded.submitted_at;
  end if;

  insert into game_jam_showcase.projects (team_id, team_name, title, description, download_url, cover_url, screenshots)
  values (p_team_id, selected_team_name, trim(p_title), trim(p_description), p_download_url, p_cover_url, p_screenshots)
  on conflict (team_id) do update set
    team_name = excluded.team_name, title = excluded.title, description = excluded.description,
    download_url = excluded.download_url, cover_url = excluded.cover_url, screenshots = excluded.screenshots
  returning id into project_id;
  return project_id;
end;
$$;

revoke all on function public.get_game_jam_showcase(uuid) from public;
revoke all on function public.cast_game_jam_vote(uuid, text, uuid) from public;
revoke all on function public.save_game_jam_work(uuid, text, text, text, text, text[], text) from public, anon;
grant execute on function public.get_game_jam_showcase(uuid) to anon, authenticated;
grant execute on function public.cast_game_jam_vote(uuid, text, uuid) to anon, authenticated;
grant execute on function public.save_game_jam_work(uuid, text, text, text, text, text[], text) to authenticated;
