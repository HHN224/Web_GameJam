-- Works can be displayed while first submissions are still open.
alter table game_jam_showcase.settings
  drop constraint settings_check,
  add column survey_url text,
  add column survey_qr_url text;

update game_jam_showcase.settings
set gallery_opens_at = least(gallery_opens_at, now()), work_submissions_enabled = true
where singleton;

-- Keep the ballot implementations and history, but remove both client entry points
-- independently of the test and official voting schedules.
revoke execute on function public.cast_game_jam_vote(uuid, uuid),
  public.cast_game_jam_vote(uuid, text, uuid) from public, anon, authenticated, service_role;

create or replace function public.get_game_jam_showcase()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'phase', 'paused', 'opens_at', null, 'closes_at', null,
    'gallery_open', coalesce(s.gallery_opens_at <= now(), false),
    'gallery_opens_at', s.gallery_opens_at, 'server_time', now(),
    'projects', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'team_name', p.team_name, 'authors', p.authors, 'title', p.title,
      'description', p.description, 'download_url', p.download_url,
      'cover_url', p.cover_url, 'screenshots', p.screenshots
    ) order by p.published_at, p.id), '[]'::jsonb)
    from game_jam_showcase.projects p where p.published and s.gallery_opens_at <= now()),
    'survey_url', s.survey_url, 'survey_qr_url', s.survey_qr_url,
    'results', null, 'remaining_votes', null, 'voting_test', false
  ) from game_jam_showcase.settings s where s.singleton;
$$;
