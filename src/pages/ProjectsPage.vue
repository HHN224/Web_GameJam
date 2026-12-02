<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import ProjectImage from '../components/showcase/ProjectImage.vue'
import { useI18n } from '../composables/useI18n'
import { isShowcaseDemo } from '../lib/supabase'
import { castVote, loadShowcase, showcaseUrl, type Showcase, type ShowcaseProject, type VoteKind } from '../lib/showcase'

const copy = {
  zh: {
    title: '作品展区', intro: '试玩 Game Jam 参赛作品，为你喜欢的游戏投一票。',
    submit: '提交作品', open: '投票进行中', closed: '投票已结束', scheduled: '投票尚未开始',
    hidden: '投票截止后公布票数和排名。', opens: '开始时间', closes: '截止时间',
    loading: '正在加载作品…', empty: '暂时没有公开作品。', browse: '浏览作品',
    about: '游戏介绍', download: '下载游戏', sampleDownload: '下载示例文件',
    noDownload: '下载链接暂不可用', vote: '为这款游戏投票',
    player: '投玩家票', developer: '投开发者票', voted: '已投',
    sending: '提交中…', playerNote: '玩家无需登录，参赛成员请选择开发者票。同一浏览器每种票限投一次。',
    receipt: '投票已记录。', already: '这张票已记录。', unavailable: '这款作品暂时无法投票。',
    loadError: '作品展区暂时无法加载。', voteError: '投票提交失败，请重试。', retry: '重试',
    cover: '封面', screenshot: '截图', gallery: '游戏图片',
    results: '投票结果', overall: '总排行', playerRank: '玩家票排行', developerRank: '开发者票排行',
    rank: '排名', game: '作品', playerCount: '玩家票', developerCount: '开发者票', total: '总票数',
  },
  en: {
    title: 'Game Showcase', intro: 'Try the Game Jam entries and vote for the games you enjoy.',
    submit: 'Submit a game', open: 'Voting is open', closed: 'Voting has ended', scheduled: 'Voting has not started',
    hidden: 'Vote totals and rankings appear after voting closes.', opens: 'Opens', closes: 'Closes',
    loading: 'Loading entries…', empty: 'No public entries yet.', browse: 'Browse games',
    about: 'About the game', download: 'Download game', sampleDownload: 'Download sample file',
    noDownload: 'Download unavailable', vote: 'Vote for this game',
    player: 'Cast player vote', developer: 'Cast developer vote', voted: 'Voted',
    sending: 'Submitting…', playerNote: 'Players can vote as guests. Participants choose the developer vote. One vote per type and browser for this game.',
    receipt: 'Vote recorded.', already: 'This vote is already recorded.', unavailable: 'This entry is unavailable for voting.',
    loadError: 'The showcase could not load.', voteError: 'Your vote could not be submitted. Please try again.', retry: 'Retry',
    cover: 'Cover', screenshot: 'Screenshot', gallery: 'Game images',
    results: 'Voting results', overall: 'Overall', playerRank: 'Player ranking', developerRank: 'Developer ranking',
    rank: 'Rank', game: 'Game', playerCount: 'Player votes', developerCount: 'Developer votes', total: 'Total votes',
  },
} as const

const route = useRoute()
const router = useRouter()
const { locale } = useI18n()
const labels = computed(() => copy[locale.value])
const showcase = ref<Showcase>()
const loadFailed = ref(false)
const selectedImage = ref(0)
const pending = ref<string>()
const notice = ref<{ project: string; message: 'receipt' | 'already' | 'unavailable' | 'voteError' | 'closed' | 'scheduled' }>()
const ranking = ref<'total_rank' | 'player_rank' | 'developer_rank'>('total_rank')
const voteKinds = ['player', 'developer'] as const
const voterKey = 'game-jam-showcase-voter-v1'
let voterId: string | undefined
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
  const screenshots = current.screenshots.flatMap(value => {
    const src = showcaseUrl(value)
    return src && src !== cover ? [src] : []
  })
  const images = screenshots.map((src, index) => ({ src, label: `${labels.value.screenshot} ${index + 1}` }))
  return cover ? [{ src: cover, label: labels.value.cover }, ...images] : images
})
const activeImage = computed(() => gallery.value[selectedImage.value] ?? gallery.value[0])
const download = computed(() => showcaseUrl(project.value?.download_url ?? null))
const resultRows = computed(() => {
  const entries = new Map(showcase.value?.projects.map(work => [work.id, work.title]))
  return [...(showcase.value?.results ?? [])].sort((left, right) =>
    left[ranking.value] - right[ranking.value] ||
    (entries.get(left.project_id) ?? '').localeCompare(entries.get(right.project_id) ?? ''),
  ).map(result => ({ ...result, title: entries.get(result.project_id) }))
})
const ranks = computed(() => [
  { key: 'total_rank', label: labels.value.overall },
  { key: 'player_rank', label: labels.value.playerRank },
  { key: 'developer_rank', label: labels.value.developerRank },
] as const)

watch(() => project.value?.id, () => { selectedImage.value = 0 })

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
    const data = await loadShowcase(voterId)
    if (!mounted || currentRequest !== request) return
    showcase.value = data
    loadFailed.value = false
    const nextBoundary = data.phase === 'open' ? data.closes_at : data.phase === 'scheduled' ? data.opens_at : null
    if (nextBoundary) {
      const untilBoundary = Date.parse(nextBoundary) - Date.parse(data.server_time)
      nextRefresh = Math.min(nextRefresh, Math.max(250, untilBoundary + 100))
    }
  } catch {
    if (currentRequest === request) loadFailed.value = true
  } finally {
    if (mounted && currentRequest === request) timer = setTimeout(refresh, nextRefresh)
  }
}

function choose(work: ShowcaseProject) {
  void router.replace({ query: { ...route.query, game: work.id } })
}

function voted(projectId: string, kind: VoteKind) {
  return showcase.value?.ballots.some(ballot => ballot.project_id === projectId && ballot.kind === kind)
}

async function vote(projectId: string, kind: VoteKind) {
  if (showcase.value?.phase !== 'open' || !voterId || pending.value || voted(projectId, kind)) return
  pending.value = `${projectId}:${kind}`
  notice.value = undefined
  try {
    const status = await castVote(projectId, kind, voterId)
    const message = status === 'recorded' ? 'receipt' : status === 'already_recorded' ? 'already' : status
    notice.value = { project: projectId, message }
    if ((status === 'recorded' || status === 'already_recorded') && !voted(projectId, kind)) {
      showcase.value?.ballots.push({ project_id: projectId, kind })
    }
    await refresh()
  } catch {
    notice.value = { project: projectId, message: 'voteError' }
  } finally {
    pending.value = undefined
  }
}

onMounted(() => {
  mounted = true
  voterId = crypto.randomUUID()
  try {
    const saved = localStorage.getItem(voterKey)
    if (saved && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(saved)) voterId = saved
    else localStorage.setItem(voterKey, voterId)
  } catch {
    // Keep the current visitor ID for the lifetime of the page.
  }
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
          <h1>{{ labels.title }}</h1>
          <p>{{ labels.intro }}</p>
        </div>
        <RouterLink v-if="!isShowcaseDemo" to="/submit" class="submit-work">{{ labels.submit }} <span aria-hidden="true">↗</span></RouterLink>
      </header>

      <div v-if="showcase" class="voting-status" :data-phase="showcase.phase">
        <span class="status-dot" aria-hidden="true"></span>
        <strong>{{ labels[showcase.phase] }}</strong>
        <span v-if="showcase.phase === 'scheduled' && showcase.opens_at">{{ labels.opens }} · {{ formatTime(showcase.opens_at) }} UTC+8</span>
        <span v-if="showcase.phase === 'open' && showcase.closes_at">{{ labels.closes }} · {{ formatTime(showcase.closes_at) }} UTC+8</span>
        <span v-if="showcase.phase !== 'closed'" class="status-note">{{ labels.hidden }}</span>
        <a v-else-if="resultRows.length" class="result-link" href="#voting-results">{{ labels.results }} ↓</a>
      </div>

      <p v-if="loadFailed" class="feedback" role="alert">
        {{ labels.loadError }} <button class="text-action" type="button" @click="refresh">{{ labels.retry }}</button>
      </p>
      <p v-else-if="!showcase" class="feedback" role="status">{{ labels.loading }}</p>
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

            <div v-if="showcase.phase === 'open'" class="work-voting">
              <h3>{{ labels.vote }}</h3>
              <div class="vote-actions">
                <button v-for="kind in voteKinds" :key="kind" type="button" :data-kind="kind"
                  :disabled="!!pending || voted(project.id, kind)" @click="vote(project.id, kind)">
                  {{ labels[kind] }}<span v-if="voted(project.id, kind)"> · {{ labels.voted }}</span>
                  <span v-else-if="pending === `${project.id}:${kind}`"> · {{ labels.sending }}</span>
                </button>
              </div>
              <p class="minor-text">{{ labels.playerNote }}</p>
            </div>
            <p v-if="notice?.project === project.id" class="vote-notice" role="status">{{ labels[notice.message] }}</p>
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

        <section v-if="showcase.phase === 'closed' && resultRows.length" id="voting-results" class="results" aria-labelledby="results-title">
          <div class="result-heading">
            <h2 id="results-title">{{ labels.results }}</h2>
            <div class="ranking-options" role="group" :aria-label="labels.rank">
              <button v-for="option in ranks" :key="option.key" type="button"
                :aria-pressed="ranking === option.key" @click="ranking = option.key">{{ option.label }}</button>
            </div>
          </div>
          <div class="results-table">
            <table :aria-label="labels.results">
              <thead>
                <tr><th scope="col">{{ labels.rank }}</th><th scope="col">{{ labels.game }}</th>
                  <th scope="col">{{ labels.playerCount }}</th><th scope="col">{{ labels.developerCount }}</th><th scope="col">{{ labels.total }}</th></tr>
              </thead>
              <tbody>
                <tr v-for="row in resultRows" :key="row.project_id">
                  <td>{{ row[ranking] }}</td><th scope="row">{{ row.title }}</th>
                  <td>{{ row.player_votes }}</td><td>{{ row.developer_votes }}</td><td>{{ row.total_votes }}</td>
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
  --action-tint: #56d9b9;
  --action-dark: #092b25;
  --developer-tint: #a8b7fa;
  min-height: 100vh;
  padding: 7rem 1.5rem 5rem;
  background: radial-gradient(ellipse 58rem 28rem at 42% 0, color-mix(in srgb, var(--color-bg-elevated) 75%, var(--color-bg-primary)), transparent), var(--color-bg-primary);
  color: var(--color-text-primary);
}
:global(.light) .showcase { --action-tint: #087762; --action-dark: #fcfffd; --developer-tint: #404f9f; }
.showcase-wrap { max-width: 72rem; margin: 0 auto; }
.showcase-heading, .result-heading { display: flex; align-items: end; justify-content: space-between; gap: 1rem; }
.showcase-heading h1 { margin: 0; font-size: clamp(2.1rem, 5vw, 3.7rem); line-height: 1.1; font-weight: 740; letter-spacing: -.035em; }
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
.work-info h2 { margin: .28rem 0 1.1rem; font-size: clamp(1.65rem, 3.5vw, 2.55rem); line-height: 1.15; font-weight: 730; overflow-wrap: anywhere; }
.work-info h3 { font-size: .94rem; font-weight: 680; }
.work-description p { margin: .38rem 0 1.2rem; color: var(--color-text-secondary); font-size: .92rem; line-height: 1.7; white-space: pre-wrap; overflow-wrap: anywhere; }
.download { display: inline-flex; align-items: center; justify-content: center; gap: .55rem; padding: .65rem .9rem; min-height: 2.65rem; border: 1px solid var(--color-border-strong); border-radius: .4rem; background: var(--color-bg-elevated); font-size: .87rem; font-weight: 650; }
.download:hover { border-color: var(--action-tint); }
.work-voting { margin-top: 1.4rem; padding-top: 1rem; border-top: 1px solid var(--color-border); }
.vote-actions { display: grid; grid-template-columns: 1fr 1fr; gap: .6rem; margin: .6rem 0 .5rem; }
.vote-actions button { min-height: 2.6rem; padding: .45rem .55rem; border: 1px solid var(--action-tint); border-radius: .4rem; background: var(--action-tint); color: var(--action-dark); font-size: .84rem; font-weight: 720; }
.vote-actions button[data-kind="developer"] { background: transparent; color: var(--developer-tint); border-color: color-mix(in srgb, var(--developer-tint) 55%, transparent); }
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
.ranking-options { display: flex; flex-wrap: wrap; gap: .35rem; }
.ranking-options button { padding: .42rem .55rem; font-size: .81rem; border: 1px solid var(--color-border); border-radius: .35rem; }
.ranking-options button[aria-pressed="true"] { color: var(--action-tint); border-color: var(--action-tint); }
.results-table { margin-top: .85rem; overflow-x: auto; border: 1px solid var(--color-border); border-radius: .6rem; }
table { width: 100%; min-width: 28rem; border-collapse: collapse; font-size: .86rem; }
th, td { text-align: start; padding: .7rem .85rem; border-bottom: 1px solid var(--color-border); }
thead { background: var(--color-bg-elevated); }
tbody tr:last-child > * { border-bottom: 0; }
button:focus-visible, a:focus-visible { outline: 2px solid var(--action-tint); outline-offset: 3px; }
@media (max-width: 760px) {
  .showcase { padding: 5.7rem .95rem 3rem; }
  .featured-work { grid-template-columns: 1fr; }
  .showcase-heading, .result-heading { align-items: start; flex-wrap: wrap; }
  .status-note { flex-basis: 100%; margin-inline-start: 0; }
}
</style>
