import { createHash, randomBytes } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'

const route = '/api/customer-session'
const cookieLifetime = 365 * 24 * 60 * 60
const maxBodySize = 64 * 1024
const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]'])
const actions = new Set(['restore', 'login', 'order', 'logout'])
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const hash = value => createHash('sha256').update(value).digest('hex')
const newToken = () => randomBytes(32).toString('base64url')

async function readJson(request) {
  let size = 0
  const chunks = []
  for await (const chunk of request) {
    size += chunk.length
    if (size > maxBodySize) throw new Error('Body too large')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString())
}

function validOrder(items) {
  return Array.isArray(items) && items.length > 0 && items.length <= 200
    && items.every(item => item && (uuid.test(item.menu_item_id)
      || (Number.isSafeInteger(item.menu_item_id) && item.menu_item_id > 0))
      && ['full', 'half'].includes(item.portion)
      && Number.isInteger(item.quantity) && item.quantity >= 1 && item.quantity <= 99)
}

export function customerSessionHandler(env, { allowLocalHttp = false, database } = {}) {
  const expectedOrigin = env.CUSTOMER_APP_ORIGIN ? new URL(env.CUSTOMER_APP_ORIGIN).origin : null
  const supabase = database ?? (env.VITE_SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY
    ? createClient(env.VITE_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    })
    : null)

  return async function handleCustomerSession(request, response, next) {
    if (request.url?.split('?')[0] !== route) return next()

    const send = (status, data) => {
      response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      response.end(JSON.stringify(data))
    }
    if (request.method !== 'POST') return send(405, { error: 'Method unavailable.' })
    if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
      return send(415, { error: 'JSON required.' })
    }

    let origin
    try {
      origin = new URL(request.headers.origin)
    } catch {
      return send(403, { error: 'Request origin unavailable.' })
    }
    const secure = origin.protocol === 'https:'
    const localHttp = allowLocalHttp && origin.protocol === 'http:'
      && loopbackHosts.has(origin.hostname) && origin.host === request.headers.host
    if ((!secure && !localHttp) || (expectedOrigin ? origin.origin !== expectedOrigin : !localHttp)
      || (request.headers['sec-fetch-site'] && request.headers['sec-fetch-site'] !== 'same-origin')) {
      return send(403, { error: 'Open the QR menu from its HTTPS address.' })
    }
    if (!supabase) return send(503, { error: 'Customer sessions are unavailable. Please ask restaurant staff.' })

    let body
    try {
      body = await readJson(request)
    } catch {
      return send(400, { error: 'Invalid request.' })
    }
    const { action, restaurantSlug, tableToken } = body ?? {}
    if (!actions.has(action) || typeof restaurantSlug !== 'string' || typeof tableToken !== 'string'
      || !restaurantSlug || !tableToken || restaurantSlug.length > 150 || tableToken.length > 150) {
      return send(400, { error: 'Invalid table link.' })
    }

    const name = 'restora-table-' + hash(JSON.stringify([restaurantSlug, tableToken])).slice(0, 24)
    const cookieName = secure ? '__Host-' + name : name
    const token = request.headers.cookie?.split(';').map(part => part.trim())
      .find(part => part.startsWith(cookieName + '='))?.slice(cookieName.length + 1)
    const knownToken = /^[A-Za-z0-9_-]{43}$/.test(token ?? '') ? token : null
    const setCookie = (value, lifetime = cookieLifetime) => {
      response.setHeader('Set-Cookie', `${cookieName}=${value}; Path=/; Max-Age=${lifetime}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`)
    }
    const args = value => ({ p_hash: hash(value), p_slug: restaurantSlug, p_qr: tableToken })

    try {
      if (action === 'restore') {
        if (!knownToken) {
          setCookie(newToken())
          return send(200, { session: null })
        }
        const { data, error } = await supabase.rpc('customer_session_snapshot', args(knownToken))
        if (error) throw error
        if (data) setCookie(knownToken)
        return send(200, { session: data })
      }

      if (action === 'login') {
        const customerName = typeof body.name === 'string' ? body.name.trim() : ''
        const phone = typeof body.phone === 'string' ? body.phone.replace(/[\s().-]/g, '') : ''
        if (!customerName || customerName.length > 80 || !/^\+?[0-9]{7,15}$/.test(phone)) {
          return send(400, { error: 'Enter your name and a valid mobile number.' })
        }
        let credential = knownToken ?? newToken()
        const login = value => supabase.rpc('customer_session_login', {
          ...args(value), p_name: customerName, p_phone: phone,
        })
        let result = await login(credential)
        if (result.error?.code === 'PT410') {
          credential = newToken()
          result = await login(credential)
        }
        if (result.error) throw result.error
        if (!result.data) return send(400, { error: 'This QR link is unavailable. Ask restaurant staff.' })
        setCookie(credential)
        return send(200, { session: result.data })
      }

      if (!knownToken) return send(401, { error: 'Your session expired. Check in again.' })

      if (action === 'logout') {
        const { data, error } = await supabase.rpc('customer_session_logout', args(knownToken))
        if (error) throw error
        if (!data) return send(409, { error: 'Logout is available after your payment is confirmed.' })
        setCookie('', 0)
        return send(200, { session: null })
      }

      if (!validOrder(body.items) || !uuid.test(body.requestId ?? '')
        || (body.note != null && (typeof body.note !== 'string' || body.note.length > 500))) {
        return send(400, { error: 'Check the items in your cart and try again.' })
      }
      const items = body.items.map(({ menu_item_id, portion, quantity }) => ({ menu_item_id, portion, quantity }))
      const { data, error } = await supabase.rpc('customer_session_checkout', {
        ...args(knownToken), p_items: items, p_note: body.note ?? null, p_request: body.requestId,
      })
      if (error) throw error
      if (!data?.success) return send(400, { error: 'Could not place this order. Check your cart and try again.' })
      return send(200, { order: data })
    } catch (error) {
      if (['PT400', 'PT401', 'PT409'].includes(error.code)) {
        return send(Number(error.code.slice(2)), { error: error.message })
      }
      console.error('Customer session request failed', action, error.code ?? error.name)
      return send(503, { error: 'Customer service is temporarily unavailable. Try again or ask staff.' })
    }
  }
}
