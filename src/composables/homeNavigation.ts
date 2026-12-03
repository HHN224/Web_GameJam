import { ref } from 'vue'

export const homeSections = ['teams', 'about', 'schedule', 'faq'] as const
export const activeSection = ref('')
export const sectionOffset = 84
