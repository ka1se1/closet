import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  // GitHub Pages のプロジェクトサイト（https://<owner>.github.io/closet/）で配信する
  base: '/closet/',
  plugins: [react()],
})
