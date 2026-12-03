<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../composables/useAuth'

// 申请人视角：队长通过/婉拒之后，进站就给一个明确的弹窗提醒。
// 通知持久化在 team_join_notices（触发器写入），未读的（seen_at 为空）才会弹出，
// 关掉后标记已读，不会反复打扰。
interface Notice {
  id: string
  team_name: string | null
  result: 'approved' | 'rejected'
  created_at: string
}

const { isLoggedIn, user } = useAuth()

const notices = ref<Notice[]>([])
const busy = ref(false)
let poller: number | undefined

const visible = computed(() => notices.value.length > 0)
const approvedOnes = computed(() => notices.value.filter(n => n.result === 'approved'))
const rejectedOnes = computed(() => notices.value.filter(n => n.result === 'rejected'))

async function load() {
  if (!isLoggedIn.value || !user.value) {
    notices.value = []
    return
  }
  const { data, error } = await supabase
    .from('team_join_notices')
    .select('id,team_name,result,created_at')
    .is('seen_at', null)
    .order('created_at', { ascending: true })
    .limit(5)
  if (error) {
    console.warn('[joinNotices] 读取失败:', error.message)
    return
  }
  notices.value = (data ?? []) as Notice[]
}

async function dismiss() {
  if (busy.value) return
  busy.value = true
  const ids = notices.value.map(n => n.id)
  notices.value = []
  try {
    if (ids.length) {
      await supabase
        .from('team_join_notices')
        .update({ seen_at: new Date().toISOString() })
        .in('id', ids)
    }
  } finally {
    busy.value = false
  }
}

function goTeams() {
  void dismiss()
  const el = document.getElementById('teams')
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  else window.location.hash = '#teams'
}

watch(() => user.value?.id, () => load())

onMounted(() => {
  load()
  // 队长处理的结果由服务端写入，这里轻量轮询；生产环境另有 realtime 兜底
  poller = window.setInterval(load, 20000)
})
onUnmounted(() => window.clearInterval(poller))
</script>

<template>
  <Teleport to="body">
    <Transition
      enter-active-class="transition duration-200"
      enter-from-class="opacity-0"
      enter-to-class="opacity-100"
      leave-active-class="transition duration-150"
      leave-from-class="opacity-100"
      leave-to-class="opacity-0"
    >
      <div v-if="visible" class="jn-overlay" role="dialog" aria-modal="true" aria-label="入队申请结果">
        <div class="jn-card">
          <p class="jn-kicker">入队申请结果</p>

          <template v-if="approvedOnes.length">
            <h2 class="jn-title jn-title--ok">
              <span class="jn-emoji" aria-hidden="true">🎉</span>
              你已加入队伍
            </h2>
            <ul class="jn-list">
              <li v-for="n in approvedOnes" :key="n.id" class="jn-item jn-item--ok">
                <p class="jn-strong">「{{ n.team_name || '队伍' }}」</p>
                <p class="jn-sub">队长通过了你的申请，快去和大家打个招呼吧。</p>
              </li>
            </ul>
          </template>

          <template v-if="rejectedOnes.length">
            <h2 class="jn-title jn-title--no">
              <span class="jn-emoji" aria-hidden="true">🙏</span>
              这次没能加入
            </h2>
            <ul class="jn-list">
              <li v-for="n in rejectedOnes" :key="n.id" class="jn-item jn-item--no">
                <p class="jn-strong">「{{ n.team_name || '队伍' }}」</p>
                <p class="jn-sub">队长婉拒了你的入队申请。</p>
              </li>
            </ul>
            <p class="jn-hint">别灰心，站内还有别的队伍在招人，也可以自己发起组队。</p>
          </template>

          <div class="jn-actions">
            <button type="button" class="jn-btn jn-btn--primary" @click="goTeams">
              去看看队伍
            </button>
            <button type="button" class="jn-btn jn-btn--ghost" :disabled="busy" @click="dismiss">
              知道了
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.jn-overlay {
  position: fixed;
  inset: 0;
  z-index: 210;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1rem;
  background: rgba(0, 0, 0, 0.72);
  backdrop-filter: blur(6px);
}
.jn-card {
  width: 100%;
  max-width: 26rem;
  padding: 1.6rem 1.5rem 1.25rem;
  border-radius: 1rem;
  background: #101012;
  border: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.6);
  color: #f5f5f5;
}
.jn-kicker {
  margin: 0 0 0.5rem;
  font-size: 0.68rem;
  font-weight: 800;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: #8b8b8b;
}
.jn-title {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin: 0 0 0.9rem;
  font-size: 1.35rem;
  font-weight: 800;
  line-height: 1.3;
}
.jn-title--ok { color: #34d399; }
.jn-title--no { color: #f0b429; }
.jn-emoji { font-size: 1.5rem; }
.jn-list { list-style: none; margin: 0 0 0.75rem; padding: 0; }
.jn-item {
  padding: 0.7rem 0.85rem;
  border-radius: 0.6rem;
  border: 1px solid transparent;
}
.jn-item + .jn-item { margin-top: 0.5rem; }
.jn-item--ok { background: rgba(52, 211, 153, 0.1); border-color: rgba(52, 211, 153, 0.28); }
.jn-item--no { background: rgba(240, 180, 41, 0.1); border-color: rgba(240, 180, 41, 0.3); }
.jn-strong { margin: 0; font-size: 0.95rem; font-weight: 700; }
.jn-sub { margin: 0.2rem 0 0; font-size: 0.8rem; color: #b8b8b8; }
.jn-hint {
  margin: 0.25rem 0 0.9rem;
  font-size: 0.8rem;
  line-height: 1.6;
  color: #b8b8b8;
}
.jn-actions {
  display: flex;
  gap: 0.6rem;
  margin-top: 1.1rem;
}
.jn-btn {
  flex: 1;
  padding: 0.6rem 0.8rem;
  border-radius: 0.5rem;
  font-size: 0.85rem;
  font-weight: 700;
  cursor: pointer;
  border: 1px solid transparent;
  transition: opacity 0.15s ease, transform 0.15s ease;
}
.jn-btn:hover { transform: translateY(-1px); }
.jn-btn:disabled { opacity: 0.6; cursor: default; }
.jn-btn--primary { background: linear-gradient(135deg, #d4a017, #e94b7e); color: #101012; }
.jn-btn--ghost {
  background: transparent;
  color: #e0e0e0;
  border-color: rgba(255, 255, 255, 0.2);
}
</style>
