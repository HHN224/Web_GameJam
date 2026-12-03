<script setup lang="ts">
import { useI18n } from '../composables/useI18n'
import { computed } from 'vue'

const { locale } = useI18n()

const isEn = computed(() => locale.value === 'en')
</script>

<template>
  <article class="pt-8 pb-24 bg-bg-primary min-h-screen">
    <div class="max-w-3xl mx-auto px-6 vision-content">

      <template v-if="isEn">
        <h1 class="heading-serif text-4xl md:text-5xl text-text-primary mb-4">About 2026 Game Jam</h1>
        <p class="text-text-tertiary mb-12">{{ isEn ? 'Date and venue to be announced' : '面向暨南大学计算机极客协会 QQ 群成员' }}</p>

        <hr class="border-border mb-12" />

        <h2 class="heading-serif text-2xl text-text-primary mb-6">About This Event</h2>
        <p>2026 Game Jam brings students together to make playable games in a limited time.</p>

        <hr class="border-border my-12" />

        <h2 class="heading-serif text-2xl text-text-primary mb-6">Why a Game Jam?</h2>
        <p>A small project is a chance to try a new role, learn from teammates and get feedback on your work.</p>

        <hr class="border-border my-12" />

        <h2 class="heading-serif text-2xl text-text-primary mb-6">What We Explore</h2>
        <p>Try a new mechanic, an unusual visual style or a different way to tell a story.</p>

        <hr class="border-border my-12" />
        <p class="text-center italic text-text-tertiary heading-serif text-lg">Bring an idea and find people to build it with.</p>
      </template>

      <template v-else>
        <h1 class="heading-serif text-4xl md:text-5xl text-text-primary mb-4">关于2026 Game Jam</h1>
        <p class="text-text-tertiary mb-12">{{ isEn ? 'Date and venue to be announced' : '面向暨南大学计算机极客协会 QQ 群成员' }}</p>

        <hr class="border-border mb-12" />

        <h2 class="heading-serif text-2xl text-text-primary mb-6">关于此活动</h2>
        <p>我们希望让对游戏感兴趣的同学有机会一起动手，从一个小点子开始，做出可以试玩的作品。你可以尝试新的分工，在合作和试玩中获得反馈。</p>

        <hr class="border-border my-12" />
        <p class="text-center italic text-text-tertiary heading-serif text-lg">带上你的点子，来认识一起做游戏的同学。</p>
      </template>

    </div>
  </article>
</template>

<style scoped>
.vision-content p {
  color: var(--color-text-secondary);
  line-height: 1.8;
  margin-bottom: 1rem;
}

.vision-content ul {
  list-style: disc;
  padding-left: 1.5rem;
  margin-bottom: 1rem;
}

.vision-content li {
  color: var(--color-text-secondary);
  line-height: 1.8;
  margin-bottom: 0.5rem;
}

.vision-content a {
  color: var(--color-accent-blue, #3BA7D0);
}
</style>
