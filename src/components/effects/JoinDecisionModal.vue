<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../composables/useAuth'

// 组队事件通知（申请人/成员视角）：
//   approved       队长通过了我的入队申请
//   rejected       队长婉拒了我的入队申请
//   kicked         我被移出了队伍
//   team_disbanded 我所在的队伍被解散
// 通知持久化在 team_notices（触发器写入），只弹未读（seen_at 为空）的那批。
type Result = 'approved' | 'rejected' | 'kicked' | 'team_disbanded'

interface Notice {
  id: string
  team_name: string | null
  result: Result
  created_at: string
}

const META: Record<Result, { emoji: string; title: string; tone: 'ok' | 'warn' | 'info'; body: string }> = {
  approved: {
    emoji: '🎉', title: '你已加入队伍', tone: 'ok',
    body: '队长通过了你的入队申请，快去和大家打个招呼吧。',
  },
  rejected: {
    emoji: '🙏', title: '这次没能加入', tone: 'warn',
    body: '队长婉拒了你的入队申请。',
  },
  kicked: {
    emoji: '⚠️', title: '你已被移出队伍', tone: 'warn',
    body: '队长把你移出了队伍。如需了解原因，可以在活动群里联系队长。',
  },
  team_disbanded: {
    emoji: '📢', title: '队伍已解散', tone: 'info',
    body: '你的队伍已经解散，你可以重新寻找队友，或自己发起组队。',
  },
}

const { isLoggedIn, user } = useAuth()

const notices = ref<Notice[]>([])
const busy = ref(false)
let poller: number | undefined

const visible = computed(() => notices.value.length > 0)

const groups = computed(() =>
  (Object.keys(META) as Result[])
    .map(key => ({
      key,
      ...META[key],
      items: notices.value.filter(n => n.result === key),
    }))
    .filter(g => g.items.length > 0),
)

const hasSetback = computed(() =>
  groups.value.some(g => g.key === 'rejected' || g.key === 'kicked' || g.key === 'team_disbanded'),
)

async function load() {
  if (!isLoggedIn.value || !user.value) {
    notices.value = []
    return
  }
  const { data, error } = await supabase
    .from('team_notices')
    .select('id,team_name,result,created_at')
    .is('seen_at', null)
    .order('created_at', { ascending: true })
    .limit(6)
  if (error) {
    console.warn('[teamNotices] 读取失败:', error.message)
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
        .from('team_notices')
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
  // 结果由服务端写入，这里轻量轮询兜底（生产环境另有 realtime）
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
      <div v-if="visible" class="tn-overlay" role="dialog" aria-modal="true" aria-label="组队通知">
        <div class="tn-card">
          <p class="tn-kicker">组队通知</p>

          <section v-for="g in groups" :key="g.key" class="tn-group">
            <h2 class="tn-title" :class="`tn-title--${g.tone}`">
              <span class="tn-emoji" aria-hidden="true">{{ g.emoji }}</span>
              {{ g.title }}
            </h2>
            <ul class="tn-list">
              <li v-for="n in g.items" :key="n.id" class="tn-item" :class="`tn-item--${g.tone}`">
                <p class="tn-strong">「{{ n.team_name || '队伍' }}」</p>
                <p class="tn-sub">{{ g.body }}</p>
              </li>
            </ul>
          </section>

          <p v-if="hasSetback" class="tn-hint">
            站内还有别的队伍在招人，也可以自己发起组队。
          </p>

          <div class="tn-actions">
            <button type="button" class="tn-btn tn-btn--primary" @click="goTeams">去看看队伍</button>
            <button type="button" class="tn-btn tn-btn--ghost" :disabled="busy" @click="dismiss">知道了</button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.tn-overlay {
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
.tn-card {
  width: 100%;
  max-width: 27rem;
  max-height: calc(100vh - 2rem);
  overflow-y: auto;
  padding: 1.6rem 1.5rem 1.25rem;
  border-radius: 1rem;
  background: #101012;
  border: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.6);
  color: #f5f5f5;
}
.tn-kicker {
  margin: 0 0 0.7rem;
  font-size: 0.68rem;
  font-weight: 800;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: #8b8b8b;
}
.tn-group + .tn-group { margin-top: 0.9rem; }
.tn-title {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin: 0 0 0.55rem;
  font-size: 1.2rem;
  font-weight: 800;
  line-height: 1.3;
}
.tn-title--ok { color: #34d399; }
.tn-title--warn { color: #f0b429; }
.tn-title--info { color: #60a5fa; }
.tn-emoji { font-size: 1.35rem; }
.tn-list { list-style: none; margin: 0; padding: 0; }
.tn-item {
  padding: 0.65rem 0.85rem;
  border-radius: 0.6rem;
  border: 1px solid transparent;
}
.tn-item + .tn-item { margin-top: 0.45rem; }
.tn-item--ok { background: rgba(52, 211, 153, 0.1); border-color: rgba(52, 211, 153, 0.28); }
.tn-item--warn { background: rgba(240, 180, 41, 0.1); border-color: rgba(240, 180, 41, 0.3); }
.tn-item--info { background: rgba(96, 165, 250, 0.1); border-color: rgba(96, 165, 250, 0.3); }
.tn-strong { margin: 0; font-size: 0.93rem; font-weight: 700; }
.tn-sub { margin: 0.2rem 0 0; font-size: 0.79rem; line-height: 1.6; color: #b8b8b8; }
.tn-hint {
  margin: 0.85rem 0 0;
  font-size: 0.79rem;
  line-height: 1.6;
  color: #9a9a9a;
}
.tn-actions { display: flex; gap: 0.6rem; margin-top: 1.05rem; }
.tn-btn {
  flex: 1;
  padding: 0.6rem 0.8rem;
  border-radius: 0.5rem;
  font-size: 0.85rem;
  font-weight: 700;
  cursor: pointer;
  border: 1px solid transparent;
  transition: transform 0.15s ease;
}
.tn-btn:hover { transform: translateY(-1px); }
.tn-btn:disabled { opacity: 0.6; cursor: default; }
.tn-btn--primary { background: linear-gradient(135deg, #d4a017, #e94b7e); color: #101012; }
.tn-btn--ghost { background: transparent; color: #e0e0e0; border-color: rgba(255, 255, 255, 0.2); }
</style>
