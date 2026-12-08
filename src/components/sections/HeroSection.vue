<script setup lang="ts">
import { registrationDeadline } from '../../composables/useGameJam'
import { ref, onMounted, onUnmounted } from 'vue'
import { useCountdown } from '../../composables/useCountdown'
import { useI18n } from '../../composables/useI18n'

const { t } = useI18n()

const eventStart = import.meta.env.VITE_EVENT_START
const eventEnd = import.meta.env.VITE_EVENT_END
const { days, hours, minutes, seconds, isLive, isOver } = useCountdown(eventStart ?? '', eventEnd)

// Typewriter cycling through lines sequentially
const typedLine = ref('')
const showCursor = ref(true)
let lineIdx = 0
let typeTimer: ReturnType<typeof setTimeout> | null = null

onMounted(() => {
  let i = 0
  let isDeleting = false

  const typeLoop = () => {
    const lines: string[] = t('hero.lines')
    const current = lines[lineIdx]
    if (!isDeleting) {
      typedLine.value = current.slice(0, ++i)
      if (i > current.length) {
        isDeleting = true
        typeTimer = setTimeout(typeLoop, 2000)
        return
      }
    } else {
      typedLine.value = current.slice(0, --i)
      if (i === 0) {
        isDeleting = false
        lineIdx = (lineIdx + 1) % lines.length
      }
    }
    typeTimer = setTimeout(typeLoop, isDeleting ? 50 : 80)
  }

  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    typedLine.value = t('hero.lines')[0]
    showCursor.value = false
  } else {
    typeLoop()
  }
})

onUnmounted(() => {
  if (typeTimer) clearTimeout(typeTimer)
})

const timeUnits = [
  { key: 'hero.days', value: days },
  { key: 'hero.hours', value: hours },
  { key: 'hero.mins', value: minutes },
  { key: 'hero.secs', value: seconds },
]


// Scroll indicator fade
const isScrolled = ref(false)
onMounted(() => {
  const onScroll = () => {
    isScrolled.value = window.scrollY > 100
    if (isScrolled.value) {
      document.body.classList.add('scrolled')
    } else {
      document.body.classList.remove('scrolled')
    }
  }
  window.addEventListener('scroll', onScroll, { passive: true })
  onUnmounted(() => window.removeEventListener('scroll', onScroll))
})
</script>

<template>
  <section class="relative min-h-screen flex items-center justify-center overflow-hidden bg-bg-primary">
    <!-- Background video -->
    <div class="absolute inset-0">
      <video
        data-ambient loop muted playsinline webkit-playsinline
        preload="none"
        poster="/photos/hero-bg-poster.jpg"
        class="w-full h-full object-cover opacity-30"
        style="will-change: transform; transform: translateZ(0);"
      ><source src="/photos/hero-bg.mp4" type="video/mp4" /></video>
    </div>

    <!-- Gradient overlay -->
    <div
      class="absolute inset-0 opacity-20 animate-gradient-shift"
      style="background: linear-gradient(-45deg, #dc2626, #991b1b, #1e3a8a, #2563eb, #dc2626); background-size: 400% 400%;"
    ></div>


    <!-- Content -->
    <div class="relative z-10 text-center px-6 max-w-6xl mx-auto pt-14">

      <!-- Eyebrow -->
      <div class="inline-flex items-center gap-3 mb-6">
        <div class="h-px w-12 bg-text-primary/30"></div>
        <span class="text-xs text-text-primary/70 font-light tracking-[0.2em] uppercase">{{ t('hero.eyebrow') }}</span>
        <div class="h-px w-12 bg-text-primary/30"></div>
      </div>

      <!-- Main title -->
      <div class="mb-4">
        <h1 class="shimmer-text text-5xl md:text-7xl lg:text-9xl pb-2" style="font-family: 'Cormorant Garamond', Georgia, serif; font-weight: 400; line-height: 1.1;">{{ t('hero.name') }}</h1>
        <div class="min-h-[1.3em] heading-serif text-2xl md:text-4xl lg:text-5xl text-text-primary mt-3">{{ typedLine }}<span v-if="showCursor" class="animate-pulse">|</span></div>

        <!-- CTA -->
        <div class="mx-auto mt-6 flex w-fit max-w-full flex-col justify-center gap-3 sm:flex-row sm:gap-5">
          <RouterLink to="/#teams"
            class="hero-cta inline-flex min-h-11 items-center justify-center px-8 py-3 text-sm font-semibold uppercase tracking-widest text-white"
          >
            {{ t('nav.applyNow') }}
          </RouterLink>
          <router-link
            to="/rules"
            class="inline-flex min-h-11 items-center justify-center border border-text-primary/70 bg-bg-card/85 px-8 py-3 text-sm font-semibold text-text-primary transition-colors hover:border-accent hover:text-accent"
          >
            {{ t('rules.view') }}
          </router-link>
        </div>
      </div>

      <!-- Divider line -->
      <div class="flex items-center justify-center gap-6 my-6">
        <div class="h-px flex-1 max-w-24 bg-text-primary/30"></div>
        <span class="text-xs text-text-primary tracking-[0.25em] uppercase">报名截止 {{ registrationDeadline }} · 北京时间</span>
        <div class="h-px flex-1 max-w-24 bg-text-primary/30"></div>
      </div>

      <!-- LIVE indicator -->
      <div v-if="eventStart && isLive" class="flex justify-center items-center gap-3 mb-12">
        <span class="relative flex h-3 w-3">
          <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
          <span class="relative inline-flex rounded-full h-3 w-3 bg-red-500"></span>
        </span>
        <span class="text-lg font-bold text-red-600 uppercase tracking-widest">{{ t('hero.live') }}</span>
      </div>

      <!-- Countdown with glass cards -->
      <div v-else-if="eventStart && !isOver" class="flex justify-center gap-2 md:gap-4 mb-6">
        <div
          v-for="unit in timeUnits"
          :key="unit.key"
          class="flex flex-col items-center min-w-[64px] md:min-w-[80px] px-3 py-4 md:px-5 md:py-5 bg-bg-card/60 backdrop-blur-md border border-bg-card/40 shadow-sm countdown-card countdown-pulse"
        >
          <div class="relative overflow-hidden">
            <span class="text-4xl md:text-6xl font-black font-mono text-text-primary tabular-nums inline-block countdown-flip" :key="unit.value.value">
              {{ String(unit.value.value).padStart(2, '0') }}
            </span>
          </div>
          <span class="text-[10px] text-text-primary/60 mt-1 uppercase tracking-[0.15em]">{{ t(unit.key) }}</span>
        </div>
      </div>

      <!-- Event ended -->
      <div v-else-if="eventStart && isOver" class="mb-6">
        <span class="text-lg text-text-primary/60 uppercase tracking-widest font-semibold">{{ t('hero.ended') }}</span>
      </div>


    </div>

    <!-- Scroll indicator -->
    <div class="absolute bottom-8 left-1/2 -translate-x-1/2 animate-bounce-slow">
      <div class="w-px h-12 bg-gradient-to-b from-text-muted to-transparent mx-auto"></div>
    </div>
  </section>
</template>

<style scoped>
.hero-cta {
  position: relative;
  overflow: hidden;
  background: linear-gradient(135deg, #2c3e6b, #16A085);
  box-shadow: 0 0 0 rgba(59, 130, 246, 0);
  transition: transform 0.2s ease-out, box-shadow 0.4s ease, filter 0.4s ease;
}

@media (prefers-reduced-motion: no-preference) {
  .hero-cta::after {
    content: '';
    position: absolute;
    inset: -30% 0;
    pointer-events: none;
    background: linear-gradient(105deg, transparent 30%, rgb(255 255 255 / 24%) 50%, transparent 70%);
    transform: translateX(-110%);
  }
  .hero-cta:is(:hover, :focus-visible)::after { animation: button-sheen 620ms ease-out; }
  @keyframes button-sheen { to { transform: translateX(110%); } }
}

.hero-cta:hover {
  transform: scale(1.06);
  box-shadow:
    0 0 20px rgba(59, 130, 246, 0.35),
    0 0 60px rgba(22, 160, 133, 0.2);
  filter: brightness(1.15);
}

.hero-cta:active {
  transform: scale(0.98);
  box-shadow: 0 0 10px rgba(59, 130, 246, 0.2);
}
</style>
