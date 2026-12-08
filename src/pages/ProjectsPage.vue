<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import QRCode from 'qrcode'
import ProjectImage from '../components/showcase/ProjectImage.vue'
import { useAuth } from '../composables/useAuth'
import { useI18n } from '../composables/useI18n'
import { isShowcaseDemo, supabase } from '../lib/supabase'
import { castVote, loadShowcase, loadWorkSubmissionsEnabled, showcaseUrl, type Showcase, type ShowcaseProject } from '../lib/showcase'

const copy = {
  zh: {
    title: '作品展区', intro: '浏览参赛作品，下载游戏试玩。',
    submit: '提交或管理作品', open: '投票进行中', closed: '投票已结束', scheduled: '投票尚未开始',
    hidden: '投票截止后分别公布玩家票与选手票。', testNote: '测试票单独记录。', opens: '开始时间', closes: '截止时间',
    galleryScheduled: '作品展区尚未开放。',
    loading: '正在加载作品…', empty: '暂时没有公开作品。', browse: '浏览作品',
    about: '游戏介绍', authors: '作者', download: '下载游戏', sampleDownload: '下载示例文件',
    noDownload: '下载链接暂不可用', vote: '为这款作品投一票', votingTest: '测试投票进行中',
    sending: '提交中…', signIn: '登录后可投票，每个账号最多三票。',
    own_work: '选手不能投票给本队作品。', quota_used: '你的三票已全部用完。',
    remaining: (n: number) => `还可投 ${n} 票`,
    receipt: '投票已记录。', already: '这张票已记录。', unavailable: '这款作品暂时无法投票。',
    loadError: '作品展区暂时无法加载。', voteError: '投票提交失败，请重试。', retry: '重试',
    cover: '封面', screenshot: '截图', gallery: '游戏图片',
    results: '投票结果', game: '作品', playerCount: '玩家票', developerCount: '选手票',
  },
  en: {
    title: 'Game Showcase', intro: 'Explore the Game Jam entries and download a game to play.',
    submit: 'Submit or manage a game', open: 'Voting is open', closed: 'Voting has ended', scheduled: 'Voting has not started',
    hidden: 'Player and participant vote counts appear after voting closes.', testNote: 'Test ballots are recorded separately.', opens: 'Opens', closes: 'Closes',
    galleryScheduled: 'The showcase has not opened yet.',
    loading: 'Loading entries…', empty: 'No public entries yet.', browse: 'Browse games',
    about: 'About the game', authors: 'By', download: 'Download game', sampleDownload: 'Download sample file',
    noDownload: 'Download unavailable', vote: 'Vote for this game', votingTest: 'Test voting is open',
    sending: 'Submitting…', signIn: 'Sign in to vote. Each account has three votes.',
    own_work: 'Participants cannot vote for their own team’s game.', quota_used: 'You have used all three votes.',
    remaining: (n: number) => `${n} vote${n === 1 ? '' : 's'} remaining`,
    receipt: 'Vote recorded.', already: 'This vote is already recorded.', unavailable: 'This entry is unavailable for voting.',
    loadError: 'The showcase could not load.', voteError: 'Your vote could not be submitted. Please try again.', retry: 'Retry',
    cover: 'Cover', screenshot: 'Screenshot', gallery: 'Game images',
    results: 'Voting results', game: 'Game', playerCount: 'Player votes', developerCount: 'Participant votes',
  },
} as const

const route = useRoute()
const router = useRouter()
const { locale } = useI18n()
const { user, promptAuth } = useAuth()
const labels = computed(() => copy[locale.value])
const showcase = ref<Showcase>()
const submissionsEnabled = ref(false)
const loadFailed = ref(false)
// In-site ballots are paused for this edition, including in the local demo.
const onsiteVotingEnabled = false
const surveyUrl = computed(() => showcaseUrl(showcase.value?.survey_url ?? null))
const suppliedQr = computed(() => showcaseUrl(showcase.value?.survey_qr_url ?? null))
const generatedQr = ref('')
watch([surveyUrl, suppliedQr], async ([url, qr], _, onCleanup) => {
  generatedQr.value = ''
  if (!url || qr) return
  let current = true
  onCleanup(() => { current = false })
  const image = await QRCode.toDataURL(url, { width: 160, margin: 4 }).catch(() => '')
  if (current) generatedQr.value = image
})
const surveyQr = computed(() => suppliedQr.value || generatedQr.value)
const selectedImage = ref(0)
const pending = ref<string>()
const notice = ref<{ project: string; message: 'receipt' | 'already' | 'unavailable' | 'voteError' | 'closed' | 'scheduled' | 'own_work' | 'quota_used' }>()

let timer: ReturnType<typeof setTimeout> | undefined
let request = 0
let mounted = false

const project = computed(() => {
  const entries = showcase.value?.projects ?? []
  return entries.find(work => work.id === route.query.game) ?? entries[0]
})

const gallery = computed(() => {
  const current = project.value
  if (!current) return []
  const cover = showcaseUrl(current.cover_url)
  const screenshots = [...new Set(current.screenshots.flatMap(value => {
    const src = showcaseUrl(value)
    return src && src !== cover ? [src] : []
  }))]
  const images = screenshots.map((src, index) => ({ src, label: `${labels.value.screenshot} ${index + 1}` }))
  return cover ? [{ src: cover, label: labels.value.cover }, ...images] : images
})
const activeImage = computed(() => gallery.value[selectedImage.value] ?? gallery.value[0])
const download = computed(() => showcaseUrl(project.value?.download_url ?? null))
const isOwnWork = computed(() => !!project.value && showcase.value?.own_project_id === project.value.id)
const resultRows = computed(() => {
  const entries = new Map(showcase.value?.projects.map(work => [work.id, work.title]))
  return (showcase.value?.results ?? []).map(result => ({ ...result, title: result.title ?? entries.get(result.project_id) }))
})

watch(() => project.value?.id, () => { selectedImage.value = 0 })
watch(() => user.value?.id, () => {
  if (showcase.value) showcase.value.voted_project_ids = []
  notice.value = undefined
  if (showcase.value) {
    showcase.value.remaining_votes = null
    showcase.value.own_project_id = null
  }
  if (mounted) void refresh()
})

function formatTime(value: string) {
  return new Intl.DateTimeFormat(locale.value === 'zh' ? 'zh-CN' : 'en-GB', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Shanghai',
  }).format(new Date(value))
}

async function refresh() {
  clearTimeout(timer)
  const currentRequest = ++request
  let nextRefresh = 30000
  try {
    const [data, canSubmit] = await Promise.all([
      loadShowcase(),
      isShowcaseDemo ? false : loadWorkSubmissionsEnabled().catch(() => false),
    ])
    if (!mounted || currentRequest !== request) return
    showcase.value = data
    submissionsEnabled.value = canSubmit
    loadFailed.value = false
    const voteBoundary = data.phase === 'open' ? data.closes_at : data.phase === 'scheduled' ? data.opens_at : null
    const nextBoundary = (!data.gallery_open && data.gallery_opens_at) || voteBoundary
    if (nextBoundary) {
      const untilBoundary = Date.parse(nextBoundary) - Date.parse(data.server_time)
      nextRefresh = Math.min(nextRefresh, Math.max(250, untilBoundary + 100))
    }
  } catch {
    if (currentRequest === request) {
      loadFailed.value = true
      submissionsEnabled.value = false
    }
  } finally {
    if (mounted && currentRequest === request) timer = setTimeout(refresh, nextRefresh)
  }
}

function choose(work: ShowcaseProject) {
  void router.replace({ query: { ...route.query, game: work.id } })
}

async function vote(projectId: string) {
  if (!onsiteVotingEnabled || showcase.value?.phase !== 'open' || pending.value) return
  pending.value = projectId
  notice.value = undefined
  try {
    const voter = isShowcaseDemo ? undefined : (await supabase.auth.getSession()).data.session?.user.id
    if (!voter && !isShowcaseDemo) {
      promptAuth('login')
      return
    }
    // Retrying an uncertain response resends the same ballot.
    const key = ['gamejam-2026', voter, showcase.value.voting_test ? 'test' : 'formal', projectId].join(':')
    const ballotId = sessionStorage.getItem(key) ?? crypto.randomUUID()
    sessionStorage.setItem(key, ballotId)
    const { status, remaining } = await castVote(projectId, ballotId)
    if (!isShowcaseDemo && voter !== (await supabase.auth.getSession()).data.session?.user.id) return
    sessionStorage.removeItem(key)
    if (showcase.value) showcase.value.remaining_votes = remaining
    const message = status === 'recorded' ? 'receipt' : status === 'already_recorded' ? 'already' : status
    notice.value = { project: projectId, message }
    if (!isShowcaseDemo || status !== 'recorded') await refresh()
  } catch {
    notice.value = { project: projectId, message: 'voteError' }
  } finally {
    pending.value = undefined
  }
}

onMounted(() => {
  mounted = true
  void refresh()
})

onUnmounted(() => {
  mounted = false
  clearTimeout(timer)
})
</script>

<template>
  <main class="showcase">
    <div class="showcase-wrap">
      <header class="showcase-heading">
        <div>
          <h1 class="heading-serif">{{ labels.title }}</h1>
          <p>{{ labels.intro }}</p>
        </div>
        <RouterLink v-if="submissionsEnabled" to="/submit" class="submit-work">{{ labels.submit }} <span aria-hidden="true">↗</span></RouterLink>
      </header>

      <aside v-if="showcase?.gallery_open && (surveyUrl || surveyQr)" class="survey" aria-labelledby="survey-title">
        <div>
          <h2 id="survey-title">{{ locale === 'zh' ? '活动投票问卷' : 'Voting survey' }}</h2>
          <a v-if="surveyUrl" :href="surveyUrl" target="_blank" rel="noopener noreferrer" class="text-action">
            {{ locale === 'zh' ? '打开问卷 ↗' : 'Open survey ↗' }}
          </a>
        </div>
        <img v-if="surveyQr" :src="surveyQr" :alt="locale === 'zh' ? '投票问卷二维码' : 'Voting survey QR code'" width="120" height="120" />
      </aside>

      <div v-if="onsiteVotingEnabled && showcase && showcase.phase !== 'paused'" class="voting-status" :data-phase="showcase.phase">
        <span class="status-dot" aria-hidden="true"></span>
        <strong>{{ showcase.voting_test ? labels.votingTest : labels[showcase.phase] }}</strong>
        <span v-if="showcase.phase === 'scheduled' && showcase.opens_at">{{ labels.opens }} · {{ formatTime(showcase.opens_at) }} UTC+8</span>
        <span v-if="showcase.phase === 'open' && showcase.closes_at">{{ labels.closes }} · {{ formatTime(showcase.closes_at) }} UTC+8</span>
        <span v-if="showcase.phase !== 'closed'" class="status-note">{{ showcase.voting_test ? labels.testNote : labels.hidden }}</span>
        <a v-else-if="resultRows.length" class="result-link" href="#voting-results">{{ labels.results }} ↓</a>
      </div>

      <p v-if="loadFailed" class="feedback" role="alert">
        {{ labels.loadError }} <button class="text-action" type="button" @click="refresh">{{ labels.retry }}</button>
      </p>
      <p v-else-if="!showcase" class="feedback" role="status">{{ labels.loading }}</p>
      <p v-else-if="!showcase.gallery_open" class="feedback">{{ labels.galleryScheduled }}</p>
      <p v-else-if="!project" class="feedback">{{ labels.empty }}</p>

      <template v-if="showcase && project">
        <article class="featured-work" :aria-label="project.title">
          <div class="work-media">
            <div class="main-image">
              <ProjectImage :key="project.id" :src="activeImage?.src"
                :fallback="showcaseUrl(project.screenshots[0] ?? null)"
                :alt="`${project.title} · ${activeImage?.label ?? labels.gallery}`" />
            </div>
            <div v-if="gallery.length > 1" class="filmstrip" :aria-label="labels.gallery" role="group">
              <button v-for="(image, index) in gallery" :key="image.src" type="button"
                :aria-pressed="selectedImage === index" :aria-label="image.label" @click="selectedImage = index">
                <ProjectImage :src="image.src" alt="" />
              </button>
            </div>
          </div>

          <div class="work-info">
            <p class="team-name">{{ project.team_name }}</p>
            <h2>{{ project.title }}</h2>
            <p class="work-authors">{{ labels.authors }} · {{ project.authors }}</p>
            <div class="work-description">
              <h3>{{ labels.about }}</h3>
              <p>{{ project.description }}</p>
            </div>
            <a v-if="download" class="download" :href="download" target="_blank" rel="noopener noreferrer"
              :download="isShowcaseDemo ? 'game-jam-sample.txt' : undefined">
              <svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.7">
                <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" />
              </svg>
              {{ isShowcaseDemo ? labels.sampleDownload : labels.download }}
            </a>
            <p v-else class="minor-text">{{ labels.noDownload }}</p>

            <div v-if="onsiteVotingEnabled && showcase.phase === 'open'" class="work-voting">
              <div class="vote-actions">
                <button type="button" :disabled="!!pending || showcase.voted_project_ids?.includes(project.id) || isOwnWork || showcase.remaining_votes === 0" @click="vote(project.id)">
                  {{ pending === project.id ? labels.sending : labels.vote }}
                </button>
              </div>
              <p v-if="isOwnWork" class="minor-text">{{ labels.own_work }}</p>
              <p v-else-if="showcase.voted_project_ids?.includes(project.id)" class="minor-text">{{ labels.already }}</p>
              <p v-else-if="showcase.remaining_votes === 0" class="minor-text">{{ labels.quota_used }}</p>
              <p v-else-if="showcase.remaining_votes != null" class="minor-text">{{ labels.remaining(showcase.remaining_votes) }}</p>
              <p v-else-if="!user && !isShowcaseDemo" class="minor-text">{{ labels.signIn }}</p>
            </div>
            <p v-if="onsiteVotingEnabled && notice?.project === project.id" class="vote-notice" role="status">{{ labels[notice.message] }}</p>
          </div>
        </article>

        <section class="project-list" aria-labelledby="browse-title">
          <h2 id="browse-title">{{ labels.browse }}</h2>
          <div class="project-grid">
            <button v-for="work in showcase.projects" :key="work.id" type="button" class="project-card"
              :aria-pressed="project.id === work.id" @click="choose(work)">
              <span class="card-image">
                <ProjectImage :src="showcaseUrl(work.cover_url)" :fallback="showcaseUrl(work.screenshots[0] ?? null)" alt="" lazy />
              </span>
              <span class="card-info"><strong>{{ work.title }}</strong><span>{{ work.team_name }}</span></span>
            </button>
          </div>
        </section>

        <section v-if="onsiteVotingEnabled && showcase.phase === 'closed' && resultRows.length" id="voting-results" class="results" aria-labelledby="results-title">
          <h2 id="results-title">{{ labels.results }}</h2>
          <div class="results-table">
            <table :aria-label="labels.results">
              <thead>
                <tr><th scope="col">{{ labels.game }}</th>
                  <th scope="col">{{ labels.playerCount }}</th><th scope="col">{{ labels.developerCount }}</th></tr>
              </thead>
              <tbody>
                <tr v-for="row in resultRows" :key="row.project_id">
                  <th scope="row">{{ row.title }}</th>
                  <td>{{ row.player_votes }}</td><td>{{ row.developer_votes }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </template>
    </div>
  </main>
</template>

<style scoped>
.showcase {
  --action-tint: var(--color-accent);
  min-height: 100vh;
  padding: 2rem 1.5rem 5rem;
  background: var(--color-bg-primary);
  color: var(--color-text-primary);
}
.showcase-wrap { max-width: 72rem; margin: 0 auto; }
.showcase-heading { display: flex; align-items: end; justify-content: space-between; gap: 1rem; }
.showcase-heading h1 { margin: 0; font-size: clamp(2.1rem, 5vw, 3.7rem); line-height: 1.1; font-weight: 740; letter-spacing: -.035em; }
.showcase-heading { margin-bottom: 1.5rem; }
.survey { display: flex; align-items: center; justify-content: space-between; gap: 1rem; margin-bottom: 1.5rem; border: 1px solid var(--color-border); border-radius: .6rem; padding: 1rem; }
.survey h2 { font-weight: 650; margin-bottom: .4rem; }
.showcase-heading p { margin-top: .8rem; color: var(--color-text-secondary); line-height: 1.55; }
.submit-work { flex-shrink: 0; font-size: .86rem; padding: .55rem .8rem; border: 1px solid var(--color-border); border-radius: .45rem; }
.submit-work:hover, .text-action:hover, .result-link:hover { color: var(--action-tint); }
.voting-status { display: flex; flex-wrap: wrap; align-items: center; gap: .55rem .8rem; margin: 1.65rem 0 1.2rem; padding: .7rem .9rem; background: var(--color-bg-secondary); border: 1px solid var(--color-border); border-radius: .5rem; color: var(--color-text-secondary); font-size: .82rem; }
.voting-status strong { color: var(--color-text-primary); }
.status-dot { border-radius: 50%; width: .52rem; height: .52rem; background: var(--color-text-tertiary); }
.voting-status[data-phase="open"] .status-dot { background: var(--action-tint); }
.status-note, .result-link { margin-inline-start: auto; }
.feedback { margin-block: 1.2rem; padding: 1.25rem; border: 1px solid var(--color-border); border-radius: .5rem; color: var(--color-text-secondary); }
.text-action { text-decoration: underline; }
.featured-work { display: grid; grid-template-columns: minmax(0, 1.62fr) minmax(0, 1fr); background: var(--color-bg-card); border: 1px solid var(--color-border); border-radius: .8rem; overflow: hidden; }
.work-media { background: var(--color-bg-primary); min-width: 0; }
.main-image { aspect-ratio: 16 / 9; overflow: hidden; }
.main-image :deep(img) { object-fit: contain; }
.filmstrip { display: flex; gap: .65rem; overflow-x: auto; padding: .7rem .85rem .8rem; }
.filmstrip button { flex: 0 0 5.9rem; aspect-ratio: 16 / 9; border: 2px solid transparent; padding: 2px; border-radius: .35rem; overflow: hidden; opacity: .72; }
.filmstrip button[aria-pressed="true"], .filmstrip button:hover { border-color: var(--action-tint); opacity: 1; }
.work-info { padding: clamp(1.25rem, 3vw, 2rem); }
.team-name { color: var(--action-tint); font-size: .87rem; font-weight: 650; overflow-wrap: anywhere; }
.work-info h2 { margin: .28rem 0 .45rem; font-size: clamp(1.65rem, 3.5vw, 2.55rem); line-height: 1.15; font-weight: 730; overflow-wrap: anywhere; }
.work-authors { margin-bottom: 1.1rem; color: var(--color-text-secondary); font-size: .875rem; overflow-wrap: anywhere; }
.work-info h3 { font-size: .94rem; font-weight: 680; }
.work-description p { margin: .38rem 0 1.2rem; color: var(--color-text-secondary); font-size: .92rem; line-height: 1.7; white-space: pre-wrap; overflow-wrap: anywhere; }
.download { display: inline-flex; align-items: center; justify-content: center; gap: .55rem; padding: .65rem .9rem; min-height: 2.65rem; border: 1px solid var(--color-border-strong); border-radius: .4rem; background: var(--color-bg-elevated); font-size: .87rem; font-weight: 650; }
.download:hover { border-color: var(--action-tint); }
.work-voting { margin-top: 1.4rem; padding-top: 1rem; border-top: 1px solid var(--color-border); }
.vote-actions { display: grid; grid-template-columns: 1fr 1fr; gap: .6rem; margin: .6rem 0 .5rem; }
.vote-actions button { min-height: 2.6rem; padding: .45rem .55rem; border: 1px solid var(--color-border-strong); border-radius: .4rem; background: var(--color-btn-bg); color: var(--color-btn-text); font-size: .84rem; font-weight: 720; }
.vote-actions button[data-kind="developer"] { background: transparent; color: var(--color-text-primary); }
.vote-actions button:hover:enabled { filter: brightness(1.13); }
.vote-actions button:disabled { opacity: .65; cursor: default; }
.minor-text, .vote-notice { font-size: .81rem; color: var(--color-text-secondary); line-height: 1.6; }
.vote-notice { margin-top: .5rem; color: var(--action-tint); }
.project-list, .results { margin-top: 2.5rem; }
.project-list h2, .results h2 { font-size: 1.42rem; font-weight: 700; }
.project-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(12rem, 100%), 1fr)); gap: .85rem; margin-top: .85rem; }
.project-card { display: block; min-width: 0; max-width: 21rem; text-align: start; border: 1px solid var(--color-border); border-radius: .6rem; overflow: hidden; background: var(--color-bg-card); }
.project-card[aria-pressed="true"], .project-card:hover { border-color: var(--action-tint); }
.card-image { display: block; aspect-ratio: 16 / 9; overflow: hidden; }
.card-info { display: grid; gap: .25rem; padding: .68rem .8rem; overflow-wrap: anywhere; }
.card-info span { font-size: .79rem; color: var(--color-text-secondary); }
.results { scroll-margin-top: 5rem; }
.results-table { margin-top: .85rem; overflow-x: auto; border: 1px solid var(--color-border); border-radius: .6rem; }
table { width: 100%; border-collapse: collapse; font-size: .86rem; }
th, td { text-align: start; padding: .7rem .85rem; border-bottom: 1px solid var(--color-border); }
thead { background: var(--color-bg-elevated); }
tbody tr:last-child > * { border-bottom: 0; }
button:focus-visible, a:focus-visible { outline: 2px solid var(--action-tint); outline-offset: 3px; }
@media (max-width: 760px) {
  .showcase { padding: 1.5rem .95rem 3rem; }
  .featured-work { grid-template-columns: 1fr; }
  .showcase-heading { align-items: start; flex-wrap: wrap; }
  .status-note { flex-basis: 100%; margin-inline-start: 0; }
}
</style>
