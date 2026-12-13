import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { openDemoDatabase } from './showcase-db.ts'

process.env.GAME_JAM_DEMO_DB = 'memory://'

type Database = Awaited<ReturnType<typeof openDemoDatabase>>

test('notification migrations restrict read receipts to their owner and preserve team disbanding', async () => {
  const db = await openDemoDatabase()
  const leader = randomUUID()
  const member = randomUUID()
  const team = randomUUID()
  const ownNotice = randomUUID()
  const otherNotice = randomUUID()
  const migrations = new URL('../supabase/migrations/', import.meta.url)

  async function asMember<T>(statement: string, args: unknown[]) {
    return db.transaction(async tx => {
      await tx.exec('set local role authenticated')
      await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [member])
      return (await tx.query<T>(statement, args)).rows
    })
  }

  async function checkPermissions(table: 'team_join_notices' | 'team_notices') {
    const { rows } = await db.query<{ column_name: string }>(`
      select column_name from information_schema.columns
      where table_schema = 'public' and table_name = $1
        and has_column_privilege('authenticated', 'public.' || $1, column_name, 'UPDATE')
    `, [table])
    assert.deepEqual(rows.map(row => row.column_name), ['seen_at'])
    assert.deepEqual(await asMember(`select id from public.${table}`, []), [{ id: ownNotice }])
    assert.deepEqual(await asMember(`update public.${table} set seen_at = now() where id = $1 returning id`, [ownNotice]), [{ id: ownNotice }])
    assert.deepEqual(await asMember(`update public.${table} set seen_at = now() where id = $1 returning id`, [otherNotice]), [])
    await assert.rejects(asMember(`update public.${table} set result = 'rejected' where id = $1`, [ownNotice]), { code: '42501' })
  }

  try {
    await db.exec(`
      create role service_role;
      create function public.is_game_jam_admin() returns boolean language sql as $$ select false $$;
      create function public.require_game_jam_open() returns void language plpgsql as $$ begin return; end $$;
      create table public.profiles (id uuid primary key, team_id uuid references public.teams on delete set null);
      alter table public.teams add column pending_joins uuid[] not null default '{}';
    `)
    await db.query("insert into public.teams (id, name, leader_id) values ($1, '验收队', $2)", [team, leader])
    await db.query('insert into public.profiles values ($1, $3), ($2, $3)', [leader, member, team])
    await db.exec(await readFile(new URL('20261203_01_email_log.sql', migrations), 'utf8'))
    await db.exec(await readFile(new URL('20261203_02_join_notices.sql', migrations), 'utf8'))
    await db.query(`
      insert into public.team_join_notices (id, user_id, team_id, result)
      values ($1, $3, $5, 'approved'), ($2, $4, $5, 'approved')
    `, [ownNotice, otherNotice, member, leader, team])
    await checkPermissions('team_join_notices')

    await db.exec('grant update on public.team_join_notices to authenticated')
    await db.exec(await readFile(new URL('20261203_03_team_notices.sql', migrations), 'utf8'))
    await checkPermissions('team_notices')
    await db.transaction(async tx => {
      await tx.exec('set local role authenticated')
      await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [leader])
      await tx.query('select public.leave_team($1)', [team])
    })
    const { rows } = await db.query('select user_id, team_name from public.team_notices where result = $1', ['team_disbanded'])
    assert.deepEqual(rows, [{ user_id: member, team_name: '验收队' }])
    assert.deepEqual((await db.query('select team_id from public.profiles')).rows, [{ team_id: null }, { team_id: null }])
    assert.deepEqual((await db.query('select id from public.teams where id = $1', [team])).rows, [])
  } finally {
    await db.close()
  }
})

async function installAdminRoles(db: Database, admin: string) {
  const migration = await readFile(new URL('../supabase/migrations/20261201_01_game_jam.sql', import.meta.url), 'utf8')
  await db.exec('create table auth.users (id uuid primary key)')
  await db.exec(migration.slice(migration.indexOf('CREATE TABLE public.game_jam_admins'),
    migration.indexOf('CREATE TABLE public.game_jam_schedule')))
  await db.query('insert into auth.users values ($1)', [admin])
  await db.query('insert into public.game_jam_admins values ($1)', [admin])
}

function asGuest<T>(db: Database, statement: string, args: unknown[] = []) {
  return db.transaction(async tx => {
    await tx.exec('set local role anon')
    const { rows } = await tx.query<{ value: T }>(statement, args)
    return rows[0].value
  })
}

function getShowcase(db: Database) {
  return asGuest<{
    phase: string
    gallery_open: boolean
    projects: { id: string; title: string; authors: string; screenshots: string[] }[]
    results: { project_id: string; player_votes: number; developer_votes: number }[] | null
  }>(db, 'select public.get_game_jam_showcase() as value')
}

test('gallery opening, guest vote cutoff, repeat delivery and private tallies', async () => {
  const db = await openDemoDatabase()
  try {
    const vote = (project: string, kind: string, ballot = randomUUID()) =>
      asGuest<string>(db, 'select public.cast_game_jam_vote($1, $2, $3) as value', [project, kind, ballot])
    const initial = await getShowcase(db)
    const [first, second] = initial.projects
    const ballot = randomUUID()

    await db.exec("update game_jam_showcase.settings set gallery_opens_at = now() + interval '1 hour', opens_at = now() + interval '1 day'")
    const scheduled = await getShowcase(db)
    assert.equal(scheduled.gallery_open, false)
    assert.deepEqual(scheduled.projects, [])
    assert.equal(scheduled.phase, 'scheduled')
    assert.equal(scheduled.results, null)
    assert.equal(await vote(first.id, 'player'), 'scheduled')

    await db.exec("update game_jam_showcase.settings set gallery_opens_at = now() - interval '1 hour'")
    assert.equal((await getShowcase(db)).gallery_open, true)
    assert.equal(await vote(first.id, 'player'), 'scheduled')
    await db.exec("update game_jam_showcase.settings set opens_at = now() - interval '1 minute'")
    assert.equal(await vote(randomUUID(), 'player'), 'unavailable')
    await assert.rejects(vote(first.id, 'other'), { code: '22023' })
    const attempts = await Promise.all([vote(first.id, 'player', ballot), vote(first.id, 'player', ballot)])
    assert.deepEqual(attempts.sort(), ['already_recorded', 'recorded'])
    assert.equal(await vote(first.id, 'developer', ballot), 'unavailable')
    assert.equal(await vote(first.id, 'developer'), 'recorded')
    assert.equal(await vote(second.id, 'developer'), 'recorded')
    assert.equal((await getShowcase(db)).phase, 'open')
    assert.equal((await getShowcase(db)).results, null)
    await assert.rejects(asGuest(db, 'select count(*) as value from game_jam_showcase.votes'), { code: '42501' })

    await db.exec("update game_jam_showcase.settings set closes_at = now() - interval '1 second'")
    assert.equal(await vote(second.id, 'player'), 'closed')
    assert.equal(await vote(first.id, 'player', ballot), 'already_recorded')
    const final = await getShowcase(db)
    assert.equal(final.phase, 'closed')
    assert.deepEqual(final.results, [
      { project_id: first.id, player_votes: 1, developer_votes: 1 },
      { project_id: second.id, player_votes: 0, developer_votes: 1 },
    ])
  } finally {
    await db.close()
  }
})

test('only the team leader can submit and read their entry before the gallery opens', async () => {
  const db = await openDemoDatabase()
  try {
    const team = randomUUID()
    const leader = randomUUID()
    const other = randomUUID()
    await db.query('insert into public.teams values ($1, $2, $3)', [team, '测试队', leader])
    await db.exec('update game_jam_showcase.settings set opens_at = null, closes_at = null, gallery_opens_at = null')

    function asMember<T>(user: string, statement: string, args: unknown[] = []) {
      return db.transaction(async tx => {
        await tx.exec('set local role authenticated')
        await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [user])
        const { rows } = await tx.query<{ value: T }>(statement, args)
        return rows[0].value
      })
    }
    const images = ['https://example.com/first.png', 'https://example.com/second.png']
    const save = (user: string, title: string, screenshots = images) =>
      asMember<string>(user, 'select public.save_game_jam_work($1, $2, $3, $4, $5, $6, $7) as value',
        [team, title, '游戏介绍', '王五、赵六', 'https://example.com/download', null, screenshots])
    const get = (user: string) =>
      asMember<{ id: string; authors: string; title: string; screenshots: string[]; cover_url: string | null } | null>(
        user, 'select public.get_my_game_jam_work($1) as value', [team])

    await assert.rejects(save(other, '测试游戏'), { code: '42501' })
    await assert.rejects(save(leader, '测试游戏', ['file:///screenshot.png']), { code: '22023' })
    const id = await save(leader, '测试游戏')
    assert.equal(await save(leader, '更新游戏标题'), id)
    assert.equal(await get(other), null)
    assert.deepEqual(await get(leader), {
      id, authors: '王五、赵六', title: '更新游戏标题', screenshots: images, cover_url: null,
      team_name: '测试队', description: '游戏介绍', download_url: 'https://example.com/download',
    })
    await assert.rejects(asGuest(db, 'select public.get_my_game_jam_work($1) as value', [team]), { code: '42501' })
    assert.deepEqual((await getShowcase(db)).projects, [])
    await db.exec("update game_jam_showcase.settings set submissions_close_at = now() - interval '2 minutes', gallery_opens_at = now() - interval '1 minute'")
    await assert.rejects(save(leader, '截止后编辑'), { code: '22023', detail: 'submissions_closed' })
    assert.equal((await getShowcase(db)).projects.find(project => project.id === id)?.authors, '王五、赵六')
  } finally {
    await db.close()
  }
})

test('work image uploads are restricted to the captain, team folder and submission window', async () => {
  const db = await openDemoDatabase()
  try {
    await db.exec(`
      create schema storage;
      create table storage.buckets (id text, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table storage.objects (bucket_id text, name text);
      alter table storage.objects enable row level security;
      grant usage on schema storage to anon, authenticated;
      grant insert on storage.objects to anon, authenticated;
    `)
    await db.exec(await readFile(new URL('../supabase/migrations/20261202_work_images.sql', import.meta.url), 'utf8'))
    const captain = randomUUID()
    const team = randomUUID()
    const image = `${team}/${randomUUID()}.png`
    await db.query('insert into public.teams values ($1, $2, $3)', [team, '测试队', captain])

    function upload(user: string | null, name = image, bucket = 'game-jam-work-images') {
      return db.transaction(async tx => {
        await tx.exec(user ? 'set local role authenticated' : 'set local role anon')
        if (user) await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [user])
        await tx.query('insert into storage.objects values ($1, $2)', [bucket, name])
      })
    }
    await upload(captain)
    await assert.rejects(upload(null), { code: '42501' })
    await assert.rejects(upload(randomUUID()), { code: '42501' })
    await assert.rejects(upload(captain, `${randomUUID()}/${randomUUID()}.png`), { code: '42501' })
    await assert.rejects(upload(captain, `${team}/${randomUUID()}.svg`), { code: '42501' })
    await assert.rejects(upload(captain, image, 'other-bucket'), { code: '42501' })
    await db.exec("update game_jam_showcase.settings set opens_at = null, closes_at = null, gallery_opens_at = null, submissions_close_at = now() - interval '1 second'")
    await assert.rejects(upload(captain), { code: '42501' })
  } finally {
    await db.close()
  }
})

test('captains can edit displayed works after submissions close and withdraw them without deleting ballots', async () => {
  const db = await openDemoDatabase()
  try {
    await db.exec(await readFile(new URL('../supabase/migrations/20261202_work_management.sql', import.meta.url), 'utf8'))
    const captain = randomUUID()
    const team = randomUUID()
    const other = randomUUID()
    const admin = randomUUID()
    const image = `${team}/${randomUUID()}.png`
    await installAdminRoles(db, admin)
    await db.exec(await readFile(new URL('../supabase/migrations/20261202_work_archive.sql', import.meta.url), 'utf8'))
    await db.query('insert into public.teams values ($1, $2, $3)', [team, '测试队', captain])
    await db.exec('update game_jam_showcase.settings set gallery_opens_at = null, opens_at = null, closes_at = null')

    function asMember<T>(user: string, statement: string, args: unknown[]) {
      return db.transaction(async tx => {
        await tx.exec('set local role authenticated')
        await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [user])
        const { rows } = await tx.query<{ value: T }>(statement, args)
        return rows[0].value
      })
    }
    const save = (title: string, project: string | null) =>
      asMember<string>(captain, 'select public.save_game_jam_work($1, $2, $3, $4, $5, $6, $7, $8) as value',
        [team, title, '介绍', '作者', 'https://example.org/download', null, ['https://example.org/work.png'], project])
    const withdraw = (user: string, project: string) =>
      asMember(user, 'select public.withdraw_game_jam_work($1, $2) as value', [team, project])
    const canUpload = () =>
      asMember<boolean>(captain, 'select public.can_upload_game_jam_work_image($1) as value', [image])
    const archive = (user: string, id: string) =>
      asMember<{ title: string; team_name: string; player_votes: number | null; developer_votes: number | null } | null>(
        user, 'select (select to_jsonb(w) from public.list_archived_game_jam_works() w where w.id = $1) as value', [id])

    const project = await save('初稿', null)
    await assert.rejects(save('旧提交表单', null), { detail: 'work_changed' })
    await assert.rejects(withdraw(other, project), { code: '42501' })
    await assert.rejects(withdraw(captain, randomUUID()), { detail: 'work_changed' })
    await assert.rejects(asGuest(db, 'select public.withdraw_game_jam_work($1, $2) as value', [team, project]), { code: '42501' })
    await db.exec("update game_jam_showcase.settings set submissions_close_at = now() - interval '3 hours'")
    await assert.rejects(save('展区开放前', project), { detail: 'submissions_closed' })
    assert.equal(await canUpload(), false)
    await db.exec("update game_jam_showcase.settings set gallery_opens_at = now() - interval '2 hours', opens_at = now() - interval '1 hour', closes_at = now() + interval '1 hour'")
    assert.equal(await save('修改后的作品', project), project)
    assert.equal(await canUpload(), true)
    assert.ok((await getShowcase(db)).projects.some(work => work.id === project))
    assert.equal(await archive(admin, project), null)
    assert.equal(await asGuest(db, "select public.cast_game_jam_vote($1, 'player', $2) as value", [project, randomUUID()]), 'recorded')
    assert.equal(await asGuest(db, "select public.cast_game_jam_vote($1, 'developer', $2) as value", [project, randomUUID()]), 'recorded')

    await withdraw(captain, project)
    assert.equal(await asMember(captain, 'select public.get_my_game_jam_work($1) as value', [team]), null)
    assert.equal(await canUpload(), false)
    assert.ok(!(await getShowcase(db)).projects.some(work => work.id === project))
    assert.equal(await asGuest(db, "select public.cast_game_jam_vote($1, 'player', $2) as value", [project, randomUUID()]), 'unavailable')
    const ballots = await db.query<{ count: number }>('select count(*)::int as count from game_jam_showcase.votes where project_id = $1', [project])
    assert.equal(ballots.rows[0].count, 2)
    await assert.rejects(archive(captain, project), { code: '42501' })
    await assert.rejects(asGuest(db, 'select count(*) as value from public.list_archived_game_jam_works()'), { code: '42501' })
    const hidden = await archive(admin, project)
    assert.equal(hidden?.title, '修改后的作品')
    assert.equal(hidden?.team_name, '测试队')
    assert.equal(hidden?.player_votes, null)
    assert.equal(hidden?.developer_votes, null)
    await db.exec("update game_jam_showcase.settings set closes_at = now() - interval '1 second'")
    const archived = await archive(admin, project)
    assert.equal(archived?.player_votes, 1)
    assert.equal(archived?.developer_votes, 1)
    assert.ok(!(await getShowcase(db)).results?.some(work => work.project_id === project))
    await assert.rejects(save('其他页面的旧编辑', project), { detail: 'work_changed' })
    await assert.rejects(save('截止后重新提交', null), { detail: 'submissions_closed' })

    await db.exec('update game_jam_showcase.settings set submissions_close_at = null')
    const replacement = await asMember<string>(captain, 'select public.save_game_jam_work($1, $2, $3, $4, $5, $6, $7) as value',
      [team, '上一版客户端的提交', '介绍', '作者', 'https://example.org/download', null, ['https://example.org/work.png']])
    assert.notEqual(replacement, project)
    await assert.rejects(withdraw(captain, project), { detail: 'work_changed' })
    assert.equal(await save('编辑新作品', replacement), replacement)
    await db.exec(await readFile(new URL('../supabase/migrations/20261202_work_visibility.sql', import.meta.url), 'utf8'))
    const submissionsEnabled = () => asGuest<boolean>(db, 'select public.get_game_jam_work_submissions_enabled() as value')
    assert.equal(await submissionsEnabled(), true)
    await db.exec('update game_jam_showcase.settings set work_submissions_enabled = false')
    assert.equal(await submissionsEnabled(), false)
    await assert.rejects(save('暂停时修改', replacement), { detail: 'submissions_closed' })
    assert.equal(await canUpload(), false)
    assert.ok((await getShowcase(db)).projects.some(work => work.id === replacement))
    await db.exec('update game_jam_showcase.settings set work_submissions_enabled = true')
    assert.equal(await canUpload(), true)
  } finally {
    await db.close()
  }
})

test('vote codes issue one code per member, block self-votes, enforce three votes and tally', async () => {
  const db = await openDemoDatabase()
  try {
    await db.exec(`
      create table auth.users (id uuid primary key, email text);
      create table public.profiles (id uuid primary key, name text, email text,
        team_id uuid references public.teams(id) on delete set null);
      create table public.game_jam_admins (user_id uuid primary key);
      create function public.is_game_jam_admin() returns boolean language sql stable as $$
        select exists(select 1 from public.game_jam_admins where user_id = auth.uid())
      $$;
      alter table game_jam_showcase.votes
        add column voter_id uuid,
        add column is_test boolean not null default false,
        add column voided boolean not null default false;
      create function game_jam_showcase.test_voting_open(
        settings game_jam_showcase.settings, observed_at timestamptz
      ) returns boolean language sql as $$ select false $$;
    `)
    await db.exec(await readFile(new URL('../supabase/migrations/20261214_01_vote_codes.sql', import.meta.url), 'utf8'))

    const admin = randomUUID()
    const member = randomUUID()
    const team = randomUUID()
    await db.query('insert into auth.users values ($1, $2), ($3, $4)',
      [admin, 'admin@example.org', member, 'member@example.org'])
    await db.query("insert into public.teams (id, name, leader_id) values ($1, '码队', $2)", [team, member])
    await db.query(`insert into public.profiles (id, name, email, team_id)
      values ($1, '队员', $2, $3), ($4, '管理员', $5, null)`,
      [member, 'member@example.org', team, admin, 'admin@example.org'])
    await db.query('insert into public.game_jam_admins values ($1)', [admin])

    const demoProjects = (await db.query<{ id: string }>('select id from game_jam_showcase.projects order by id')).rows
    const [own, other] = demoProjects
    await db.query('update game_jam_showcase.projects set team_id = $1 where id = $2', [team, own.id])
    const extras: string[] = []
    for (let index = 0; index < 3; index++) {
      const id = randomUUID()
      extras.push(id)
      await db.query(`insert into game_jam_showcase.projects
        (id, team_name, authors, title, description, download_url, screenshots)
        values ($1, $2, $3, $4, '介绍', $5, array[$6])`,
        [id, `队${index + 3}`, `作者${index + 3}`, `作品${index + 3}`,
          `https://example.org/${index + 3}`, `https://example.org/${index + 3}.png`])
    }

    await db.exec("update game_jam_showcase.settings set vote_code_opens_at = now() - interval '1 hour', vote_code_closes_at = now() + interval '1 hour'")

    async function roleTransaction<T>(
      role: 'anon' | 'authenticated', uid: string | null,
      run: (tx: any) => Promise<T>): Promise<T> {
      return db.transaction(async tx => {
        await tx.exec(`set local role ${role}`)
        if (uid) await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [uid])
        return run(tx)
      })
    }
    function asRole<T>(role: 'anon' | 'authenticated', uid: string | null, statement: string, args: unknown[] = []) {
      return roleTransaction(role, uid, async tx => {
        const { rows } = await tx.query<{ value: T }>(statement, args)
        return rows[0].value
      })
    }
    function asRows<T>(role: 'anon' | 'authenticated', uid: string | null, statement: string, args: unknown[] = []) {
      return roleTransaction(role, uid, async tx => {
        const { rows } = await tx.query<{ value: T }>(statement, args)
        return rows.map(row => row.value)
      })
    }
    const issue = (uid: string) =>
      asRows<{ code: string; email: string; team_id: string; user_id: string }>(
        'authenticated', uid, 'select to_jsonb(x) as value from public.issue_game_jam_vote_codes() x')
    const view = (code: string) =>
      asRole<{ status: string; remaining: number; own_project_id: string | null; voted_project_ids: string[] }>(
        'anon', null, 'select public.get_game_jam_vote_code($1) as value', [code])
    const cast = (code: string, project: string, ballot = randomUUID()) =>
      asRole<{ status: string; remaining: number | null }>(
        'anon', null, 'select public.cast_game_jam_vote_with_code($1, $2, $3) as value', [code, project, ballot])
    const adminQuery = <T>(statement: string, args: unknown[] = []) =>
      asRole<T>('authenticated', admin, statement, args)

    await assert.rejects(issue(member), { code: '42501' })

    const issued = await issue(admin)
    assert.equal(issued.length, 1)
    assert.equal(issued[0].user_id, member)
    assert.equal(issued[0].team_id, team)
    assert.equal(issued[0].email, 'member@example.org')
    const code = issued[0].code
    assert.ok(code.startsWith('GJ-'))
    assert.deepEqual((await issue(admin)).map(row => row.code), [code])

    const initial = await view(code)
    assert.equal(initial.status, 'open')
    assert.equal(initial.remaining, 3)
    assert.equal(initial.own_project_id, own.id)
    assert.deepEqual(initial.voted_project_ids, [])

    assert.equal((await cast(code, own.id)).status, 'own_work')
    const firstBallot = randomUUID()
    assert.deepEqual(await cast(code, other.id, firstBallot), { status: 'recorded', remaining: 2 })
    assert.deepEqual(await cast(code, other.id, firstBallot), { status: 'already_recorded', remaining: 2 })
    assert.deepEqual(await cast(code, extras[0]), { status: 'recorded', remaining: 1 })
    assert.deepEqual(await cast(code, extras[1]), { status: 'recorded', remaining: 0 })
    assert.deepEqual(await cast(code, extras[2]), { status: 'quota_used', remaining: 0 })

    assert.equal((await view(code)).status, 'used')
    const row = (await db.query<{ votes: number; used_at: string | null }>(
      'select votes, used_at from game_jam_showcase.vote_codes where code = $1', [code])).rows[0]
    assert.equal(row.votes, 3)
    assert.ok(row.used_at)

    const results = await asRows<{ project_id: string; developer_votes: number }>(
      'authenticated', admin, 'select to_jsonb(x) as value from public.admin_game_jam_vote_results() x')
    const byProject = Object.fromEntries(results.map(result => [result.project_id, result.developer_votes]))
    assert.equal(byProject[other.id], 1)
    assert.equal(byProject[extras[0]], 1)
    assert.equal(byProject[extras[1]], 1)
    assert.equal(byProject[extras[2]], 0)
    assert.equal(byProject[own.id], 0)

    const summary = await adminQuery<{ codes: number; used_codes: number; votes: number; voters: number }>(
      'select public.admin_game_jam_vote_summary() as value')
    assert.equal(summary.codes, 1)
    assert.equal(summary.used_codes, 1)
    assert.equal(summary.votes, 3)
    assert.equal(summary.voters, 1)
    await assert.rejects(
      asRole('authenticated', member, 'select public.admin_game_jam_vote_results() as value'),
      { code: '42501' })
  } finally {
    await db.close()
  }
})

test('voting uses account membership, rejects self-votes and keeps test ballots out of formal results', async t => {
  const db = await openDemoDatabase()
  try {
    const admin = randomUUID()
    const voter = randomUUID()
    const player = randomUUID()
    const team = randomUUID()
    await installAdminRoles(db, admin)
    await db.query('insert into auth.users values ($1), ($2)', [voter, player])
    await db.query('insert into public.teams values ($1, $2, $3)', [team, '测试队', randomUUID()])
    const bootstrap = await readFile(new URL('../supabase/migrations/20260421_00_bootstrap.sql', import.meta.url), 'utf8')
    await db.exec(bootstrap.slice(0, bootstrap.indexOf('ALTER TABLE')))
    await db.exec(`create table public.game_jam_schedule (id boolean,opens_at timestamptz,closes_at timestamptz);
      create function public.require_game_jam_open() returns void language plpgsql as $$ begin return; end $$;`)

    await db.query('insert into public.profiles (id,team_id) values ($1, $2), ($3, null)', [voter, team, player])
    await db.exec(await readFile(new URL('../supabase/migrations/20261202_work_archive.sql', import.meta.url), 'utf8'))
    await db.exec(await readFile(new URL('../supabase/migrations/20261202_work_voting.sql', import.meta.url), 'utf8'))
    for (const name of ['20261202_work_management', '20261202_work_visibility', '20261207_01_qa_fixes', '20261207_02_team_ballots']) {
      await db.exec(await readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), 'utf8'))
    }
    const [first, second] = (await getShowcase(db)).projects
    await db.query('update game_jam_showcase.projects set team_id = $1 where id = $2', [team, first.id])
    await db.exec("update game_jam_showcase.settings set opens_at = null, closes_at = null, test_voting_closes_at = now() + interval '1 hour'")

    function asVoter<T>(user: string, statement: string, args: unknown[] = []) {
      return db.transaction(async tx => {
        await tx.exec('set local role authenticated')
        await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [user])
        const { rows } = await tx.query<{ value: T }>(statement, args)
        return rows[0].value
      })
    }
    const vote = (user: string, project: string, ballot = randomUUID()) =>
      asVoter<{ status: string; remaining: number | null }>(
        user, 'select public.cast_game_jam_vote($1, $2) as value', [project, ballot])
    const myStatus = (user: string) =>
      asVoter<{ remaining_votes: number; own_project_id: string | null; voting_test: boolean; results: unknown }>(
        user, 'select public.get_game_jam_showcase() as value')

    await assert.rejects(asGuest(db, 'select public.cast_game_jam_vote($1, $2) as value', [first.id, randomUUID()]), { code: '42501' })
    await assert.rejects(asGuest(db, "select public.cast_game_jam_vote($1, 'player', $2) as value", [first.id, randomUUID()]), { code: '42501' })
    assert.equal((await myStatus(voter)).own_project_id, first.id)
    assert.deepEqual(await vote(voter, first.id), { status: 'own_work', remaining: 3 })
    const ballot = randomUUID()
    assert.deepEqual(await vote(voter, second.id, ballot), { status: 'recorded', remaining: 2 })
    assert.deepEqual(await vote(voter, second.id, ballot), { status: 'already_recorded', remaining: 2 })
    assert.deepEqual(await vote(player, first.id), { status: 'recorded', remaining: 2 })
    await db.query('update public.profiles set team_id = null where id = $1', [voter])
    assert.deepEqual(await vote(voter, second.id), { status: 'already_recorded', remaining: 2 })
    await db.query('update public.profiles set team_id = $1 where id = $2', [team, player])
    assert.equal((await myStatus(player)).remaining_votes, 3)
    assert.equal((await vote(player, first.id)).status, 'own_work')
    assert.equal((await myStatus(player)).voting_test, true)
    assert.equal((await myStatus(player)).results, null)
    const original = await db.query<{ kind: string }>('select kind from game_jam_showcase.votes where ballot_id = $1', [ballot])
    assert.equal(original.rows[0].kind, 'player')

    await db.exec("update game_jam_showcase.settings set gallery_opens_at = now() - interval '2 hours', opens_at = now() - interval '1 hour', closes_at = now() + interval '1 hour'")
    assert.equal((await myStatus(voter)).voting_test, false)
    assert.deepEqual(await vote(voter, second.id), { status: 'recorded', remaining: 2 })
    await db.exec("update game_jam_showcase.projects set published_at = now() - interval '1 day'")
    await db.exec("update game_jam_showcase.settings set closes_at = now() - interval '1 second'")
    const frozen = (await getShowcase(db)).results
    assert.deepEqual(frozen, [
      { project_id: first.id, title: first.title, player_votes: 0, developer_votes: 0 },
      { project_id: second.id, title: second.title, player_votes: 1, developer_votes: 0 },
    ])
    await db.query('update game_jam_showcase.projects set published = false where id = $1', [second.id])
    assert.deepEqual((await getShowcase(db)).results, frozen)
    const archived = await asVoter<{ player_votes: number; test_player_votes: number; test_developer_votes: number }>(
      admin, 'select to_jsonb(w) as value from public.list_archived_game_jam_work_counts() w where w.id = $1', [second.id])
    assert.equal(archived.player_votes, 1)
    assert.ok(archived.test_player_votes >= 1)
    assert.equal(archived.test_developer_votes, 0)

    await t.test('external survey edition keeps the gallery public and both ballot RPCs disabled', async () => {
      await db.exec('create role service_role')
      await db.exec(await readFile(new URL('../supabase/migrations/20261208_external_survey.sql', import.meta.url), 'utf8'))
      for (const window of [
        "opens_at = null, closes_at = null, test_voting_closes_at = now() + interval '1 day'",
        "opens_at = now() - interval '1 hour', closes_at = now() + interval '1 hour'",
        "opens_at = now() - interval '1 hour', closes_at = now() - interval '1 second'",
      ]) {
        await db.exec('update game_jam_showcase.settings set ' + window)
        const view = await getShowcase(db)
        assert.equal(view.phase, 'paused')
        assert.equal(view.results, null)
        assert.deepEqual(view.projects.map(p => p.id), [first.id])
        assert.equal((await myStatus(player)).remaining_votes, null)
        await assert.rejects(vote(player, first.id), { code: '42501' })
        await assert.rejects(asVoter(player, "select public.cast_game_jam_vote($1, 'player', $2) as value",
          [first.id, randomUUID()]), { code: '42501' })
      }
    })
  } finally {
    await db.close()
  }
})
