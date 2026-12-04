<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useAuth } from '../../composables/useAuth'
import { useTeams } from '../../composables/useTeams'

// 队长视角的「待处理入队申请」提示。
// 只在「已登录 + 自己是队长 + 存在 pending_joins」时出现，处理完自动消失。
const { isLoggedIn, user } = useAuth()
const { teams, approveJoin, rejectJoin, error: teamsError, fetchTeams } = useTeams()

const open = ref(false)
const busyId = ref<string | null>(null)
const toast = ref('')
const toastType = ref<'success' | 'error'>('success')
let toastTimer: number | undefined

// 登录/切换账号后立刻拉一次队伍数据：生产环境还有 realtime 兜底，
// 但测试环境没有 realtime，这里必须主动刷新，否则面板不会出现。
watch(() => user.value?.id, (id) => { if (id) fetchTeams() })

const myLedTeam = computed(() => teams.value.find(t => t.leaderId === user.value?.id) ?? null)
const pending = computed(() => myLedTeam.value?.pendingUsers ?? [])
const count = computed(() => pending.value.length)

// 首次发现待处理申请、或数量增加时，直接把面板弹出来（用户关掉后不再打扰，
// 除非又有新的申请进来）。
const ackedCount = ref(0)
watch(count, (n) => {
  if (n > ackedCount.value) {
    open.value = true
    ackedCount.value = n
  }
}, { immediate: true })

function flash(msg: string, type: 'success' | 'error') {
  toast.value = msg
  toastType.value = type
  window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => (toast.value = ''), 3200)
}

async function handle(action: 'approve' | 'reject', member: { id: string; name?: string }) {
  if (!myLedTeam.value || busyId.value) return
  busyId.value = member.id
  const ok = action === 'approve'
    ? await approveJoin(myLedTeam.value.id, member.id)
    : await rejectJoin(myLedTeam.value.id, member.id)
  busyId.value = null

  if (ok) {
    flash(action === 'approve'
      ? `已通过 ${member.name || '该选手'} 的入队申请`
      : `已婉拒 ${member.name || '该选手'} 的入队申请`, 'success')
  } else {
    flash(teamsError.value || '操作失败，请重试', 'error')
  }

  if (count.value === 0) open.value = false
}
</script>

<template>
  <!-- 右上角常驻提示：只要有未处理申请就一直显眼地摆在那里 -->
  <button
    v-if="isLoggedIn && count > 0 && !open"
    class="pending-fab"
    type="button"
    :aria-label="`有 ${count} 条待处理的入队申请`"
    @click="open = true"
  >
    <svg class="pending-fab__icon" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
        d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z" />
    </svg>
    <span class="pending-fab__text">待处理申请</span>
    <span class="pending-fab__badge" aria-live="polite">{{ count }}</span>
  </button>

  <Teleport to="body">
    <Transition
      enter-active-class="transition duration-200"
      enter-from-class="opacity-0 -translate-y-2"
      enter-to-class="opacity-100 translate-y-0"
      leave-active-class="transition duration-150"
      leave-from-class="opacity-100 translate-y-0"
      leave-to-class="opacity-0 -translate-y-2"
    >
      <section
        v-if="open"
        class="pending-panel"
        role="dialog"
        aria-label="待处理的入队申请"
      >
        <header class="pending-panel__head">
          <div>
            <p class="pending-panel__title">待处理申请</p>
            <p class="pending-panel__sub">
              {{ myLedTeam?.name || '我的队伍' }} · {{ count }} 条
            </p>
          </div>
          <button class="pending-panel__close" type="button" aria-label="收起" @click="open = false">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </header>

        <ul class="pending-panel__list">
          <li v-for="m in pending" :key="m.id" class="pending-panel__item">
            <img
              class="pending-panel__avatar"
              :src="m.avatar || '/default-avatar.svg'"
              :alt="m.name || '选手头像'"
            />
            <div class="pending-panel__who">
              <p class="pending-panel__name">{{ m.name || '未命名选手' }}</p>
              <p class="pending-panel__role">{{ m.role || '未填写分工' }}</p>
              <p v-if="myLedTeam?.pendingJoinNotes?.[m.id]" class="pending-panel__note">
                {{ myLedTeam.pendingJoinNotes[m.id] }}
              </p>
            </div>
            <div class="pending-panel__actions">
              <button
                type="button"
                class="pending-panel__btn pending-panel__btn--ok"
                :disabled="busyId === m.id"
                @click="handle('approve', m)"
              >{{ busyId === m.id ? '…' : '通过' }}</button>
              <button
                type="button"
                class="pending-panel__btn pending-panel__btn--no"
                :disabled="busyId === m.id"
                @click="handle('reject', m)"
              >婉拒</button>
            </div>
          </li>
        </ul>

        <p
          v-if="toast"
          class="pending-panel__toast"
          :class="toastType === 'error' ? 'is-error' : 'is-ok'"
          role="status"
        >{{ toast }}</p>

        <p v-if="count === 0" class="pending-panel__empty">全部处理完了。</p>
      </section>
    </Transition>
  </Teleport>
</template>

<style scoped>
.pending-fab {
  position: fixed;
  top: 5.5rem;
  right: 1.25rem;
  z-index: 56;
  display: inline-flex;
  align-items: center;
  gap: 0.55rem;
  padding: 0.7rem 1.15rem;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.22);
  background: linear-gradient(135deg, #e94b7e 0%, #d4a017 100%);
  color: #fff;
  font-size: 0.78rem;
  font-weight: 800;
  letter-spacing: 0.08em;
  cursor: pointer;
  box-shadow: 0 10px 28px rgba(233, 75, 126, 0.45), 0 0 0 1px rgba(0, 0, 0, 0.3);
  backdrop-filter: blur(12px);
  animation: pendingPulse 1.8s ease-in-out infinite;
  transition: transform 0.2s ease, box-shadow 0.2s ease;
}
.pending-fab:hover {
  transform: translateY(-1px) scale(1.02);
  box-shadow: 0 14px 34px rgba(233, 75, 126, 0.55), 0 0 0 1px rgba(0, 0, 0, 0.3);
}
.pending-fab__icon { width: 1.05rem; height: 1.05rem; }
.pending-fab__badge {
  min-width: 1.25rem;
  height: 1.25rem;
  padding: 0 0.3rem;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  background: #fff;
  color: #b3123f;
  font-size: 0.72rem;
  font-weight: 900;
  line-height: 1;
}

.pending-panel {
  position: fixed;
  top: 9.5rem;
  right: 1.25rem;
  z-index: 57;
  width: 20rem;
  max-width: calc(100vw - 2rem);
  max-height: calc(100vh - 12rem);
  overflow-y: auto;
  border-radius: 0.75rem;
  border: 1px solid rgba(233, 75, 126, 0.35);
  background: rgba(14, 14, 16, 0.97);
  color: #f5f5f5;
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.55);
  backdrop-filter: blur(14px);
}
.pending-panel__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.9rem 1rem 0.7rem;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}
.pending-panel__title { margin: 0; font-size: 0.9rem; font-weight: 800; letter-spacing: 0.02em; }
.pending-panel__sub { margin: 0.15rem 0 0; font-size: 0.72rem; color: #9a9a9a; }
.pending-panel__close {
  flex-shrink: 0;
  padding: 0.25rem;
  border-radius: 0.375rem;
  color: #9a9a9a;
  background: transparent;
  border: none;
  cursor: pointer;
}
.pending-panel__close:hover { color: #fff; background: rgba(255, 255, 255, 0.08); }

.pending-panel__list { list-style: none; margin: 0; padding: 0.5rem; }
.pending-panel__item {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.55rem 0.6rem;
  border-radius: 0.5rem;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.06);
}
.pending-panel__item + .pending-panel__item { margin-top: 0.4rem; }
.pending-panel__avatar {
  width: 2rem;
  height: 2rem;
  border-radius: 999px;
  object-fit: cover;
  border: 1px solid rgba(255, 255, 255, 0.15);
}
.pending-panel__who { min-width: 0; flex: 1; }
.pending-panel__name {
  margin: 0;
  font-size: 0.82rem;
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.pending-panel__role { margin: 0.1rem 0 0; font-size: 0.7rem; color: #9a9a9a; }
.pending-panel__note {
  margin: 0.3rem 0 0;
  padding-left: 0.45rem;
  border-left: 2px solid rgba(233, 75, 126, 0.5);
  font-size: 0.7rem;
  line-height: 1.5;
  color: #cfcfcf;
  white-space: pre-line;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.pending-panel__actions { display: flex; gap: 0.35rem; flex-shrink: 0; }
.pending-panel__btn {
  padding: 0.3rem 0.6rem;
  border-radius: 0.375rem;
  font-size: 0.72rem;
  font-weight: 700;
  cursor: pointer;
  border: 1px solid transparent;
  transition: opacity 0.15s ease;
}
.pending-panel__btn:disabled { opacity: 0.5; cursor: default; }
.pending-panel__btn--ok { background: #d4a017; color: #1a1a1a; }
.pending-panel__btn--no {
  background: transparent;
  color: #e0e0e0;
  border-color: rgba(255, 255, 255, 0.2);
}
.pending-panel__toast {
  margin: 0 0.6rem 0.7rem;
  padding: 0.45rem 0.6rem;
  border-radius: 0.375rem;
  font-size: 0.72rem;
}
.pending-panel__toast.is-ok { background: rgba(16, 185, 129, 0.14); color: #6ee7b7; }
.pending-panel__toast.is-error { background: rgba(239, 68, 68, 0.14); color: #fca5a5; }
.pending-panel__empty {
  margin: 0;
  padding: 0.2rem 1rem 0.9rem;
  font-size: 0.75rem;
  color: #9a9a9a;
}

@keyframes pendingPulse {
  0%, 100% { box-shadow: 0 10px 28px rgba(233, 75, 126, 0.4), 0 0 0 1px rgba(0, 0, 0, 0.3); }
  50% { box-shadow: 0 12px 34px rgba(233, 75, 126, 0.7), 0 0 0 4px rgba(233, 75, 126, 0.18); }
}

@media (max-width: 640px) {
  .pending-fab { top: 4.5rem; right: 0.75rem; padding: 0.6rem 0.8rem; }
  .pending-fab__text { display: none; }
  .pending-panel { right: 0.5rem; left: 0.5rem; width: auto; top: 7.5rem; }
}
</style>
