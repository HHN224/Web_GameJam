<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useAuth } from '../composables/useAuth'
import { useTeams } from '../composables/useTeams'
import { httpUrl, loadShowcase } from '../lib/showcase'
import { supabase } from '../lib/supabase'

const { user, isLoggedIn, promptAuth } = useAuth()
const { teams, loading: teamsLoading } = useTeams()
const githubUrl = ref('')
const title = ref('')
const description = ref('')
const download = ref('')
const cover = ref('')
const screenshots = ref('')
const loading = ref(false)
const submitting = ref(false)
const success = ref('')
const error = ref('')
const existingGitHub = ref<string>()

const myTeam = computed(() => teams.value.find(t => t.members.some(m => m.id === user.value?.id)))
const isLeader = computed(() => !!user.value && myTeam.value?.leaderId === user.value.id)
const hasPublicFields = computed(() => [title.value, description.value, download.value, cover.value, screenshots.value]
  .some(value => value.trim()))

watch(() => myTeam.value?.id, async (teamId, _, onCleanup) => {
  existingGitHub.value = undefined
  githubUrl.value = title.value = description.value = download.value = cover.value = screenshots.value = ''
  loading.value = !!teamId
  if (!teamId) return
  let current = true
  onCleanup(() => { current = false })
  try {
    const [{ data }, showcase] = await Promise.all([
      supabase.from('submissions').select('github_url').eq('team_id', teamId).maybeSingle(),
      loadShowcase().catch(() => undefined),
    ])
    if (!current) return
    if (data) existingGitHub.value = githubUrl.value = data.github_url
    const work = showcase?.projects.find(project => project.team_id === teamId)
    if (work) {
      title.value = work.title
      description.value = work.description
      download.value = work.download_url
      cover.value = work.cover_url ?? ''
      screenshots.value = work.screenshots.join('\n')
    }
  } finally {
    if (current) loading.value = false
  }
}, { immediate: true })

async function submit() {
  const team = myTeam.value
  const leader = user.value
  if (!team || !leader || !isLeader.value || loading.value || submitting.value) return
  const repository = githubUrl.value.trim()
  error.value = success.value = ''
  if (repository && (!repository.startsWith('https://github.com/') || !httpUrl(repository))) {
    error.value = '请输入有效的 GitHub 仓库链接。'
    return
  }

  const publish = hasPublicFields.value
  const downloadUrl = httpUrl(download.value.trim())
  const coverInput = cover.value.trim()
  const coverUrl = httpUrl(coverInput)
  const images = screenshots.value.split(/\r?\n/).map(value => value.trim()).filter(Boolean)
  if (publish && (!title.value.trim() || !description.value.trim() || !downloadUrl ||
      (coverInput && !coverUrl) || images.length < 1 || images.length > 6 || images.some(value => !httpUrl(value)))) {
    error.value = '请填写游戏名称、介绍、有效的下载链接，以及 1–6 个截图链接。封面链接可选。'
    return
  }
  if (!publish && !repository) {
    error.value = '请填写作品信息或 GitHub 仓库链接。'
    return
  }

  submitting.value = true
  try {
    const { error: dbError } = publish
      ? await supabase.rpc('save_game_jam_work', {
        p_team_id: team.id,
        p_title: title.value.trim(),
        p_description: description.value.trim(),
        p_download_url: downloadUrl,
        p_cover_url: coverUrl ?? null,
        p_screenshots: images,
        p_github_url: repository || null,
      })
      : await supabase.from('submissions').upsert({
        team_id: team.id, github_url: repository,
        submitted_by: leader.id, submitted_at: new Date().toISOString(),
      }, { onConflict: 'team_id' })
    if (dbError) throw dbError
    if (repository) existingGitHub.value = repository
    success.value = publish ? '已保存到作品展区。' : '已保存 GitHub 仓库链接。'
  } catch {
    error.value = '保存失败，请稍后重试。'
  } finally {
    submitting.value = false
  }
}

const inputClass = 'mt-2 w-full px-4 py-2.5 bg-input-bg border border-input-border text-text-primary placeholder-text-muted text-sm focus:border-accent focus:outline-none'
</script>

<template>
  <div class="min-h-screen bg-bg-primary flex flex-col items-center py-24 px-4">
    <div class="w-full max-w-lg">
      <router-link to="/" class="inline-flex items-center gap-2 text-text-tertiary hover:text-text-primary transition-colors mb-8">
        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7" /></svg>
        Back
      </router-link>

      <h1 class="text-3xl font-bold text-text-primary mb-2">提交作品</h1>
      <p class="text-sm text-text-secondary mb-8">队长可提交下载地址、封面和截图，保存后作品会显示在展区。</p>

      <template v-if="!isLoggedIn && !teamsLoading">
        <div class="p-6 bg-bg-secondary border border-border text-center">
          <p class="text-text-secondary mb-4">请登录后提交作品。</p>
          <button type="button" class="px-4 py-2 bg-btn-bg text-btn-text" @click="promptAuth('login')">登录</button>
        </div>
      </template>

      <template v-else-if="teamsLoading">
        <div class="p-6 bg-bg-secondary border border-border text-center">
          <p class="text-text-secondary">Loading...</p>
        </div>
      </template>

      <template v-else-if="!myTeam">
        <div class="p-6 bg-bg-secondary border border-border text-center">
          <p class="text-text-secondary">You need to join or create a team before submitting.</p>
          <a href="/#teams" class="inline-block mt-4 px-6 py-2 bg-btn-bg text-btn-text text-sm font-bold uppercase tracking-widest hover:bg-btn-hover transition-colors">Go to Teams</a>
        </div>
      </template>

      <template v-else-if="!isLeader">
        <div class="p-6 bg-bg-secondary border border-border text-center">
          <p class="text-text-secondary">Only the team leader can submit. Ask <strong class="text-text-primary">{{ myTeam?.members.find(m => m.id === myTeam?.leaderId)?.name || 'your leader' }}</strong> to submit.</p>
        </div>
      </template>

      <template v-else>
        <form class="p-6 bg-bg-secondary border border-border space-y-5" @submit.prevent="submit">
          <div class="flex items-center justify-between gap-3">
            <p class="text-lg font-bold text-text-primary">{{ myTeam.name }}</p>
            <RouterLink to="/projects" class="text-sm text-text-secondary underline">查看展区</RouterLink>
          </div>
          <fieldset :disabled="loading || submitting" class="space-y-4 disabled:opacity-60">
            <label class="block text-sm text-text-primary">
              游戏名称
              <input v-model="title" maxlength="80" :class="inputClass" />
            </label>
            <label class="block text-sm text-text-primary">
              游戏介绍
              <textarea v-model="description" rows="5" maxlength="3000" :class="inputClass" />
            </label>
            <label class="block text-sm text-text-primary">
              下载链接
              <input v-model="download" type="url" placeholder="https://…" :class="inputClass" />
            </label>
            <label class="block text-sm text-text-primary">
              封面链接 <span class="text-text-secondary">（选填）</span>
              <input v-model="cover" type="url" placeholder="留空时使用第一张截图" :class="inputClass" />
            </label>
            <label class="block text-sm text-text-primary">
              截图链接
              <textarea v-model="screenshots" rows="3" placeholder="每行一个图片链接，最多 6 张" :class="inputClass" />
            </label>
            <label class="block text-sm text-text-primary">
              GitHub 仓库链接 <span class="text-text-secondary">（选填）</span>
              <input v-model="githubUrl" type="url" placeholder="https://github.com/…" :class="inputClass" />
            </label>
          </fieldset>
          <p v-if="loading" role="status" class="text-sm text-text-secondary">正在读取已提交的作品…</p>
          <p v-if="error" role="alert" class="text-sm text-red-400">{{ error }}</p>
          <p v-if="success" role="status" class="text-sm text-emerald-400">{{ success }}</p>
          <button :disabled="loading || submitting || (!hasPublicFields && !githubUrl.trim())"
            class="w-full py-3 bg-btn-bg text-btn-text text-sm font-semibold hover:bg-btn-hover disabled:opacity-50 transition-colors">
            {{ submitting ? '保存中…' : hasPublicFields ? '保存并公开作品' : existingGitHub ? '更新仓库链接' : '保存仓库链接' }}
          </button>
        </form>
      </template>
    </div>
  </div>
</template>
