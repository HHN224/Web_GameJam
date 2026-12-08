<script setup lang="ts">
import { ref, computed, onBeforeUnmount, onMounted, watch } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import ProjectImage from '../components/showcase/ProjectImage.vue'
import { useAuth } from '../composables/useAuth'
import { useTeams } from '../composables/useTeams'
import { httpUrl, loadMyWork, loadWorkSubmissionsEnabled } from '../lib/showcase'
import { supabase } from '../lib/supabase'

const { authReady, user, isLoggedIn, promptAuth } = useAuth()
const { lastUpdated, teams, loading: teamsLoading } = useTeams()
const title = ref('')
const authors = ref('')
const description = ref('')
const download = ref('')
type WorkImage = { url?: string; file?: File; preview?: string }

const cover = ref<WorkImage>()
const screenshots = ref<WorkImage[]>([])
const imageTypes = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
])
const imageAccept = [...imageTypes.keys()].join(',')
const maxImageSize = 5 * 1024 * 1024
const imageBucket = supabase.storage.from('game-jam-work-images')
const loading = ref(false)
const submitting = ref(false)
const submissionsEnabled = ref<boolean | null>(null)
const statusLoadFailed = ref(false)
const deleting = ref(false)
const confirmingDelete = ref(false)
const workId = ref<string>()
const revision = ref<number>()
const savedTitle = ref('')
const success = ref('')
const error = ref('')

const myTeam = computed(() => teams.value.find(team => team.id === user.value?.teamId))
const isLeader = computed(() => !!user.value && myTeam.value?.leaderId === user.value.id)
const loadFailed = ref(false)
const busy = computed(() => loading.value || loadFailed.value || submitting.value || deleting.value)

async function checkSubmissionStatus() {
  statusLoadFailed.value = false
  try {
    submissionsEnabled.value = await loadWorkSubmissionsEnabled()
  } catch {
    statusLoadFailed.value = true
  }
}

onMounted(checkSubmissionStatus)

watch(() => submissionsEnabled.value && isLeader.value ? myTeam.value?.id : undefined, async (teamId, _, onCleanup) => {
  clearWork()
  success.value = error.value = ''
  loadFailed.value = false
  loading.value = !!teamId
  if (!teamId) return
  let current = true
  onCleanup(() => { current = false })
  try {
    const work = await loadMyWork(teamId)
    if (!current) return
    if (work) {
      revision.value = work.revision
      workId.value = work.id
      savedTitle.value = title.value = work.title
      authors.value = work.authors
      description.value = work.description
      download.value = work.download_url
      cover.value = work.cover_url ? { url: work.cover_url } : undefined
      screenshots.value = work.screenshots.map(url => ({ url }))
    }
  } catch {
    if (current) loadFailed.value = true
  } finally {
    if (current) loading.value = false
  }
}, { immediate: true })

function releasePreview(image?: WorkImage) {
  if (image?.preview) URL.revokeObjectURL(image.preview)
}

function clearImages() {
  releasePreview(cover.value)
  screenshots.value.forEach(releasePreview)
  cover.value = undefined
  screenshots.value = []
}

function clearWork() {
  title.value = authors.value = description.value = download.value = savedTitle.value = ''
  revision.value = undefined
  workId.value = undefined
  confirmingDelete.value = false
  clearImages()
}

const dirty = ref(false)
onBeforeRouteLeave(() => !dirty.value || window.confirm('离开会丢弃尚未保存的文字和图片，确定离开？'))
function warnBeforeUnload(event: BeforeUnloadEvent) {
  if (dirty.value) { event.preventDefault(); event.returnValue = '' }
}
onMounted(() => window.addEventListener('beforeunload', warnBeforeUnload))
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', warnBeforeUnload)
  clearImages()
})

function selectImages(event: Event, isCover: boolean) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (!files.length) return
  error.value = success.value = ''
  const invalidFile = files.find(file => !imageTypes.has(file.type) || file.size === 0 || file.size > maxImageSize)
  if (invalidFile) {
    error.value = `无法选择「${invalidFile.name}」，请选择不超过 5 MB 的 JPG、PNG 或 WebP 图片。`
    return
  }
  const images = files.map(file => ({ file, preview: URL.createObjectURL(file) }))
  if (isCover) {
    releasePreview(cover.value)
    cover.value = images[0]
  } else {
    screenshots.value.push(...images)
  }
}

function removeImage(index?: number) {
  dirty.value = true
  if (index === undefined) {
    releasePreview(cover.value)
    cover.value = undefined
  } else {
    releasePreview(screenshots.value[index])
    screenshots.value.splice(index, 1)
  }
  error.value = success.value = ''
}

async function uploadImage(teamId: string, image: WorkImage) {
  if (image.url) return image.url
  const file = image.file!
  const path = `${teamId}/${crypto.randomUUID()}.${imageTypes.get(file.type)}`
  const { error: uploadError } = await imageBucket.upload(path, file)
  if (uploadError) throw uploadError
  image.url = imageBucket.getPublicUrl(path).data.publicUrl
  return image.url
}

async function submit() {
  const team = myTeam.value
  if (!submissionsEnabled.value || !team || !isLeader.value || busy.value || confirmingDelete.value) return
  error.value = success.value = ''
  const workTitle = title.value.trim()
  const downloadUrl = httpUrl(download.value.trim())
  if (!workTitle || !authors.value.trim() || !description.value.trim() || !downloadUrl ||
      screenshots.value.length === 0) {
    error.value = '请填写游戏名称、作者、介绍和有效的下载链接，并上传至少一张截图。封面选填。'
    return
  }

  submitting.value = true
  const selectedCover = cover.value
  const selectedScreenshots = [...screenshots.value]
  let uploading = true
  try {
    const coverUrl = selectedCover ? await uploadImage(team.id, selectedCover) : null
    const images: string[] = []
    for (const image of selectedScreenshots) {
      images.push(await uploadImage(team.id, image))
    }
    if (!isLeader.value || myTeam.value?.id !== team.id) return
    uploading = false
    const { data, error: dbError } = await supabase.rpc('save_game_jam_work', {
      p_team_id: team.id,
      p_revision: revision.value ?? null,
      p_project_id: workId.value ?? null,
      p_title: workTitle,
      p_description: description.value.trim(),
      p_authors: authors.value.trim(),
      p_download_url: downloadUrl,
      p_cover_url: coverUrl,
      p_screenshots: images,
    })
    if (!isLeader.value || myTeam.value?.id !== team.id) return
    if (dbError) {
      error.value = workError(dbError.details, '保存失败，请稍后重试。')
      return
    }
    success.value = workId.value ? '修改已保存。' : '作品已提交。'
    revision.value = (revision.value ?? 0) + 1
    dirty.value = false
    workId.value = data as string
    savedTitle.value = workTitle
  } catch {
    error.value = uploading ? '图片上传失败，请检查网络连接并重试。' : '保存失败，请稍后重试。'
  } finally {
    submitting.value = false
  }
}

function workError(detail: string, fallback: string) {
  if (detail === 'link_locked') return '提交已截止，请联系管理员批准并更新下载链接。'
  if (detail === 'work_changed') return '作品已在其他页面更新或删除，请刷新后重试。'
  if (detail === 'submissions_closed') return '当前时段无法保存这份作品。提交截止后，可在展区开放期间修改已展示的作品。'
  return fallback
}

async function removeWork() {
  const team = myTeam.value
  const projectId = workId.value
  if (!team || !projectId || !isLeader.value || busy.value || !confirmingDelete.value) return
  error.value = success.value = ''
  deleting.value = true
  try {
    const { error: dbError } = await supabase.rpc('withdraw_game_jam_work', {
      p_team_id: team.id,
      p_project_id: projectId,
    })
    if (!isLeader.value || myTeam.value?.id !== team.id) return
    if (dbError) {
      error.value = workError(dbError.details, '删除失败，请稍后重试。')
      return
    }
    dirty.value = false
    clearWork()
    success.value = '作品已删除。'
  } catch {
    error.value = '删除失败，请稍后重试。'
  } finally {
    deleting.value = false
  }
}

const inputClass = 'mt-2 w-full px-4 py-2.5 bg-input-bg border border-input-border text-text-primary placeholder-text-muted text-sm focus:border-accent focus:outline-none'
const fileInputClass = inputClass + ' file:mr-3 file:cursor-pointer file:border-0 file:bg-btn-bg file:px-3 file:py-1 file:text-btn-text'
</script>

<template>
  <div class="min-h-screen bg-bg-primary flex flex-col items-center pt-8 pb-24 px-4">
    <div class="w-full max-w-lg">
      <h1 class="text-3xl font-bold text-text-primary mb-2">{{ workId ? '管理作品' : '提交作品' }}</h1>
      <p v-if="submissionsEnabled" class="text-sm text-text-secondary mb-8">{{ workId ? '队长可以修改或删除本队作品。' : '队长可提交游戏信息。展区开放后，公开作品将显示在展区。' }}</p>

      <template v-if="statusLoadFailed">
        <p role="alert" class="mt-4 text-sm text-red-400">暂时无法确认作品提交状态。</p>
        <button type="button" class="mt-3 text-sm text-text-secondary underline" @click="checkSubmissionStatus">重试</button>
      </template>
      <p v-else-if="submissionsEnabled === null || !authReady || !lastUpdated" role="status" class="mt-4 text-sm text-text-secondary">正在读取作品提交状态…</p>
      <p v-else-if="!submissionsEnabled" class="mt-4 text-sm text-text-secondary">作品提交暂未开放。</p>

      <template v-else-if="!isLoggedIn && !teamsLoading">
        <div class="p-6 bg-bg-secondary border border-border text-center">
          <p class="text-text-secondary mb-4">请登录后提交作品。</p>
          <button type="button" class="px-4 py-2 bg-btn-bg text-btn-text" @click="promptAuth('login')">登录</button>
        </div>
      </template>

      <template v-else-if="teamsLoading || (user?.teamId && !myTeam)">
        <div class="p-6 bg-bg-secondary border border-border text-center">
          <p class="text-text-secondary">正在加载队伍…</p>
        </div>
      </template>

      <template v-else-if="!myTeam">
        <div class="p-6 bg-bg-secondary border border-border text-center">
          <p class="text-text-secondary">请先加入或创建队伍。</p>
          <RouterLink to="/#teams" class="inline-block mt-4 px-6 py-2 bg-btn-bg text-btn-text text-sm font-bold hover:bg-btn-hover transition-colors">查看队伍</RouterLink>
        </div>
      </template>

      <template v-else-if="!isLeader">
        <div class="p-6 bg-bg-secondary border border-border text-center">
          <p class="text-text-secondary">请由队长提交作品。</p>
        </div>
      </template>

      <template v-else>
        <form @input="dirty = true" class="p-6 bg-bg-secondary border border-border space-y-5" @submit.prevent="submit">
          <div class="flex items-center justify-between gap-3">
            <p class="text-lg font-bold text-text-primary">{{ myTeam.name }}</p>
            <RouterLink to="/projects" class="text-sm text-text-secondary underline">查看展区</RouterLink>
          </div>
          <fieldset :disabled="busy || confirmingDelete" class="space-y-4 disabled:opacity-60">
            <label class="block text-sm text-text-primary">
              游戏名称
              <input v-model="title" required maxlength="80" :class="inputClass" />
            </label>
            <label class="block text-sm text-text-primary">
              作者
              <input v-model="authors" required maxlength="200" :class="inputClass" />
            </label>
            <label class="block text-sm text-text-primary">
              游戏介绍
              <textarea v-model="description" required rows="5" maxlength="3000" :class="inputClass" />
            </label>
            <label class="block text-sm text-text-primary">
              下载链接
              <input v-model="download" required type="url" placeholder="https://…" :class="inputClass" />
            </label>
            <div>
              <label for="work-cover" class="block text-sm text-text-primary">封面图片 <span class="text-text-secondary">（选填）</span></label>
              <input id="work-cover" type="file" :accept="imageAccept" :class="fileInputClass"
                aria-describedby="work-cover-help work-image-help" @change="selectImages($event, true)" />
              <p id="work-cover-help" class="mt-2 text-xs text-text-secondary">未上传封面时，展区会使用第一张截图。</p>
              <div v-if="cover" class="mt-3 w-fit max-w-full">
                <div class="h-24 w-40 overflow-hidden border border-border">
                  <ProjectImage :src="cover.preview ?? cover.url" alt="封面预览" />
                </div>
                <button type="button" class="mt-1 text-xs text-text-secondary underline" @click="removeImage()">移除封面</button>
              </div>
            </div>
            <div>
              <label for="work-screenshots" class="block text-sm text-text-primary">截图</label>
              <input id="work-screenshots" type="file" multiple :accept="imageAccept" :class="fileInputClass"
                aria-describedby="work-image-help" @change="selectImages($event, false)" />
              <p id="work-image-help" class="mt-2 text-xs text-text-secondary">至少上传一张截图。封面和截图支持 JPG、PNG、WebP，单张不超过 5 MB。</p>
              <ul v-if="screenshots.length" class="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
                <li v-for="(image, index) in screenshots" :key="index" class="min-w-0">
                  <div class="aspect-video overflow-hidden border border-border">
                    <ProjectImage :src="image.preview ?? image.url" :alt="`截图 ${index + 1} 预览`" />
                  </div>
                  <button type="button" class="mt-1 text-xs text-text-secondary underline" @click="removeImage(index)">移除截图 {{ index + 1 }}</button>
                </li>
              </ul>
            </div>
          </fieldset>
          <p v-if="loading" role="status" class="text-sm text-text-secondary">正在读取已提交的作品…</p>
          <p v-if="loadFailed" role="alert" class="text-sm text-red-400">无法读取已提交的作品，请刷新后重试。</p>
          <p v-if="error" role="alert" class="text-sm text-red-400">{{ error }}</p>
          <p v-if="success" role="status" class="text-sm text-emerald-400">{{ success }}</p>
          <button type="submit" :disabled="busy || confirmingDelete"
            class="w-full py-3 bg-btn-bg text-btn-text text-sm font-semibold hover:bg-btn-hover disabled:opacity-50 transition-colors">
            {{ submitting ? '保存中…' : workId ? '保存修改' : '提交作品' }}
          </button>
          <template v-if="workId">
            <button v-if="!confirmingDelete" type="button" :disabled="busy"
              class="py-2 text-sm text-red-400 underline disabled:opacity-50"
              @click="confirmingDelete = true">删除作品</button>
            <div v-else role="group" aria-labelledby="confirm-work-removal"
              class="space-y-3 border border-border p-4">
              <p id="confirm-work-removal" class="text-sm text-text-primary break-words">确认删除「{{ savedTitle }}」并从展区移除？</p>
              <div class="flex flex-wrap gap-3">
                <button type="button" :disabled="deleting" class="px-3 py-2 text-sm border border-border"
                  @click="confirmingDelete = false">取消</button>
                <button type="button" :disabled="deleting" class="px-3 py-2 text-sm text-red-400 border border-border"
                  @click="removeWork">{{ deleting ? '删除中…' : '确认删除' }}</button>
              </div>
            </div>
          </template>
        </form>
      </template>
    </div>
  </div>
</template>
