<script setup lang="ts">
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
import { onMounted, onUnmounted } from 'vue'
import { refreshGameJamWindow } from './composables/useGameJam'

provideI18n()
provideAuth()
provideTheme()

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
  <PageTrail v-if="$route.path !== '/'" />
  <router-view v-slot="{ Component }">
    <component :is="Component" :key="$route.path" class="route-page" />
  </router-view>
  <AppFooter />
  <InteractiveEffects />
</template>
