<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { supabase } from '../../lib/supabase'
import {
  issueVoteCodes, loadAdminVoteCodes, loadAdminVoteResults, loadAdminVoteSummary,
  type AdminVoteCode, type AdminVoteResult, type AdminVoteSummary,
} from '../../lib/voteCodes'

const codes = ref<AdminVoteCode[]>([])
const results = ref<AdminVoteResult[]>([])
const summary = ref<AdminVoteSummary>()
const loading = ref(true)
const busy = ref(false)
const message = ref('')

const siteUrl = (import.meta.env.VITE_SITE_URL || window.location.origin).replace(/\/+$/, '')
const link = (code: string) => `${siteUrl}/vote/${code}`

const votedRate = computed(() => {
  const total = summary.value?.codes ?? 0
  return total ? Math.round((summary.value?.used_codes ?? 0) / total * 100) : 0
})

function formatTime(value?: string | null) {
  if (!value) return '—'
  return new Intl.DateTimeFormat('zh-CN', {
    dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Shanghai',
  }).format(new Date(value))
}

function statusOf(row: AdminVoteCode) {
  if (row.votes >= 3) return '已投满'
  if (row.votes > 0) return `已投 ${row.votes}`
  return '未投'
}

function downloadCsv(rows: string[][], filename: string) {
  const csv = rows.map(row => row.map(value => {
    const text = String(value ?? '')
    const safe = /^[\s]*[=+@-]/.test(text) ? "'" + text : text
    return '"' + safe.replaceAll('"', '""') + '"'
  }).join(',')).join('\r\n')
  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

async function load() {
  loading.value = true
  try {
    const [codeRows, resultRows, summaryRow] = await Promise.all([
      loadAdminVoteCodes(), loadAdminVoteResults(), loadAdminVoteSummary(),
    ])
    codes.value = codeRows
    results.value = resultRows
    summary.value = summaryRow
  } catch (error) {
    message.value = `读取失败：${(error as Error).message}。请确认已应用 20261214_01_vote_codes.sql。`
  } finally {
    loading.value = false
  }
}

async function generate() {
  if (busy.value) return
  busy.value = true
  try {
    const rows = await issueVoteCodes()
    await load()
    message.value = `已生成/确认 ${rows.length} 枚邀请码（已有码的成员不会重发、不会重绑）。`
  } catch (error) {
    message.value = `生成失败：${(error as Error).message}`
  } finally {
    busy.value = false
  }
}

async function sendEmails() {
  if (busy.value || !codes.value.length) return
  if (!window.confirm(`确认给 ${codes.value.length} 名已生成邀请码的成员发送邮件？已发送过的会自动跳过。`)) return
  busy.value = true
  message.value = '正在发送，请稍候…'
  try {
    const { data, error } = await supabase.functions.invoke('send_vote_codes', { body: { dry_run: false } })
    if (error) {
      message.value = `发送失败：${error.message}。可以直接导出邀请码 CSV 手动发送。`
      return
    }
    const result = data as {
      error?: string
      total?: number; sent?: number; skipped?: number
      failed?: Array<{ code: string; error: string }>
    }
    if (result?.error) {
      message.value = `发送失败：${result.error}。可以直接导出邀请码 CSV 手动发送。`
      return
    }
    const failed = result?.failed ?? []
    message.value = `共 ${result?.total ?? 0} 人：成功 ${result?.sent ?? 0}，跳过 ${result?.skipped ?? 0}，失败 ${failed.length}。`
      + (failed.length ? ` 失败示例：${failed[0].error}` : '')
  } catch (error) {
    message.value = `发送失败：${(error as Error).message}。可以直接导出邀请码 CSV 手动发送。`
  } finally {
    busy.value = false
  }
}

function exportCodes() {
  if (!codes.value.length) return
  const date = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })
  downloadCsv([
    ['姓名', '邮箱', '队伍', '邀请码', '投票链接', '已投票数', '状态', '最后投票时间'],
    ...codes.value.map(row => [
      row.name ?? '', row.email ?? '', row.team_name ?? '', row.code, link(row.code),
      String(row.votes), statusOf(row), formatTime(row.last_vote_at),
    ]),
  ], `game-jam-2026-选手票邀请码-${date}.csv`)
}

function exportResults() {
  if (!results.value.length) return
  const date = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })
  downloadCsv([
    ['作品', '队伍', '选手票'],
    ...results.value.map(row => [row.title, row.team_name, String(row.developer_votes)]),
  ], `game-jam-2026-选手票统计-${date}.csv`)
}

async function copyLinks() {
  if (!codes.value.length) return
  const text = codes.value
    .map(row => `${row.name ?? ''}\t${row.email ?? ''}\t${link(row.code)}`)
    .join('\n')
  try {
    await navigator.clipboard.writeText(text)
    message.value = '已复制全部投票链接（姓名、邮箱、链接，制表符分隔）。'
  } catch {
    message.value = '复制失败，请用“导出邀请码 CSV”。'
  }
}

onMounted(load)
</script>

<template>
  <section class="space-y-6">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 class="text-lg font-bold text-white">选手票邀请码</h2>
        <p class="mt-1 max-w-3xl text-xs leading-5 text-gray-500">
          一人一码，码绑定发码时的队伍；只统计通过邀请码投出的选手票。玩家票在第三方问卷，不在此表。
        </p>
      </div>
      <div class="flex flex-wrap gap-2">
        <button @click="load" :disabled="loading" class="px-4 py-2 text-sm bg-gray-800 border border-gray-700 hover:bg-gray-700 disabled:opacity-50">刷新</button>
        <button @click="generate" :disabled="busy || loading" class="px-4 py-2 text-sm bg-amber-600 text-black font-semibold hover:bg-amber-500 disabled:opacity-50">生成/补发邀请码</button>
        <button @click="sendEmails" :disabled="busy || loading || !codes.length" class="px-4 py-2 text-sm bg-gray-800 border border-gray-700 hover:bg-gray-700 disabled:opacity-50">发送邮件</button>
        <button @click="exportCodes" :disabled="!codes.length" class="px-4 py-2 text-sm bg-gray-800 border border-gray-700 hover:bg-gray-700 disabled:opacity-50">导出邀请码 CSV</button>
        <button @click="copyLinks" :disabled="!codes.length" class="px-4 py-2 text-sm bg-gray-800 border border-gray-700 hover:bg-gray-700 disabled:opacity-50">复制全部链接</button>
      </div>
    </div>

    <p v-if="message" class="border border-gray-800 bg-gray-900 px-4 py-3 text-sm text-gray-300" role="status">{{ message }}</p>

    <div class="grid grid-cols-2 gap-3 md:grid-cols-4">
      <div class="border border-gray-800 bg-gray-900 p-4">
        <p class="text-3xl font-bold text-white">{{ summary?.codes ?? '—' }}</p>
        <p class="text-xs uppercase text-gray-500">邀请码</p>
      </div>
      <div class="border border-gray-800 bg-gray-900 p-4">
        <p class="text-3xl font-bold text-emerald-400">{{ summary?.used_codes ?? '—' }}</p>
        <p class="text-xs uppercase text-gray-500">已投票码</p>
        <p class="mt-1 text-[10px] text-gray-600">{{ votedRate }}% 参与</p>
      </div>
      <div class="border border-gray-800 bg-gray-900 p-4">
        <p class="text-3xl font-bold text-blue-400">{{ summary?.votes ?? '—' }}</p>
        <p class="text-xs uppercase text-gray-500">选手票总数</p>
      </div>
      <div class="border border-gray-800 bg-gray-900 p-4">
        <p class="text-3xl font-bold text-amber-400">{{ summary?.voters ?? '—' }}</p>
        <p class="text-xs uppercase text-gray-500">已投票人数</p>
      </div>
    </div>

    <p v-if="summary" class="text-xs text-gray-500">
      投票窗口：{{ formatTime(summary.opens_at) }} → {{ formatTime(summary.closes_at) }}（北京时间）
    </p>

    <p v-if="loading" class="text-sm text-gray-500">加载中…</p>
    <template v-else>
      <div class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead>
            <tr class="border-b border-gray-800 text-left text-xs uppercase text-gray-500">
              <th class="px-3 py-3">姓名</th>
              <th class="px-3 py-3">邮箱</th>
              <th class="px-3 py-3">队伍</th>
              <th class="px-3 py-3">邀请码</th>
              <th class="px-3 py-3">状态</th>
              <th class="px-3 py-3">最后投票</th>
              <th class="px-3 py-3">链接</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in codes" :key="row.code" class="border-b border-gray-800/70">
              <td class="px-3 py-3 text-gray-200">{{ row.name || '—' }}</td>
              <td class="px-3 py-3 break-all text-gray-400">{{ row.email || '—' }}</td>
              <td class="px-3 py-3 text-gray-300">{{ row.team_name || '—' }}</td>
              <td class="px-3 py-3 font-mono text-gray-300">{{ row.code }}</td>
              <td class="px-3 py-3" :class="row.votes >= 3 ? 'text-emerald-400' : row.votes > 0 ? 'text-amber-400' : 'text-gray-500'">{{ statusOf(row) }}</td>
              <td class="px-3 py-3 text-gray-500">{{ formatTime(row.last_vote_at) }}</td>
              <td class="px-3 py-3"><a :href="link(row.code)" target="_blank" rel="noopener noreferrer" class="text-amber-400 underline">打开</a></td>
            </tr>
          </tbody>
        </table>
        <p v-if="!codes.length" class="py-4 text-sm text-gray-500">还没有邀请码。点“生成/补发邀请码”按当前在队成员生成。</p>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="font-semibold text-white">选手票统计</h3>
        <button @click="exportResults" :disabled="!results.length" class="px-4 py-2 text-sm bg-gray-800 border border-gray-700 hover:bg-gray-700 disabled:opacity-50">导出结果 CSV</button>
      </div>
      <div class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead>
            <tr class="border-b border-gray-800 text-left text-xs uppercase text-gray-500">
              <th class="px-3 py-3">作品</th>
              <th class="px-3 py-3">队伍</th>
              <th class="px-3 py-3">选手票</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in results" :key="row.project_id" class="border-b border-gray-800/70">
              <td class="px-3 py-3 text-gray-200">{{ row.title }}</td>
              <td class="px-3 py-3 text-gray-300">{{ row.team_name }}</td>
              <td class="px-3 py-3 font-semibold text-amber-400">{{ row.developer_votes }}</td>
            </tr>
          </tbody>
        </table>
        <p v-if="!results.length" class="py-4 text-sm text-gray-500">还没有可统计的作品。</p>
      </div>
    </template>
  </section>
</template>
