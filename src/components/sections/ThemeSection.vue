<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue'
import { supabase } from '../../lib/supabase'

// 比赛主题：由 game_jam_schedule.theme + theme_published_at 控制，
// 到点后公开 RPC 才会返回文本，因此这里不需要额外的时间判断。
const theme = ref<string | null>(null)
const publishedAt = ref<string | null>(null)
let timer: number | undefined

async function load() {
  const { data, error } = await supabase.rpc('get_game_jam_theme')
  if (error) {
    console.warn('[theme] 读取失败:', error.message)
    return
  }
  const row = Array.isArray(data) ? data[0] : data
  theme.value = row?.theme ?? null
  publishedAt.value = row?.published_at ?? null
}

function formatTime(iso: string | null) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false,
  })
}

onMounted(() => {
  load()
  // 未公布时轻量轮询：页面开着也能在公布那一刻自动出现
  timer = window.setInterval(() => { if (!theme.value) load() }, 60000)
})
onUnmounted(() => window.clearInterval(timer))
</script>

<template>
  <section v-if="theme" id="theme" class="theme-band">
    <div class="theme-band__inner">
      <p class="theme-band__kicker">
        <span class="theme-band__dot" aria-hidden="true"></span>
        2026 Game Jam · 比赛主题
      </p>
      <h2 class="theme-band__text">{{ theme }}</h2>
      <p class="theme-band__meta">
        主题已于 {{ formatTime(publishedAt) }} 公布 · 现在可以开始组队与开发了
      </p>
    </div>
  </section>
</template>

<style scoped>
.theme-band {
  position: relative;
  padding: 5rem 1.5rem;
  background:
    radial-gradient(60rem 20rem at 50% 0%, rgba(233, 75, 126, 0.18), transparent 70%),
    radial-gradient(40rem 16rem at 80% 100%, rgba(212, 160, 23, 0.16), transparent 70%),
    #0b0b0d;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  overflow: hidden;
}
.theme-band::before {
  content: '';
  position: absolute;
  inset: 0;
  background-image: linear-gradient(rgba(255, 255, 255, 0.03) 1px, transparent 1px),
                    linear-gradient(90deg, rgba(255, 255, 255, 0.03) 1px, transparent 1px);
  background-size: 48px 48px;
  pointer-events: none;
}
.theme-band__inner {
  position: relative;
  max-width: 56rem;
  margin: 0 auto;
  text-align: center;
}
.theme-band__kicker {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  margin: 0 0 1.5rem;
  padding: 0.35rem 0.9rem;
  border-radius: 999px;
  border: 1px solid rgba(233, 75, 126, 0.35);
  background: rgba(233, 75, 126, 0.1);
  color: #f0b429;
  font-size: 0.72rem;
  font-weight: 800;
  letter-spacing: 0.16em;
  text-transform: uppercase;
}
.theme-band__dot {
  width: 0.45rem;
  height: 0.45rem;
  border-radius: 999px;
  background: #e94b7e;
  box-shadow: 0 0 0 3px rgba(233, 75, 126, 0.25);
  animation: themePulse 2s ease-in-out infinite;
}
.theme-band__text {
  margin: 0;
  font-family: 'Noto Serif SC', 'Songti SC', serif;
  font-size: clamp(1.75rem, 5vw, 3.5rem);
  font-weight: 800;
  line-height: 1.35;
  color: #ffffff;
  letter-spacing: 0.02em;
  background: linear-gradient(180deg, #ffffff 0%, #d8d8d8 100%);
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
}
.theme-band__meta {
  margin: 1.5rem 0 0;
  font-size: 0.82rem;
  color: #9a9a9a;
}

@keyframes themePulse {
  0%, 100% { box-shadow: 0 0 0 3px rgba(233, 75, 126, 0.2); }
  50% { box-shadow: 0 0 0 6px rgba(233, 75, 126, 0.08); }
}

@media (max-width: 640px) {
  .theme-band { padding: 3.5rem 1.25rem; }
  .theme-band__kicker { font-size: 0.66rem; letter-spacing: 0.1em; }
}
</style>
