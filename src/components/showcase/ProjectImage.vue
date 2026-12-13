<script setup lang="ts">
import { computed, ref, watch } from 'vue'

const props = defineProps<{ src?: string; fallback?: string; alt: string; lazy?: boolean }>()
const failures = ref(new Set<string>())
watch(() => [props.src, props.fallback], () => { failures.value = new Set() })
const image = computed(() => [props.src, props.fallback].find(src => src && !failures.value.has(src)))
</script>

<template>
  <img v-if="image" :src="image" :alt="alt" :loading="lazy ? 'lazy' : 'eager'" decoding="async"
    referrerpolicy="no-referrer" @error="failures.add(image)" />
  <div v-else class="project-image-placeholder" role="img" :aria-label="alt">
    <svg aria-hidden="true" viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="1.2">
      <rect x="3" y="3" width="18" height="18" rx="3" /><path d="m3 17 5-5 4 4 3-3 6 6" /><circle cx="16.5" cy="8" r="1.5" />
    </svg>
  </div>
</template>

<style scoped>
img, .project-image-placeholder { display: block; width: 100%; height: 100%; object-fit: cover; }
.project-image-placeholder { display: grid; place-items: center; background: var(--color-bg-primary); color: var(--color-text-tertiary); }
</style>
