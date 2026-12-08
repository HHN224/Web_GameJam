<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { supabase } from '../../lib/supabase'

interface ArchivedWork {
  id: string
  title: string
  team_name: string
  authors: string
  published_at: string
}

const works = ref<ArchivedWork[]>([])
const loading = ref(true)
const loadFailed = ref(false)
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Shanghai',
})

async function loadWorks() {
  works.value = []
  loadFailed.value = false
  loading.value = true
  try {
    const { data, error } = await supabase.rpc('list_archived_game_jam_work_counts').select('id,title,team_name,authors,published_at')
    if (error) throw error
    works.value = data as ArchivedWork[]
  } catch {
    loadFailed.value = true
  } finally {
    loading.value = false
  }
}

onMounted(loadWorks)
</script>

<template>
  <section aria-labelledby="archived-works-heading">
    <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
      <h2 id="archived-works-heading" class="text-lg font-semibold text-white">已下架作品</h2>
      <button type="button" :disabled="loading" class="px-3 py-2 text-sm border border-gray-700 disabled:opacity-50"
        @click="loadWorks">刷新记录</button>
    </div>
    <p v-if="loading" role="status" class="text-sm text-gray-400">正在读取记录…</p>
    <p v-else-if="loadFailed" role="alert" class="text-sm text-red-300">无法读取记录，请重试。</p>
    <p v-else-if="!works.length" class="text-sm text-gray-400">暂无已下架的作品。</p>
    <div v-else class="overflow-x-auto">
      <table class="w-full text-left text-sm">
        <thead>
          <tr class="border-b border-gray-800 text-gray-400">
            <th scope="col" class="py-3 px-3">作品</th>
            <th scope="col" class="py-3 px-3">队伍</th>
            <th scope="col" class="py-3 px-3">作者</th>
            <th scope="col" class="py-3 px-3">提交时间（北京时间）</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="work in works" :key="work.id" class="border-b border-gray-800">
            <th scope="row" class="py-3 px-3 break-words">{{ work.title }}</th>
            <td class="py-3 px-3 break-words">{{ work.team_name }}</td>
            <td class="py-3 px-3 break-words">{{ work.authors }}</td>
            <td class="py-3 px-3 whitespace-nowrap">{{ dateFormat.format(new Date(work.published_at)) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>
