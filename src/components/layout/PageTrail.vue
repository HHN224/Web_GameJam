<script setup lang="ts">
import { useRoute } from 'vue-router'
import { useI18n } from '../../composables/useI18n'

const route = useRoute()
const { t, locale } = useI18n()
</script>

<template>
  <nav class="page-trail" :aria-label="locale === 'zh' ? '当前位置' : 'Breadcrumb'">
    <RouterLink to="/">{{ locale === 'zh' ? '首页' : 'Home' }}</RouterLink>
    <template v-if="route.path === '/submit'">
      <span aria-hidden="true">/</span>
      <RouterLink to="/projects">{{ t('nav.projects') }}</RouterLink>
    </template>
    <span aria-hidden="true">/</span>
    <span aria-current="page">{{ route.meta[locale] }}</span>
  </nav>
</template>

<style scoped>
.page-trail { display: flex; align-items: center; gap: .65rem; max-width: 80rem; margin: 0 auto; padding: 5.6rem 1.5rem .75rem; font-size: .82rem; color: var(--color-text-secondary); }
.page-trail a { padding-block: .35rem; text-underline-offset: .25em; }
.page-trail a:hover, .page-trail a:focus-visible { color: var(--color-accent); text-decoration: underline; }
.page-trail [aria-current] { color: var(--color-text-primary); }
</style>
