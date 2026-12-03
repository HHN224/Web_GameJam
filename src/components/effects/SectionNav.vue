<script setup lang="ts">
import { ref, onMounted, onUnmounted, computed } from 'vue'
import { useI18n } from '../../composables/useI18n'

import { activeSection as activeId, homeSections, sectionOffset } from '../../composables/homeNavigation'

const { t } = useI18n()
const sections = computed(() => homeSections.map(id => ({ id, label: t('nav.' + id) })))
const nav = ref<HTMLElement>()
let targets: HTMLElement[] = []
let observer: ResizeObserver | undefined
let frame: number | undefined

function updateActiveSection() {
  if (frame !== undefined) return
  frame = requestAnimationFrame(() => {
    frame = undefined
    // Read all sections against the same line below the fixed header.
    const readingLine = sectionOffset + 1
    activeId.value = targets.find(target => {
      const { top, bottom } = target.getBoundingClientRect()
      return top <= readingLine && readingLine < bottom
    })?.id ?? ''
  })
}


onMounted(() => {
  const main = nav.value?.closest('main')
  if (!main) return
  targets = Array.from(main.querySelectorAll<HTMLElement>('section[id]'))
    .filter(target => sections.value.some(section => section.id === target.id))
  observer = new ResizeObserver(updateActiveSection)
  observer.observe(main)
  for (const target of targets) observer.observe(target)
  window.addEventListener('scroll', updateActiveSection, { passive: true })
  window.addEventListener('resize', updateActiveSection)
  updateActiveSection()
})
onUnmounted(() => {
  activeId.value = ''
  observer?.disconnect()
  window.removeEventListener('scroll', updateActiveSection)
  window.removeEventListener('resize', updateActiveSection)
  if (frame !== undefined) cancelAnimationFrame(frame)
})
</script>

<template>
  <nav ref="nav" class="section-nav" aria-label="Section navigation">
    <RouterLink
      v-for="s in sections"
      :key="s.id"
      :to="{ path: '/', hash: '#' + s.id }"
      class="section-nav__item"
      :class="{ 'section-nav__item--active': activeId === s.id }"
      :aria-label="s.label"
      :aria-current="activeId === s.id ? 'location' : undefined"
    >
      <span class="section-nav__dot"></span>
      <span class="section-nav__tooltip">{{ s.label }}</span>
    </RouterLink>
  </nav>
</template>

<style scoped>
.section-nav {
  position: fixed;
  top: 50%;
  right: 1.25rem;
  transform: translateY(-50%);
  z-index: 45;
  display: flex;
  flex-direction: column;
  gap: 0.875rem;
  padding: 0.75rem 0.4rem;
  pointer-events: auto;
}

.section-nav__item {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.5rem;
  height: 1.5rem;
  cursor: pointer;
  text-decoration: none;
}

.section-nav__dot {
  display: block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--color-border);
  border: 1.5px solid var(--color-text-muted);
  transition: all 0.3s ease;
}

.section-nav__item:hover .section-nav__dot {
  background: rgba(212, 160, 23, 0.6);
  border-color: rgba(212, 160, 23, 0.9);
  transform: scale(1.3);
}

.section-nav__item--active .section-nav__dot {
  background: var(--color-accent);
  border-color: var(--color-accent);
  transform: scale(1.25);
}

.section-nav__tooltip {
  position: absolute;
  right: calc(100% + 12px);
  top: 50%;
  transform: translateY(-50%) translateX(8px);
  padding: 0.3rem 0.7rem;
  background: rgba(0, 0, 0, 0.8);
  backdrop-filter: blur(8px);
  border: 1px solid rgba(212, 160, 23, 0.3);
  color: white;
  font-size: 0.7rem;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  white-space: nowrap;
  border-radius: 4px;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.section-nav__item:hover .section-nav__tooltip {
  opacity: 1;
  transform: translateY(-50%) translateX(0);
}

@media (max-width: 768px) {
  .section-nav { display: none; }
}
</style>
