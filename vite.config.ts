import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { resolve } from 'path'
import { copyFileSync } from 'fs'
import { localShowcase } from './local/showcase-plugin.ts'

export default defineConfig(({ mode }) => ({
  base: process.env.GHPAGES ? '/' : '/',
  preview: mode === 'snapshot'
    ? { headers: { 'Content-Security-Policy': "connect-src 'self'" } }
    : undefined,
  plugins: [
    mode === 'showcase-demo' && localShowcase(),
    vue(),
    tailwindcss(),
    {
      name: 'copy-404',
      closeBundle() {
        try { copyFileSync(resolve('dist/index.html'), resolve('dist/404.html')) } catch {}
      },
    },
  ],
}))
