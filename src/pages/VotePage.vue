<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import ProjectImage from '../components/showcase/ProjectImage.vue'
import { httpUrl } from '../lib/showcase'
import { castVoteWithCode, loadVoteCode, type VoteCodeProject, type VoteCodeView } from '../lib/voteCodes'

const route = useRoute()
const code = computed(() => String(route.params.code ?? ''))
const state = ref<VoteCodeView>()
const loading = ref(true)
const error = ref('')
const pending = ref('')
const notice = ref('')

function formatTime(value?: string | null) {
  if (!value) return ''
  return new Intl.DateTimeFormat('zh-CN', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Shanghai',
  }).format(new Date(value))
}

function download(project: VoteCodeProject) {
  return httpUrl(project.download_url)
}

function isOwn(project: VoteCodeProject) {
  return state.value?.own_project_id === project.id
}

function isVoted(project: VoteCodeProject) {
  return state.value?.voted_project_ids?.includes(project.id) ?? false
}

function ballotFor(projectId: string) {
  const key = `gamejam-vote-code:${code.value}:${projectId}`
  try {
    const existing = sessionStorage.getItem(key)
    if (existing) return existing
    const id = crypto.randomUUID()
    sessionStorage.setItem(key, id)
    return id
  } catch {
    return crypto.randomUUID()
  }
}

async function load() {
  loading.value = true
  error.value = ''
  notice.value = ''
  try {
    state.value = await loadVoteCode(code.value)
    document.title = '选手票｜2026 Game Jam'
  } catch {
    error.value = '投票页暂时无法加载，请稍后重试。'
  } finally {
    loading.value = false
  }
}

async function vote(project: VoteCodeProject) {
  if (pending.value || !state.value || state.value.status !== 'open') return
  pending.value = project.id
  try {
    const receipt = await castVoteWithCode(code.value, project.id, ballotFor(project.id))
    if (receipt.remaining != null) state.value.remaining = receipt.remaining

    if (receipt.status === 'recorded') {
      state.value.voted_project_ids = [...(state.value.voted_project_ids ?? []), project.id]
      notice.value = receipt.remaining === 0
        ? `已记录：${project.title}。3 票已经投完，感谢参与。`
        : `已记录：${project.title}。还可投 ${receipt.remaining} 票。`
    } else if (receipt.status === 'already_recorded') {
      if (!state.value.voted_project_ids.includes(project.id)) {
        state.value.voted_project_ids = [...state.value.voted_project_ids, project.id]
      }
      notice.value = '这张票已经记录过了。'
    } else if (receipt.status === 'own_work') {
      notice.value = '不能投本队作品。'
    } else if (receipt.status === 'quota_used') {
      notice.value = '3 票已经投完。'
    } else if (receipt.status === 'closed') {
      notice.value = '投票已结束。'
    } else if (receipt.status === 'scheduled') {
      notice.value = '投票尚未开始。'
    } else if (receipt.status === 'invalid') {
      notice.value = '邀请码无效或已失效。'
    } else {
      notice.value = '这件作品暂时无法投票。'
    }
  } catch {
    notice.value = '提交失败，请检查网络后重试。'
  } finally {
    pending.value = ''
  }
}

onMounted(load)
watch(code, load)
</script>

<template>
  <main class="vote-page">
    <div class="vote-wrap">
      <header class="vote-head">
        <p class="eyebrow">2026 Game Jam · 选手票</p>
        <h1>为喜欢的作品投一票</h1>
      </header>

      <div v-if="state && state.status !== 'invalid'" class="identity-banner">
        <span class="identity-label">当前投票身份</span>
        <strong v-if="state.team_name">你正在以「{{ state.team_name }}」选手的身份投票</strong>
        <strong v-else>你正在以选手身份投票</strong>
        <span class="muted">本队作品不可投</span>
      </div>

      <p v-if="loading" class="feedback">正在加载…</p>
      <p v-else-if="error" class="feedback error" role="alert">{{ error }}</p>
      <p v-else-if="state?.status === 'invalid'" class="feedback error" role="alert">
        邀请码无效或已失效。请确认链接完整；如仍有问题，请在活动群内联系组织者。
      </p>
      <p v-else-if="state?.status === 'scheduled'" class="feedback">
        投票尚未开始。开放时间：{{ formatTime(state.opens_at) }}。
      </p>
      <p v-else-if="state?.status === 'closed'" class="feedback">投票已结束。</p>
      <p v-else-if="state?.status === 'used'" class="feedback">
        这枚邀请码的 3 票已经投完，感谢参与。
      </p>

      <template v-else-if="state">
        <div class="status-bar">
          <span>还可投 <strong>{{ state.remaining }}</strong> 票</span>
          <span class="muted">每件作品最多 1 票 · 不能投本队作品</span>
        </div>

        <section class="grid" aria-label="参赛作品">
          <article v-for="project in state.projects" :key="project.id" class="card">
            <div class="cover">
              <ProjectImage :src="project.cover_url ?? undefined" :fallback="project.screenshots[0]"
                :alt="project.title" lazy />
            </div>
            <div class="body">
              <p class="team-name">{{ project.team_name }}</p>
              <h2>{{ project.title }}</h2>
              <p class="authors">作者 · {{ project.authors }}</p>
              <p class="desc">{{ project.description }}</p>
              <a v-if="download(project)" class="download" :href="download(project)" target="_blank"
                rel="noopener noreferrer" referrerpolicy="no-referrer">下载试玩 ↗</a>
              <button type="button" class="vote-btn"
                :disabled="!!pending || isOwn(project) || isVoted(project) || state.remaining === 0"
                @click="vote(project)">
                {{ pending === project.id ? '提交中…'
                  : isOwn(project) ? '本队作品'
                  : isVoted(project) ? '已投'
                  : state.remaining === 0 ? '已投满'
                  : '投一票' }}
              </button>
            </div>
          </article>
        </section>

        <p v-if="notice" class="notice" role="status">{{ notice }}</p>
      </template>

      <footer class="foot">
        <p>选手票通过专属邀请码发放；选手票与玩家票分别统计。投票期间不公布票数。</p>
        <p>截止：{{ state ? formatTime(state.closes_at) : '12 月 16 日（周三）24:00' }}（北京时间）</p>
      </footer>
    </div>
  </main>
</template>

<style scoped>
.vote-page {
  min-height: 100vh;
  background: var(--color-bg-primary);
  color: var(--color-text-primary);
  padding: 3rem 1.25rem 5rem;
}
.vote-wrap { max-width: 72rem; margin: 0 auto; }
.vote-head { border-bottom: 1px solid var(--color-border); padding-bottom: 1.5rem; margin-bottom: 1rem; }
.eyebrow {
  font-size: .78rem; letter-spacing: .18em; text-transform: uppercase;
  color: var(--color-text-tertiary); margin: 0;
}
.vote-head h1 { font-size: clamp(2rem, 5vw, 3.2rem); line-height: 1.1; margin: .6rem 0 .5rem; }
.identity-banner {
  display: flex; flex-wrap: wrap; align-items: baseline; gap: .35rem 1rem;
  padding: .85rem 1.1rem; margin: 0 0 1.5rem;
  border: 1px solid var(--color-border);
  border-left: 3px solid var(--color-accent-yellow);
  background: var(--color-bg-card);
}
.identity-label {
  font-size: .72rem; letter-spacing: .14em; text-transform: uppercase;
  color: var(--color-text-tertiary);
}
.identity-banner strong { font-size: 1.12rem; color: var(--color-text-primary); }
.feedback {
  padding: 1rem 1.2rem; border: 1px solid var(--color-border);
  background: var(--color-bg-card); color: var(--color-text-secondary);
}
.feedback.error { border-color: var(--color-accent-red); color: var(--color-accent-red); }
.status-bar {
  display: flex; flex-wrap: wrap; gap: .75rem 1.5rem; align-items: baseline;
  padding: 1rem 1.2rem; border: 1px solid var(--color-border);
  background: var(--color-bg-card); margin-bottom: 1.5rem;
}
.status-bar strong { font-size: 1.7rem; color: var(--color-accent-yellow); margin: 0 .2rem; }
.muted { color: var(--color-text-tertiary); font-size: .88rem; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(17rem, 1fr)); gap: 1rem; }
.card {
  border: 1px solid var(--color-border); background: var(--color-bg-card);
  display: flex; flex-direction: column;
}
.cover { aspect-ratio: 16 / 9; overflow: hidden; background: var(--color-bg-secondary); }
.body { padding: 1rem; display: flex; flex-direction: column; gap: .45rem; flex: 1; }
.team-name { font-size: .76rem; color: var(--color-text-tertiary); letter-spacing: .08em; margin: 0; }
.card h2 { font-size: 1.2rem; margin: 0; line-height: 1.3; }
.authors { font-size: .84rem; color: var(--color-text-secondary); margin: 0; }
.desc {
  font-size: .9rem; color: var(--color-text-secondary); line-height: 1.65; margin: 0;
  display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden;
}
.download { font-size: .85rem; color: var(--color-accent-yellow); margin-top: auto; }
.vote-btn {
  margin-top: .5rem; min-height: 2.6rem; padding: .45rem .8rem;
  border: 1px solid var(--color-border-strong); background: var(--color-btn-bg);
  color: var(--color-btn-text); font-weight: 700; font-size: .9rem; cursor: pointer;
}
.vote-btn:hover:enabled { filter: brightness(1.13); }
.vote-btn:disabled { opacity: .55; cursor: default; }
.notice {
  margin-top: 1.2rem; padding: .8rem 1rem; border-left: 3px solid var(--color-accent-yellow);
  background: var(--color-bg-card); font-size: .92rem;
}
.foot {
  margin-top: 3rem; border-top: 1px solid var(--color-border); padding-top: 1.2rem;
  color: var(--color-text-tertiary); font-size: .82rem; line-height: 1.8;
}
.foot p { margin: 0 0 .3rem; }
</style>
