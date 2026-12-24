import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const { TUNNEL_HOST } = loadEnv(mode, import.meta.dirname, 'TUNNEL_')
  return {
    plugins: [react()],
    server: {
      port: 5173,
      strictPort: true,
      // The dev server answers 403 to hosts it does not know, and the tunnel is one.
      allowedHosts: TUNNEL_HOST ? [TUNNEL_HOST] : [],
    },
  }
})
