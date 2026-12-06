<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue'
import { useRoute } from 'vue-router'
import { provideI18n } from './composables/useI18n'
import { provideAuth } from './composables/useAuth'
import { provideTheme } from './composables/useTheme'
import AppHeader from './components/layout/AppHeader.vue'
import PageTrail from './components/layout/PageTrail.vue'
import AppFooter from './components/layout/AppFooter.vue'
import InteractiveEffects from './components/effects/InteractiveEffects.vue'
import AnnouncementBanner from './components/effects/AnnouncementBanner.vue'
import PendingRequestsFab from './components/effects/PendingRequestsFab.vue'
import JoinDecisionModal from './components/effects/JoinDecisionModal.vue'
import { refreshGameJamWindow } from './composables/useGameJam'

provideI18n()
provideAuth()
provideTheme()

const route = useRoute()

// These three pages are entered from the header tabs. Their exit lives in the
// header itself, so the top-left breadcrumb is not shown for them.
const headerTabPages = ['/vision', '/rules', '/projects']
const isHeaderTabPage = computed(() => headerTabPages.includes(route.path))
const showPageTrail = computed(() => route.path !== '/' && !isHeaderTabPage.value)

let scheduleTimer: number
onMounted(() => {
  refreshGameJamWindow()
  scheduleTimer = window.setInterval(refreshGameJamWindow, 15000)
})
onUnmounted(() => window.clearInterval(scheduleTimer))
</script>

<template>
  <AppHeader />
  <AnnouncementBanner />
  <PendingRequestsFab />
  <JoinDecisionModal />
  <PageTrail v-if="showPageTrail" />
  <div v-else-if="isHeaderTabPage" class="header-offset" aria-hidden="true"></div>
  <router-view v-slot="{ Component }">
    <component :is="Component" :key="route.path" class="route-page" />
  </router-view>
  <AppFooter />
  <InteractiveEffects />
</template>

<style>
/* Keeps content clear of the fixed header on pages without a breadcrumb. */
.header-offset {
  height: 5rem;
}
</style>
