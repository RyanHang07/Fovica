import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  build: {
    target: 'es2022',
    cssCodeSplit: true,
    chunkSizeWarningLimit: 500,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('react') || id.includes('react-dom')) return 'vendor-react'
            if (id.includes('pixi.js')) return 'vendor-pixi'
            if (id.includes('@phosphor-icons')) return 'vendor-icons'
            if (id.includes('@tanstack')) return 'vendor-query'
          }
        },
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
})