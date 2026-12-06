import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  // Relative asset paths, so the build works at any URL (e.g. username.github.io/repo-name/).
  base: './',
})
