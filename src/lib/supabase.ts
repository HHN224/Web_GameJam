import { createClient } from '@supabase/supabase-js'

export const isShowcaseDemo = import.meta.env.DEV && import.meta.env.MODE === 'showcase-demo'

export const supabase = createClient(
  isShowcaseDemo ? window.location.origin : import.meta.env.VITE_SUPABASE_URL,
  isShowcaseDemo ? 'local-showcase-demo' : import.meta.env.VITE_SUPABASE_ANON_KEY,
  isShowcaseDemo ? {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch(input, init) {
        const { pathname } = new URL(input instanceof Request ? input.url : String(input), window.location.origin)
        if (pathname === '/rest/v1/rpc/get_game_jam_showcase' || pathname === '/rest/v1/rpc/cast_game_jam_vote') {
          return fetch(input, init)
        }
        if (pathname.startsWith('/rest/v1/') && (init?.method ?? 'GET') === 'GET') {
          return Promise.resolve(Response.json([]))
        }
        return Promise.resolve(Response.json({ message: '本地展区使用示例作品。报名与账号功能需连接开发 Supabase 项目。' }, { status: 503 }))
      },
    },
  } : undefined,
)
