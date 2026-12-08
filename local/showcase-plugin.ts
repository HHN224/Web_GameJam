import type { IncomingMessage } from 'node:http'
import type { Plugin } from 'vite'
import { openDemoDatabase } from './showcase-db.ts'

async function readJson(request: IncomingMessage) {
  let content = ''
  for await (const chunk of request) {
    content += chunk
    if (content.length > 4096) throw new Error('Request too large')
  }
  return JSON.parse(content)
}

export function localShowcase(): Plugin {
  return {
    name: 'game-jam-local-showcase',
    configureServer(server) {
      let database: ReturnType<typeof openDemoDatabase> | undefined
      server.httpServer?.once('close', () => {
        void database?.then(db => db.close()).catch(() => {})
      })

      server.middlewares.use(async (request, response, next) => {
        const route = request.url?.split('?')[0]
        if (request.method !== 'POST' || (
          route !== '/rest/v1/rpc/get_game_jam_showcase' && route !== '/rest/v1/rpc/cast_game_jam_vote'
        )) return next()

        response.setHeader('Content-Type', 'application/json; charset=utf-8')
        response.setHeader('Cache-Control', 'no-store')
        if (route === '/rest/v1/rpc/cast_game_jam_vote') {
          response.statusCode = 403
          return response.end(JSON.stringify({ message: '本站投票已暂停。' }))
        }
        let data
        try {
          data = await readJson(request)
          if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid JSON object')
        } catch {
          response.statusCode = 400
          return response.end(JSON.stringify({ message: 'Invalid request' }))
        }
        try {
          database ??= openDemoDatabase().catch(error => {
            database = undefined
            throw error
          })
          const db = await database
          // Run the browser queries with the same role as Supabase's guest requests.
          const { rows: [result] } = await db.transaction(async tx => {
            await tx.exec('set local role anon')
            return tx.query<{ value: unknown }>(`
              select (public.get_game_jam_showcase() - 'results' - 'opens_at' - 'closes_at')
                || jsonb_build_object('phase','paused','results',null,'opens_at',null,'closes_at',null) as value
            `)
          })
          response.end(JSON.stringify(result.value))
        } catch (error) {
          response.statusCode = ['22023', '22P02'].includes((error as { code?: string }).code ?? '') ? 400 : 500
          if (response.statusCode === 500) server.config.logger.error(String(error))
          response.end(JSON.stringify({ message: 'Showcase request failed' }))
        }
      })
    },
  }
}
