import { openDemoDatabase } from './showcase-db.ts'

const command = process.argv[2]
if (command !== 'close' && command !== 'report') {
  throw new Error('Use npm run demo:close or npm run demo:report')
}

const db = await openDemoDatabase()
try {
  if (command === 'close') {
    await db.exec('update game_jam_showcase.settings set closes_at = clock_timestamp() where closes_at > clock_timestamp()')
    console.log('示例投票已截止。重新启动本地站点即可查看公开结果。')
  } else {
    const { rows } = await db.query(`
      select p.title as "作品", v.kind as "票种", count(*)::int as "票数"
      from game_jam_showcase.votes v join game_jam_showcase.projects p on p.id = v.project_id
      group by p.title, v.kind order by p.title, v.kind
    `)
    console.table(rows)
  }
} finally {
  await db.close()
}
