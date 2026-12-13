import { createRouter, createWebHistory } from 'vue-router'
import { sectionOffset } from './composables/homeNavigation'
import HomePage from './pages/HomePage.vue'

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    { path: '/', component: HomePage },
    { path: '/vote/:code', component: () => import('./pages/VotePage.vue'), meta: { zh: '选手票投票', en: 'Vote' } },
    { path: '/:pathMatch(.*)*', component: () => import('./pages/NotFound.vue'), meta: { zh: '页面不存在', en: 'Page not found' } },
    { path: '/vision', component: () => import('./pages/VisionPage.vue'), meta: { zh: '活动介绍', en: 'Vision' } },
    { path: '/rules', component: () => import('./pages/RulesPage.vue'), meta: { zh: '活动规则', en: 'Rules' } },
    { path: '/profile/:id', component: () => import('./pages/ProfilePage.vue'), meta: { zh: '个人资料', en: 'Profile' } },
    { path: '/admin', component: () => import('./pages/AdminPage.vue'), meta: { zh: '活动管理', en: 'Administration' } },
    { path: '/projects', component: () => import('./pages/ProjectsPage.vue'), meta: { zh: '作品展区', en: 'Showcase' } },
    { path: '/submit', component: () => import('./pages/SubmitPage.vue'), meta: { zh: '提交作品', en: 'Submit a game' } },
  ],
  scrollBehavior(to, from, savedPosition) {
    if (savedPosition) return savedPosition
    if (to.hash && document.getElementById(to.hash.slice(1))) {
      const smooth = to.path === from.path && !matchMedia('(prefers-reduced-motion: reduce)').matches
      return { el: to.hash, top: sectionOffset, behavior: smooth ? 'smooth' : 'instant' }
    }
    if (to.path === from.path && to.fullPath !== from.fullPath && !from.hash) return false
    return { top: 0 }
  },
})

export default router
