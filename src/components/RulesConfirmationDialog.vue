<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useId } from 'vue'
import GameJamRulesArticles from './GameJamRulesArticles.vue'
import { useI18n } from '../composables/useI18n'
import { rulesTitle } from '../content/gameJamRules'

defineProps<{ busy: boolean; confirmLabel?: string; blocked?: string; error?: string }>()
const emit = defineEmits<{ cancel: []; confirm: [] }>()
const { t } = useI18n()
const dialog = ref<HTMLDialogElement | null>(null)
const titleId = useId()

onMounted(() => dialog.value?.showModal())
onBeforeUnmount(() => dialog.value?.close())
</script>

<template>
  <Teleport to="body">
    <dialog
      ref="dialog"
      :aria-labelledby="titleId"
      class="m-auto w-[calc(100%-2rem)] max-w-2xl border border-border bg-bg-card p-0 text-text-primary backdrop:bg-black/70"
      @cancel.prevent="!busy && emit('cancel')"
    >
      <div class="max-h-[85dvh] overflow-y-auto overscroll-contain px-5 py-6 sm:px-8 sm:py-8">
        <header class="mb-6 border-b border-border pb-5">
          <div class="mb-4 flex justify-end">
            <button type="button" :disabled="busy" class="min-h-11 px-2 text-sm text-text-secondary underline hover:text-accent disabled:opacity-50" @click="emit('cancel')">
              {{ t('rules.back') }}
            </button>
          </div>
          <h1 :id="titleId" tabindex="-1" autofocus lang="zh-CN" class="text-balance text-xl font-bold sm:text-2xl">
            {{ rulesTitle }}
          </h1>
          <p class="mt-2 text-sm text-text-secondary">{{ t('rules.readToEnd') }}</p>
        </header>

        <GameJamRulesArticles :id-prefix="`${titleId}-article`" />

        <div class="space-y-3 pt-6">
          <p v-if="error" role="alert" class="text-sm text-accent-red">{{ error }}</p>
          <p v-if="blocked" role="status" class="text-sm text-text-secondary">{{ blocked }}</p>
          <button
            type="button"
            :disabled="busy || !!blocked"
            class="min-h-12 w-full bg-btn-bg px-4 py-3 font-semibold text-btn-text hover:bg-btn-hover disabled:opacity-50"
            @click="emit('confirm')"
          >
            {{ busy ? t('rules.submitting') : confirmLabel || t('rules.confirm') }}
          </button>
        </div>
      </div>
    </dialog>
  </Teleport>
</template>
