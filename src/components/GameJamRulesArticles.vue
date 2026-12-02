<script setup lang="ts">
import { rulesSections } from '../content/gameJamRules'

withDefaults(defineProps<{ idPrefix?: string }>(), { idPrefix: 'article' })
</script>

<template>
  <section
    v-for="(section, index) in rulesSections"
    :id="`${idPrefix}-${index + 1}`"
    :key="section.title"
    :aria-labelledby="`${idPrefix}-heading-${index + 1}`"
    class="border-b border-border-subtle py-7 first:pt-0 sm:py-8"
    lang="zh-CN"
  >
    <h2 :id="`${idPrefix}-heading-${index + 1}`" class="mb-3 text-xl font-semibold text-accent sm:text-2xl">
      {{ section.title }}
    </h2>
    <p
      v-for="paragraph in section.paragraphs"
      :key="paragraph"
      class="mb-3 whitespace-pre-wrap break-words text-base leading-[1.9] text-text-primary last:mb-0"
    >
      {{ paragraph }}
    </p>
  </section>
</template>
