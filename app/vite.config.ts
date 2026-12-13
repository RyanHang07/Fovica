import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  build: {
    target: 'es2022',
    cssCodeSplit: true,
    // Pixi v8 is one module graph: the renderer, scene and app packages import
    // each other in a strong cycle, so a manual split is merged back into one
    // chunk. 650 kB keeps the warning meaningful without flagging the one
    // vendor chunk we knowingly ship.
    chunkSizeWarningLimit: 650,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return
          const path = id.replace(/\\/g, '/')
          if (path.includes('react') || path.includes('react-dom')) return 'vendor-react'
          if (path.includes('/pixi.js/')) return 'vendor-pixi'
          if (path.includes('@phosphor-icons')) return 'vendor-icons'
          if (path.includes('@tanstack')) return 'vendor-query'
        },
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
})
