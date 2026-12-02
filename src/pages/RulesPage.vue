<script setup lang="ts">
import GameJamRulesArticles from '../components/GameJamRulesArticles.vue'
import { rulesSections, rulesTitle } from '../content/gameJamRules'
</script>

<template>
  <main class="min-h-screen bg-bg-primary px-5 pb-20 pt-24 sm:px-8 sm:pt-28">
    <article class="mx-auto max-w-5xl" lang="zh-CN">
      <router-link to="/" class="inline-flex pb-6 text-sm text-text-secondary transition-colors hover:text-accent">
        返回首页
      </router-link>

      <header class="border-b border-border pb-8 sm:pb-10">
        <h1 class="heading-serif max-w-4xl text-balance text-[clamp(1.9rem,5vw,3.65rem)] leading-tight text-text-primary">
          {{ rulesTitle }}
        </h1>
      </header>

      <div class="pt-8 lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-12">
        <nav aria-label="规则目录" class="mb-8 h-fit border border-border bg-bg-card p-5 lg:sticky lg:top-24 lg:mb-0">
          <h2 class="mb-3 text-sm font-semibold text-text-primary">规则目录</h2>
          <ul class="grid grid-cols-2 gap-x-3 sm:grid-cols-3 lg:grid-cols-1">
            <li v-for="(section, index) in rulesSections" :key="section.title">
              <router-link
                :to="{ path: '/rules', hash: '#article-' + (index + 1) }"
                class="block py-1.5 text-sm leading-relaxed text-text-secondary transition-colors hover:text-accent"
              >
                {{ section.title }}
              </router-link>
            </li>
          </ul>
        </nav>

        <div class="min-w-0">
          <GameJamRulesArticles />

          <div class="mt-8 flex flex-col gap-4 border border-border bg-bg-card p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
            <div>
              <h2 class="font-semibold text-text-primary">活动规则源文件</h2>
              <p class="mt-1 text-sm text-text-secondary">Word 文档（.docx）</p>
            </div>
            <a
              href="/downloads/game-jam-2026-rules.docx"
              download="暨南大学计算机极客协会2026Gamejam.docx"
              class="inline-flex min-h-11 items-center justify-center bg-btn-bg px-5 py-2.5 text-sm font-semibold text-btn-text transition-colors hover:bg-btn-hover"
            >
              下载原始 Word 文件
            </a>
          </div>
        </div>
      </div>
    </article>
  </main>
</template>
