import { onMounted, onUnmounted } from 'vue'

export function useVideoAutoplay() {
  let cleanup: (() => void) | undefined
  onMounted(() => {
    const video = document.querySelector<HTMLVideoElement>('video[data-ambient]')
    if (!video) return
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    let visible = false
    function sync() {
      if (visible && !document.hidden && !reduced.matches) {
        void video!.play().catch(() => { /* The poster remains visible if autoplay is blocked. */ })
      } else {
        video!.pause()
      }
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      sync()
    })
    observer.observe(video)
    reduced.addEventListener('change', sync)
    document.addEventListener('visibilitychange', sync)
    cleanup = () => {
      observer.disconnect()
      reduced.removeEventListener('change', sync)
      document.removeEventListener('visibilitychange', sync)
      video.pause()
    }
  })
  onUnmounted(() => cleanup?.())
}
