<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'

const layer = ref<HTMLDivElement>()
const capacity = 8
let stop: (() => void) | undefined

onMounted(() => {
  const host = layer.value!
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const particles = Array.from(host.children) as HTMLElement[]
  const animations: (Animation | undefined)[] = []
  let slot = 0
  function emit(x: number, y: number, dx: number, dy: number) {
    const index = slot++ % capacity
    const particle = particles[index]!
    animations[index]?.cancel()
    particle.style.color = index % 3 === 0 ? 'var(--trail-mint)' : 'var(--trail-gold)'
    const angle = Math.atan2(dy, dx) * 180 / Math.PI
    const pose = (offset: number, scale: number) =>
      `translate3d(${x + dx * offset}px, ${y + dy * offset}px, 0) rotate(${angle}deg) scale(${scale})`
    animations[index] = particle.animate([
      { transform: pose(0, .65), opacity: .45 },
      { transform: pose(.22, 1), opacity: .95, offset: .15 },
      { transform: pose(1, .45), opacity: 0 },
    ], { duration: 430, easing: 'ease-out' })
  }

  function pulse(event: PointerEvent) {
    if (event.button !== 0 || !event.isPrimary || motion.matches || document.hidden) return
    for (let ray = 0; ray < 8; ray++) {
      const angle = ray * Math.PI / 4
      const radius = ray % 2 ? 18 : 28
      emit(event.clientX, event.clientY, Math.cos(angle) * radius, Math.sin(angle) * radius)
    }
  }

  function clear() {
    animations.forEach(animation => animation?.cancel())
  }
  window.addEventListener('pointerdown', pulse, { passive: true })
  document.addEventListener('visibilitychange', clear)
  motion.addEventListener('change', clear)
  stop = () => {
    window.removeEventListener('pointerdown', pulse)
    document.removeEventListener('visibilitychange', clear)
    motion.removeEventListener('change', clear)
    clear()
  }
})
onUnmounted(() => stop?.())
</script>

<template>
  <div ref="layer" class="click-pulse" aria-hidden="true">
    <i class="spark" v-for="n in capacity" :key="n" />
  </div>
</template>

<style scoped>
.click-pulse {
  --trail-gold: #ffcf79;
  --trail-mint: #7af2dc;
  position: fixed;
  inset: 0;
  z-index: 150;
  overflow: hidden;
  pointer-events: none;
  contain: strict;
}
:global(html.light .click-pulse) {
  --trail-gold: #ad690d;
  --trail-mint: #087d72;
}
i { position: absolute; top: 0; left: 0; opacity: 0; }
.spark { width: 6px; height: 2px; border-radius: 100%; background: currentColor; box-shadow: 0 0 4px currentColor; }
</style>
