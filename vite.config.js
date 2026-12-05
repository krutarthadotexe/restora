import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { customerSessionHandler } from './server/customer-session.js'

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env }
  const handler = customerSessionHandler(env, { allowLocalHttp: true })

  return {
    plugins: [
      react(),
      {
        name: 'restora-customer-sessions',
        configureServer(server) { server.middlewares.use(handler) },
        configurePreviewServer(server) { server.middlewares.use(handler) },
      },
    ],
  }
})
