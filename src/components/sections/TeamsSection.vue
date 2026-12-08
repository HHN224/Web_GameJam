<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useAuth } from '../../composables/useAuth'
import { registrationOpen, teamsOpen, registrationStatus } from '../../composables/useGameJam'
import { useTeams, type Team } from '../../composables/useTeams'
import { useI18n } from '../../composables/useI18n'
import RulesConfirmationDialog from '../RulesConfirmationDialog.vue'

const { t } = useI18n()
const { user, isLoggedIn, promptAuth, fetchMe, showAuthModal } = useAuth()
const { teams, loading, error, fetchTeams, createTeam, editTeam, joinTeam, cancelJoin,
  approveJoin, rejectJoin, leaveTeam, kickMember } = useTeams()

const mode = ref<'create' | 'view' | 'edit' | null>(null)
const activeId = ref('')
const activeTeam = computed(() => teams.value.find(team => team.id === activeId.value))
const myTeamId = computed(() => user.value?.teamId
  ?? teams.value.find(team => team.members.some(member => member.id === user.value?.id))?.id)
const isLeader = computed(() => !!activeTeam.value && activeTeam.value.leaderId === user.value?.id)
const isMember = computed(() => myTeamId.value === activeId.value)
const hasRequest = computed(() => activeTeam.value?.pendingJoins?.includes(user.value?.id ?? ''))
const form = ref({ name: '', contact: '', projectIdea: '' })
const status = ref('')
const ready = ref(false)
const createAfterAuth = ref(false)
const pendingRegistration = ref<'create' | 'join' | null>(null)
const joinMessage = ref('')
let refreshTimer: number

async function refresh() {
  await fetchTeams()
  ready.value = true
}

onMounted(() => {
  void refresh()
  refreshTimer = window.setInterval(refresh, 15000)
})
onUnmounted(() => window.clearInterval(refreshTimer))
watch(isLoggedIn, refresh)
watch([isLoggedIn, showAuthModal], ([loggedIn, authOpen]) => {
  if (!createAfterAuth.value || authOpen) return
  createAfterAuth.value = false
  if (loggedIn && !myTeamId.value && teamsOpen.value) openForm()
})

function startCreating() {
  if (!isLoggedIn.value) {
    createAfterAuth.value = true
    promptAuth('login')
    return
  }
  openForm()
}

async function openMyTeam() {
  if (!teams.value.some(team => team.id === myTeamId.value)) await refresh()
  const team = teams.value.find(item => item.id === myTeamId.value)
  if (team) inspect(team)
}

function inspect(team: Team) {
  activeId.value = team.id
  error.value = ''
  mode.value = 'view'
}

function openForm(team?: Team) {
  form.value = {
    name: team?.name ?? '',
    contact: team?.contact ?? '',
    projectIdea: team?.projectIdea ?? '',
  }
  error.value = ''
  mode.value = team ? 'edit' : 'create'
}

async function saveTeam() {
  const editing = mode.value === 'edit'
  const ok = editing
    ? await editTeam(activeId.value, form.value)
    : await createTeam(form.value)
  if (!ok) return
  status.value = editing ? '队伍资料已保存。' : '队伍创建成功，其他参赛者现在可以申请加入。'
  pendingRegistration.value = null
  mode.value = null
  await fetchMe()
}

function reviewTeamRules(action: 'create' | 'join') {
  if (!teamsOpen.value || loading.value) return
  error.value = ''
  pendingRegistration.value = action
}

function submitTeamForm() {
  if (mode.value === 'edit') return saveTeam()
  reviewTeamRules('create')
}

async function confirmTeamRegistration() {
  if (!pendingRegistration.value || !teamsOpen.value || loading.value) return
  if (!isLoggedIn.value || myTeamId.value || (pendingRegistration.value === 'join' && (!activeTeam.value || hasRequest.value))) {
    error.value = '报名状态已更改，请返回后重试。'
    return
  }
  if (pendingRegistration.value === 'create') {
    await saveTeam()
  } else if (await joinTeam(activeId.value, joinMessage.value)) {
    joinMessage.value = ''
    pendingRegistration.value = null
    status.value = '入队申请已发送，等待队长确认。'
  }
}

async function complete(action: Promise<boolean>, message: string) {
  if (!await action) return
  status.value = message
}

async function leave() {
  if (isLeader.value && !window.confirm('解散后所有成员都会退出这支队伍。确认解散？')) return
  if (!await leaveTeam(activeId.value)) return
  await fetchMe()
  mode.value = null
  status.value = '已退出队伍。'
}

const inputClass = 'w-full px-3 py-2.5 bg-input-bg border border-input-border text-text-primary focus:border-accent'
</script>

<template>
  <section id="teams" class="relative py-20 md:py-28 bg-bg-secondary">
    <div class="max-w-6xl mx-auto px-6">
      <div class="text-center mb-10">
        <h2 class="heading-serif text-4xl md:text-5xl">报名与<span class="accent-text">组队</span></h2>
        <p class="text-text-secondary mt-3">创建队伍招募队友，或浏览其他队伍并向队长申请加入。</p>
        <p v-if="!teamsOpen" class="text-accent mt-4 font-semibold">{{ registrationStatus }}</p>
        <div class="flex flex-wrap justify-center gap-3 mt-5">
          <button v-if="myTeamId" @click="openMyTeam" class="bg-btn-bg text-btn-text px-6 py-3 font-semibold">我的队伍</button>
          <button v-else-if="teamsOpen" @click="startCreating" class="bg-btn-bg text-btn-text px-6 py-3 font-semibold">创建队伍</button>
          <template v-if="!isLoggedIn">
            <button v-if="registrationOpen" @click="promptAuth('register')" class="border border-border px-6 py-3">注册报名</button>
            <button @click="promptAuth('login')" class="border border-border px-6 py-3">登录</button>
          </template>
          <router-link to="/rules" class="border border-border px-6 py-3 font-semibold text-accent hover:border-accent">
            {{ t('rules.view') }}
          </router-link>
        </div>
        <p v-if="status" role="status" class="text-accent mt-3 text-sm">{{ status }}</p>
      </div>
      <div class="flex justify-between items-center gap-4 mb-4">
        <h3 class="font-semibold text-text-primary">队伍列表</h3>
        <button @click="refresh" class="text-sm text-text-secondary hover:text-accent underline">刷新</button>
      </div>
      <div v-if="teams.length" class="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <button v-for="team in teams" :key="team.id" @click="inspect(team)" class="glass-card text-left p-5 hover:border-accent transition-colors">
          <div class="flex items-baseline justify-between gap-3">
            <span class="text-lg font-bold text-text-primary break-all">{{ team.name }}</span>
            <span class="shrink-0 text-xs text-text-secondary">{{ team.memberCount }} 人</span>
          </div>
          <p v-if="team.projectIdea" class="text-sm text-text-secondary mt-2 line-clamp-2">{{ team.projectIdea }}</p>
          <p v-if="teamsOpen" class="text-xs text-accent mt-3">招募中</p>
        </button>
      </div>
      <p v-else role="status" class="text-center text-sm text-text-secondary border border-border py-8">
        {{ ready ? '还没有队伍。' : '正在加载队伍…' }}
      </p>
    </div>

    <Teleport to="body">
      <div v-if="mode" class="fixed inset-0 z-[100] flex items-center justify-center p-4" @click.self="mode = null">
        <div class="absolute inset-0 bg-black/70 backdrop-blur-sm" @click="mode = null"></div>
        <div role="dialog" aria-modal="true" aria-labelledby="team-dialog-title" class="relative w-full max-w-lg bg-bg-card border border-border p-6 md:p-8 max-h-[90dvh] overflow-y-auto">
          <button @click="mode = null" aria-label="关闭" class="absolute top-3 right-4 px-2 text-2xl text-text-secondary">×</button>
          <h3 id="team-dialog-title" class="text-xl font-bold text-text-primary mb-5 pr-8 break-all">
            {{ mode === 'create' ? '创建队伍' : mode === 'edit' ? '编辑队伍' : activeTeam?.name }}
          </h3>
          <p v-if="error" role="alert" class="text-sm text-accent-red mb-4">{{ error }}</p>

          <form v-if="mode !== 'view'" @submit.prevent="submitTeamForm" class="space-y-4">
            <label class="block text-sm">
              <span class="block mb-1">队伍名称</span>
              <input v-model="form.name" :class="inputClass" required maxlength="80" />
            </label>
            <label class="block text-sm">
              <span class="block mb-1">队长联系方式</span>
              <input v-model="form.contact" :class="inputClass" required maxlength="200" placeholder="例如 QQ 号或邮箱" />
              <span class="block mt-1 text-xs text-text-secondary">仅队长本人和管理员可见。</span>
            </label>
            <label class="block text-sm">
              <span class="block mb-1">队伍介绍（选填）</span>
              <textarea v-model="form.projectIdea" :class="inputClass" rows="3" maxlength="1000" placeholder="介绍你的点子，或说说你想招募什么样的队友"></textarea>
            </label>
            <p v-if="mode === 'create'" class="text-sm text-text-secondary">
              <router-link to="/rules" target="_blank" rel="noopener" class="font-semibold text-accent underline">
                {{ t('rules.view') }}<span class="sr-only">（{{ t('rules.newTab') }}）</span>
              </router-link>
              <span class="ml-2">{{ t('rules.highlights') }}</span>
            </p>
            <button :disabled="loading || !teamsOpen" class="w-full bg-btn-bg text-btn-text px-4 py-3 font-semibold disabled:opacity-50">{{ loading ? '提交中…' : mode === 'create' ? '创建队伍' : '保存修改' }}</button>
          </form>

          <template v-else-if="activeTeam">
            <p v-if="activeTeam.projectIdea" class="text-sm text-text-secondary whitespace-pre-wrap break-words mb-4">{{ activeTeam.projectIdea }}</p>
            <h4 class="font-semibold mb-2">成员（{{ activeTeam.memberCount }} 人）</h4>
            <ul v-if="isLoggedIn" class="space-y-2 mb-5">
              <li v-for="member in activeTeam.members" :key="member.id" class="flex justify-between items-center gap-2 text-sm p-2 bg-bg-elevated">
                <span>{{ member.name }} <span v-if="member.id === activeTeam.leaderId" class="text-accent">（队长）</span><span v-if="member.role" class="text-text-secondary"> · {{ member.role }}</span></span>
                <button v-if="teamsOpen && isLeader && member.id !== user?.id" :disabled="loading" @click="complete(kickMember(activeId, member.id), '已移除成员。')" class="text-accent-red underline">移除</button>
              </li>
            </ul>
            <p v-else class="text-sm text-text-secondary mb-4">登录后可查看成员。</p>

            <p v-if="teamsOpen && !myTeamId && !hasRequest" class="mb-3 text-sm text-text-secondary">
              <router-link to="/rules" target="_blank" rel="noopener" class="font-semibold text-accent underline">
                {{ t('rules.view') }}<span class="sr-only">（{{ t('rules.newTab') }}）</span>
              </router-link>
              <span class="ml-2">{{ t('rules.highlights') }}</span>
            </p>
            <div v-if="teamsOpen" class="flex flex-wrap items-center gap-3">
              <button v-if="!isLoggedIn" @click="mode = null; promptAuth('login')" class="bg-btn-bg text-btn-text px-4 py-2">登录后申请加入</button>
              <div v-else-if="!myTeamId && !hasRequest" class="w-full">
                <label class="block text-xs text-text-tertiary mb-1">给队长留言（选填，最多 300 字）</label>
                <textarea v-model="joinMessage" rows="3" maxlength="300"
                  placeholder="简单介绍一下自己：姓名/昵称、擅长的分工、想在这个队伍里做什么……"
                  class="w-full px-3 py-2 bg-input-bg border border-input-border text-text-primary text-sm focus:border-accent focus:outline-none resize-none"></textarea>
                <p class="mt-1 text-[11px] text-text-muted">队长只能看到你的昵称，留言能帮他判断你是谁。</p>
                <button :disabled="loading" @click="reviewTeamRules('join')" class="mt-2 bg-btn-bg text-btn-text px-4 py-2">申请加入</button>
              </div>
              <template v-else-if="!myTeamId && hasRequest">
                <span class="text-sm text-accent">等待队长确认</span>
                <button :disabled="loading" @click="complete(cancelJoin(activeId), '已撤回申请。')" class="border border-border px-4 py-2">撤回申请</button>
              </template>
              <button v-if="isLeader" @click="openForm(activeTeam)" class="border border-border px-4 py-2">编辑队伍</button>
              <button v-if="isMember" :disabled="loading" @click="leave" class="border border-border px-4 py-2 text-accent-red">{{ isLeader ? '解散队伍' : '退出队伍' }}</button>
            </div>

            <div v-if="teamsOpen && isLeader && activeTeam.pendingUsers?.length" class="mt-5 border-t border-border pt-4">
              <h4 class="font-semibold mb-2">入队申请</h4>
              <div v-for="applicant in activeTeam.pendingUsers" :key="applicant.id" class="flex flex-wrap justify-between gap-2 items-start py-2 text-sm border-b border-border-subtle last:border-0">
                <div class="min-w-0 flex-1">
                  <span>{{ applicant.name }}<span v-if="applicant.role" class="text-text-secondary"> · {{ applicant.role }}</span></span>
                  <p v-if="activeTeam.pendingJoinNotes?.[applicant.id]" class="mt-1 text-xs text-text-secondary whitespace-pre-line pl-2 border-l-2 border-accent/40">
                    {{ activeTeam.pendingJoinNotes[applicant.id] }}
                  </p>
                  <p v-else class="mt-1 text-xs text-text-muted">（未留言）</p>
                </div>
                <div class="flex gap-3">
                  <button :disabled="loading" @click="complete(approveJoin(activeId, applicant.id), '已批准入队。')" class="text-accent underline">批准</button>
                  <button :disabled="loading" @click="complete(rejectJoin(activeId, applicant.id), '已拒绝申请。')" class="text-accent-red underline">拒绝</button>
                </div>
              </div>
            </div>
          </template>
        </div>
      </div>
    </Teleport>

    <RulesConfirmationDialog
      v-if="pendingRegistration"
      :confirm-label="pendingRegistration === 'create' ? '确认创建队伍' : '确认申请入队'"
      :busy="loading"
      :blocked="teamsOpen ? '' : registrationStatus"
      :error="error"
      @cancel="pendingRegistration = null"
      @confirm="confirmTeamRegistration"
    />
  </section>
</template>
