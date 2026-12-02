import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { openDemoDatabase } from './showcase-db.ts'

process.env.GAME_JAM_DEMO_DB = 'memory://'
process.env.GAME_JAM_DEMO_VOTING_SECONDS = '604800'

test('guest votes are private until cutoff and each ballot is recorded once', async () => {
  const db = await openDemoDatabase()
  try {
    const voter = randomUUID()
    const asGuest = async <T,>(statement: string, args: unknown[] = []) => db.transaction(async tx => {
      await tx.exec('set local role anon')
      const { rows } = await tx.query<{ value: T }>(statement, args)
      return rows[0].value
    })
    const view = (id: string | null = null) => asGuest<{
      phase: string
      projects: { id: string }[]
      ballots: { kind: string }[]
      results: { project_id: string; player_votes: number; developer_votes: number; total_votes: number; developer_rank: number; total_rank: number }[] | null
    }>('select public.get_game_jam_showcase($1::uuid) as value', [id])
    const initial = await view()
    const [first, second] = initial.projects
    await db.exec("update game_jam_showcase.projects set published_at = now() - interval '1 hour'")
    const vote = (project: string, kind: string, id = voter) =>
      asGuest<string>('select public.cast_game_jam_vote($1::uuid, $2::text, $3::uuid) as value', [project, kind, id])

    await db.exec("update game_jam_showcase.settings set opens_at = now() + interval '1 day'")
    assert.equal((await view()).phase, 'scheduled')
    assert.equal((await view()).results, null)
    assert.equal(await vote(first.id, 'player'), 'scheduled')
    await db.exec("update game_jam_showcase.settings set opens_at = now() - interval '1 day'")

    assert.equal(await vote(randomUUID(), 'player'), 'unavailable')
    const attempts = await Promise.all([vote(first.id, 'player'), vote(first.id, 'player')])
    assert.deepEqual(attempts.sort(), ['already_recorded', 'recorded'])
    assert.equal(await vote(first.id, 'developer'), 'recorded')
    assert.equal(await vote(second.id, 'developer', randomUUID()), 'recorded')
    const own = await view(voter)
    assert.equal(own.phase, 'open')
    assert.equal(own.results, null)
    assert.deepEqual(own.ballots.map(ballot => ballot.kind).sort(), ['developer', 'player'])
    assert.deepEqual((await view(randomUUID())).ballots, [])
    await assert.rejects(asGuest('select count(*) as value from game_jam_showcase.votes'), { code: '42501' })

    await db.exec("update game_jam_showcase.settings set closes_at = now() - interval '1 second'")
    await db.exec(`
      insert into game_jam_showcase.projects (team_name, title, description, download_url)
      values ('Late team', 'Late entry', 'Added after the deadline', 'https://example.com/game')
    `)
    assert.equal(await vote(second.id, 'player'), 'closed')
    const final = await view()
    assert.equal(final.phase, 'closed')
    assert.deepEqual(final.results?.map(result => [
      result.project_id, result.player_votes, result.developer_votes, result.total_votes,
      result.total_rank,
    ]), [[first.id, 1, 1, 2, 1], [second.id, 0, 1, 1, 2]])
    assert.deepEqual(final.results?.map(result => result.developer_rank), [1, 1])
  } finally {
    await db.close()
  }
})

test('only the team leader can publish, with an atomic legacy submission update', async () => {
  const db = await openDemoDatabase()
  try {
    await db.exec(`
      create schema auth;
      create function auth.uid() returns uuid language sql as $$
        select nullif(current_setting('test.user_id', true), '')::uuid
      $$;
      create table public.teams (id uuid primary key, name text not null, leader_id uuid);
      create table public.submissions (
        team_id uuid primary key, github_url text, submitted_by uuid, submitted_at timestamptz
      );
    `)
    const team = randomUUID()
    const leader = randomUUID()
    await db.query('insert into public.teams values ($1, $2, $3)', [team, '测试队', leader])

    const save = (user: string, title: string, github: string, image: string) => db.transaction(async tx => {
      await tx.exec('set local role authenticated')
      await tx.query("select set_config('test.user_id', $1, true)", [user])
      return tx.query<{ id: string }>('select public.save_game_jam_work($1, $2, $3, $4, $5, $6, $7) as id',
        [team, title, '游戏介绍', 'https://example.com/download', null, [image], github])
    })
    const github = 'https://github.com/example/game'
    const image = 'https://example.com/screenshot.png'
    await assert.rejects(save(randomUUID(), '测试游戏', github, image), { code: '42501' })
    await assert.rejects(save(leader, '测试游戏', github, 'file:///screenshot.png'), { code: '22023' })
    const { rows: [{ id }] } = await save(leader, '测试游戏', github, image)
    const updated = await save(leader, '更新游戏标题', github, image)
    assert.equal(updated.rows[0].id, id)
    await assert.rejects(save(leader, '', 'https://github.com/example/replacement', image), { code: '23514' })
    assert.equal((await db.query<{ github_url: string }>('select github_url from public.submissions')).rows[0].github_url, github)
    assert.equal((await db.query<{ title: string }>('select title from game_jam_showcase.projects where id = $1', [id])).rows[0].title, '更新游戏标题')
  } finally {
    await db.close()
  }
})
