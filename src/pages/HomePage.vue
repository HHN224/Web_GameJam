<script setup lang="ts">
import { useScrollReveal } from '../composables/useScrollReveal'
import { useCardGlow } from '../composables/useCardGlow'
import { useVideoAutoplay } from '../composables/useVideoAutoplay'
import HeroSection from '../components/sections/HeroSection.vue'
import ThemeSection from '../components/sections/ThemeSection.vue'
import AboutSection from '../components/sections/AboutSection.vue'
import TeamsSection from '../components/sections/TeamsSection.vue'
import FaqSection from '../components/sections/FaqSection.vue'
import CtaSection from '../components/sections/CtaSection.vue'
import SectionNav from '../components/effects/SectionNav.vue'

useScrollReveal()
useCardGlow()
useVideoAutoplay()

const schedule = [
  { time: '12 月 2 日至 5 日', activity: '活动宣传' },
  { time: '12 月 1 日至 13 日 20:00', activity: '报名与自由组队' },
  { time: '12 月 6 日早上', activity: '公布游戏主题' },
  { time: '12 月 6 日开发夜结束后', activity: '正式开始开发' },
  { time: '12 月 13 日开发夜开始时', activity: '作品提交截止' },
  { time: '12 月 13 日 20:00', activity: '作品展示，开发结束' },
  { time: '作品展示结束后', activity: '开放作品画廊。投票为期三天，起止时间由管理员公布。' },
]
</script>

<template>
  <main>
    <HeroSection />
    <ThemeSection />
    <TeamsSection />
    <AboutSection />
    <section id="schedule" class="py-20 md:py-28 bg-bg-secondary">
      <div class="max-w-3xl mx-auto px-6">
        <h2 class="heading-serif text-4xl md:text-5xl text-center mb-3">活动日程</h2>
        <p class="text-center text-text-secondary text-sm mb-8">2026 年 · 北京时间（UTC+8）</p>
        <dl class="border-t border-border">
          <div v-for="item in schedule" :key="item.time" class="grid sm:grid-cols-[14rem_1fr] gap-1 sm:gap-6 py-4 border-b border-border">
            <dt class="text-text-secondary text-sm">{{ item.time }}</dt>
            <dd class="text-text-primary">{{ item.activity }}</dd>
          </div>
        </dl>
      </div>
    </section>
    <FaqSection />
    <CtaSection />
    <SectionNav />
  </main>
</template>
