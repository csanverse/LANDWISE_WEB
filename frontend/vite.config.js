import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  base: '/LANDWISE_WEB/',
  plugins: [react()],
})
