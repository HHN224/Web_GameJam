import { PGlite } from '@electric-sql/pglite'
import { mkdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, resolve } from 'node:path'

const works = [
  {
    id: '136acb65-d02e-4453-9c2d-5a3fa0f82ea1',
    team: '夜航工作室',
    title: '午夜接力',
    description: '城市停电前，你必须把最后一批零件送到终点。操纵一台检修机器人，在暴雨中的高架轨道间穿梭、切换道岔，为下一趟列车点亮信号。',
    cover: '/showcase-demo/relay-cover.jpg',
    screenshots: ['/showcase-demo/relay-screenshot.jpg'],
  },
  {
    id: '33317bdc-b0c2-4e61-a99c-4dbed46567ca',
    team: '口袋星球组',
    title: '轨道菜园',
    description: '在一颗可以捧在手心的小小星球上种出第一季蔬菜。一边等候行星转到阳光下，一边安排浇水机器人，换一座花园带回家。',
    cover: null,
    screenshots: ['/showcase-demo/garden-screenshot.jpg'],
  },
]

export async function openDemoDatabase() {
  const directory = process.env.GAME_JAM_DEMO_DB ??
    resolve(homedir(), '.local/share/web-game-jam/showcase')
  const seconds = Number(process.env.GAME_JAM_DEMO_VOTING_SECONDS ?? 604800)
  if (!Number.isSafeInteger(seconds) || seconds <= 0) {
    throw new Error('GAME_JAM_DEMO_VOTING_SECONDS must be a positive integer')
  }
  if (directory !== 'memory://') await mkdir(dirname(resolve(directory)), { recursive: true, mode: 0o700 })
  const database = await PGlite.create(directory)
  try {
    const migration = await readFile(resolve('supabase/migrations/20261202_game_jam_showcase.sql'), 'utf8')
    await database.transaction(async tx => {
      const { rows: [state] } = await tx.query<{ installed: boolean }>(
        "select to_regclass('game_jam_showcase.settings') is not null as installed",
      )
      if (state.installed) return
      await tx.exec('create role anon; create role authenticated;')
      await tx.exec(migration)
      for (const work of works) {
        await tx.query(`
          insert into game_jam_showcase.projects
            (id, team_name, title, description, download_url, cover_url, screenshots)
          values ($1, $2, $3, $4, $5, $6, $7::text[])
        `, [work.id, work.team, work.title, work.description, '/showcase-demo/sample-download.txt', work.cover, work.screenshots])
      }
      await tx.query(`
        update game_jam_showcase.settings
        set opens_at = now() - interval '1 second', closes_at = now() + make_interval(secs => $1)
      `, [seconds])
    })
    return database
  } catch (error) {
    await database.close()
    throw error
  }
}
