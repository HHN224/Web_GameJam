-- Count the works that were eligible at close, even if their team later disbands.
alter table game_jam_showcase.projects add column withdrawn_at timestamptz;
create function game_jam_showcase.record_withdrawal() returns trigger
language plpgsql set search_path='' as $$
begin
  new.withdrawn_at := clock_timestamp();
  return new;
end;
$$;
create trigger record_withdrawal before update of published on game_jam_showcase.projects
for each row when (old.published and not new.published) execute function game_jam_showcase.record_withdrawal();

-- The preceding on_team_deleted trigger clears the memberships first.
create function game_jam_showcase.withdraw_disbanded_team() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  update game_jam_showcase.projects set published=false, team_id=null where team_id=old.id;
  return old;
end;
$$;
create trigger withdraw_disbanded_team before delete on public.teams
for each row execute function game_jam_showcase.withdraw_disbanded_team();

create function game_jam_showcase.reclassify_votes(account_id uuid, current_team uuid) returns void
language sql set search_path='' as $$
  update game_jam_showcase.votes v
  set kind = case when current_team is null then 'player' else 'developer' end,
      voided = coalesce(p.team_id=current_team,false)
  from game_jam_showcase.projects p, game_jam_showcase.settings s, (select clock_timestamp() as at_time) t
  where v.voter_id=account_id and not v.voided and v.project_id=p.id and (
    (v.is_test and game_jam_showcase.test_voting_open(s, t.at_time))
    or (not v.is_test and game_jam_showcase.phase(t.at_time,s.opens_at,s.closes_at)='open')
  );
$$;
create function game_jam_showcase.sync_membership_ballots() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform game_jam_showcase.reclassify_votes(new.id,new.team_id);
  return new;
end;
$$;
create trigger sync_membership_ballots after update of team_id on public.profiles
for each row when (old.team_id is distinct from new.team_id)
execute function game_jam_showcase.sync_membership_ballots();

select game_jam_showcase.reclassify_votes(p.id,p.team_id) from public.profiles p
where exists(select from game_jam_showcase.votes v where v.voter_id=p.id and not v.voided);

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
  entry_available boolean;
  remaining integer;
begin
  if caller is null then
    raise exception 'Sign in to vote' using errcode = '42501';
  end if;
  if p_ballot_id is null or p_project_id is null then
    raise exception 'Invalid ballot' using errcode = '22023';
  end if;

  -- A membership change and all votes for one account share this lock.
  select p.team_id into strict voter_team from public.profiles p where p.id = caller for update;
  select * into strict settings from game_jam_showcase.settings for share;
  select p.team_id into entry_team from game_jam_showcase.projects p
    where p.id=p_project_id and p.published for share;
  entry_available := found;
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

  if not entry_available then
    return jsonb_build_object('status', 'unavailable', 'remaining', remaining);
  end if;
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
      select p.id as project_id, p.title, p.published_at,
        count(v.ballot_id) filter (where v.kind = 'player') as player_votes,
        count(v.ballot_id) filter (where v.kind = 'developer') as developer_votes
      from game_jam_showcase.projects p
      left join game_jam_showcase.votes v on v.project_id = p.id and not v.voided and not v.is_test
      where p.published_at < settings.closes_at
        and (p.published or p.withdrawn_at >= settings.closes_at)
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
