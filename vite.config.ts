import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  // Without these two, Vite looks through and watches build folders and other checkouts, which can take a minute.
  optimizeDeps: { entries: ['index.html', 'smoke/index.html'] },
  server: { host: '127.0.0.1', port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**', '**/.claude/**', '**/website/**'] } },
})
