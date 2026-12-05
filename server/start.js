import { createServer } from 'node:http'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { customerSessionHandler } from './customer-session.js'

try {
  process.loadEnvFile('.env.local')
} catch (error) {
  if (error.code !== 'ENOENT') throw error
}
const env = process.env
const origin = env.CUSTOMER_APP_ORIGIN && new URL(env.CUSTOMER_APP_ORIGIN)
const local = origin?.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)
if (!origin || (origin.protocol !== 'https:' && !local) || !env.VITE_SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error('Set CUSTOMER_APP_ORIGIN, VITE_SUPABASE_URL, and SUPABASE_SERVICE_ROLE_KEY before starting.')
}

const handleSession = customerSessionHandler(env, { allowLocalHttp: local })
const publicDirectory = fileURLToPath(new URL('../dist/', import.meta.url)).replace(/\/$/, '')
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
}
const server = createServer((request, response) => {
  void handleSession(request, response, async () => {
    try {
      if (!['GET', 'HEAD'].includes(request.method)) {
        response.writeHead(405).end()
        return
      }
      const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname)
      const assetPath = ['/', '/menu', '/billing', '/billing/'].includes(pathname) ? '/index.html' : pathname
      const file = resolve(publicDirectory, '.' + assetPath)
      if (!file.startsWith(publicDirectory + sep) || !(await stat(file)).isFile()) {
        response.writeHead(404).end()
        return
      }
      response.writeHead(200, {
        'Content-Type': types[extname(file)] || 'application/octet-stream',
        'Cache-Control': assetPath.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'same-origin',
      })
      if (request.method === 'HEAD') response.end()
      else createReadStream(file).on('error', () => response.destroy()).pipe(response)
    } catch {
      response.writeHead(404).end()
    }
  })
})
server.listen(Number(env.PORT || 4173), env.HOST || '127.0.0.1')
