import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from './supabase'
import { formatPaise as formatPrice } from './rupees'
import './Orders.css'

const STATUS_LABELS = {
  placed: 'New order',
  accepted: 'Accepted',
  preparing: 'Preparing',
  ready: 'Ready',
  served: 'Served',
  cancelled: 'Cancelled',
}

const PAGE_SIZE = 50
const YELLOW_AFTER_MS = 7 * 60_000
const RED_AFTER_MS = 17 * 60_000

function orderAgeClass(placedAt, now) {
  const age = now - Date.parse(placedAt)
  if (age >= RED_AFTER_MS) return ' live-order-card--red'
  if (age >= YELLOW_AFTER_MS) return ' live-order-card--yellow'
  return ' live-order-card--green'
}

function formatTime(value) {
  return new Date(value).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function playOrderChime(context) {
  const start = context.currentTime
  for (const [frequency, offset] of [[660, 0], [880, 0.18]]) {
    const tone = context.createOscillator()
    const volume = context.createGain()
    const time = start + offset
    tone.frequency.value = frequency
    volume.gain.setValueAtTime(0.001, time)
    volume.gain.exponentialRampToValueAtTime(0.18, time + 0.02)
    volume.gain.exponentialRampToValueAtTime(0.001, time + 0.2)
    tone.connect(volume)
    volume.connect(context.destination)
    tone.onended = () => {
      tone.disconnect()
      volume.disconnect()
    }
    tone.start(time)
    tone.stop(time + 0.21)
  }
}

async function readLegacyTableStats(restaurantId) {
  const { data: tables, error } = await supabase.from('restaurant_tables')
    .select('id,table_number,is_active').eq('restaurant_id', restaurantId).order('table_number')
  if (error) throw error

  const active = new Map()
  for (let offset = 0; ; offset += 500) {
    const result = await supabase.from('orders').select('table_id,total_paise')
      .eq('restaurant_id', restaurantId).in('status', ['placed', 'accepted', 'preparing', 'ready'])
      .order('id').range(offset, offset + 499)
    if (result.error) throw result.error
    for (const order of result.data) {
      const total = active.get(order.table_id) ?? { table_id: order.table_id, count: 0, total: 0n }
      total.count += 1
      total.total += BigInt(order.total_paise ?? 0)
      active.set(order.table_id, total)
    }
    if (result.data.length < 500) break
  }
  return { tables, active: [...active.values()] }
}

export default function Orders({ restaurant }) {
  const [orders, setOrders] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [updatingId, setUpdatingId] = useState(null)
  const [tableStats, setTableStats] = useState({ tables: [], active: [] })
  const [selectedTable, setSelectedTable] = useState('all')
  const [page, setPage] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [filter, setFilter] = useState('active')
  const [now, setNow] = useState(Date.now)

  useEffect(() => {
    if (filter !== 'active') return

    const updateClock = () => setNow(Date.now())
    updateClock()
    const interval = setInterval(updateClock, 1000)
    document.addEventListener('visibilitychange', updateClock)
    return () => {
      clearInterval(interval)
      document.removeEventListener('visibilitychange', updateClock)
    }
  }, [filter])
  const [soundEnabled, setSoundEnabled] = useState(false)
  const [soundError, setSoundError] = useState('')
  const audio = useRef(null)
  const soundActive = useRef(false)
  const orderFeed = useRef(null)
  const restaurantId = restaurant?.id

  useEffect(() => () => {
    soundActive.current = false
    const context = audio.current
    audio.current = null
    if (context) void context.close().catch(() => {})
  }, [])

  async function toggleSound() {
    setSoundError('')
    if (soundActive.current) {
      soundActive.current = false
      setSoundEnabled(false)
      return
    }

    try {
      const AudioContext = window.AudioContext || window.webkitAudioContext
      if (!audio.current) audio.current = new AudioContext()
      const context = audio.current
      await context.resume()
      if (audio.current !== context) return
      playOrderChime(context)
      soundActive.current = true
      setSoundEnabled(true)
    } catch {
      setSoundError('Sound could not be enabled. Try again in this tab.')
    }
  }

  const loadOrders = useCallback(async (showLoader = false) => {
    const feed = orderFeed.current
    if (!feed || feed.restaurantId !== restaurantId) return

    const request = ++feed.request

    if (showLoader) setRefreshing(true)
    setError('')

    try {
      function readOrders(includeCustomerName) {
        const fields = 'id, order_number, status, customer_note, subtotal_paise, total_paise, placed_at, table_id'
        const query = supabase.from('orders').select(includeCustomerName ? fields + ',customer_name' : fields)
          .eq('restaurant_id', restaurantId)
          .order('placed_at', { ascending: false }).order('id', { ascending: false })
          .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
        if (selectedTable !== 'all') query.eq('table_id', selectedTable)
        if (filter === 'active') query.in('status', ['placed', 'accepted', 'preparing', 'ready'])
        else query.eq('status', filter === 'completed' ? 'served' : 'cancelled')
        return query
      }

      let [orderResult, statsResult] = await Promise.all([
        readOrders(true),
        supabase.rpc('restora_order_table_stats', { p_restaurant: restaurantId }),
      ])
      if (['42703', 'PGRST204'].includes(orderResult.error?.code)) orderResult = await readOrders(false)
      if (statsResult.error?.code === 'PGRST202') {
        statsResult = { data: await readLegacyTableStats(restaurantId) }
      }
      if (orderResult.error || statsResult.error) throw orderResult.error || statsResult.error
      const orderData = orderResult.data.slice(0, PAGE_SIZE)
      const tableData = statsResult.data.tables

      const orderIds = (orderData || []).map(order => order.id)
      const itemData = []
      if (orderIds.length) {
        const itemPageSize = 500
        for (let offset = 0; ; offset += itemPageSize) {
          const { data, error } = await supabase.from('order_items')
            .select('id, order_id, item_name, portion, quantity, unit_price_paise, line_total_paise')
            .eq('restaurant_id', restaurantId).in('order_id', orderIds)
            .order('id').range(offset, offset + itemPageSize - 1)
          if (error) throw error
          itemData.push(...data)
          if (data.length < itemPageSize) break
        }
      }

      const itemsByOrder = {}
      itemData.forEach(item => {
        if (!itemsByOrder[item.order_id]) {
          itemsByOrder[item.order_id] = []
        }
        itemsByOrder[item.order_id].push(item)
      })

      const tablesById = {}
      tableData.forEach(table => {
        tablesById[table.id] = table.table_number
      })

      if (orderFeed.current !== feed || request < feed.applied) return
      feed.applied = request
      const hasNewOrder = feed.ready && orderIds.some(id => !feed.seen.has(id))
      orderIds.forEach(id => feed.seen.add(id))
      feed.ready = true

      if (hasNewOrder && soundActive.current && audio.current?.state === 'running') {
        playOrderChime(audio.current)
      }

      setTableStats(statsResult.data)
      setHasMore(orderResult.data.length > PAGE_SIZE)
      setOrders(
        (orderData || []).map(order => ({
          ...order,
          table_number: tablesById[order.table_id] || '—',
          items: itemsByOrder[order.id] || [],
        }))
      )
    } catch (err) {
      if (orderFeed.current === feed && request >= feed.applied) {
        setError(err.message || 'Unable to load orders.')
      }
    } finally {
      if (orderFeed.current === feed) {
        setLoading(false)
        if (showLoader) setRefreshing(false)
      }
    }
  }, [restaurantId, filter, selectedTable, page])

  useEffect(() => {
    if (!restaurantId) return

    orderFeed.current = {
      restaurantId,
      request: 0,
      applied: 0,
      ready: false,
      seen: new Set(),
    }
    setLoading(true)
    setRefreshing(false)
    loadOrders()

    const feed = orderFeed.current
    const tenantFilter = `restaurant_id=eq.${restaurantId}`
    let retry
    let pending
    function schedule() {
      if (pending) return
      pending = setTimeout(() => { pending = undefined; void loadOrders() }, 150)
    }
    function onOrderChange(event) {
      const id = event.eventType === 'INSERT' ? event.new.id : null
      if (id && !feed.seen.has(id)) {
        feed.seen.add(id)
        if (soundActive.current && audio.current?.state === 'running') playOrderChime(audio.current)
      }
      schedule()
    }

    const channel = supabase.channel(`orders-dashboard:${restaurantId}:${filter}:${selectedTable}:${page}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter: tenantFilter }, onOrderChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'restaurant_tables', filter: tenantFilter }, schedule)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'order_items', filter: tenantFilter }, schedule)
      .subscribe(status => {
        if (orderFeed.current !== feed) return
        if (status === 'SUBSCRIBED') {
          clearInterval(retry)
          retry = undefined
          schedule()
        } else if (['TIMED_OUT', 'CHANNEL_ERROR', 'CLOSED'].includes(status) && !retry) {
          retry = setInterval(loadOrders, 5000)
        }
      })

    return () => {
      orderFeed.current = null
      clearTimeout(pending)
      clearInterval(retry)
      void supabase.removeChannel(channel)
    }
  }, [restaurantId, loadOrders, filter, selectedTable, page])

  async function updateOrderStatus(order, newStatus) {
    if (!restaurant?.id || updatingId) return

    setUpdatingId(order.id)
    setError('')

    try {
      const { data: updated, error: updateError } = await supabase
        .from('orders')
        .update({ status: newStatus })
        .eq('id', order.id)
        .eq('restaurant_id', restaurant.id)
        .eq('status', order.status)
        .select('id, status')
        .maybeSingle()

      if (updateError) throw updateError

      if (!updated) {
        await loadOrders()
        setError('This order changed. Check its current status and try again.')
        return
      }

      const feed = orderFeed.current
      if (feed) feed.applied = feed.request + 1

      await loadOrders()
    } catch (err) {
      setError(err.message || 'Unable to update order status.')
    } finally {
      setUpdatingId(null)
    }
  }

  const visibleOrders = orders
  const tableTotals = new Map(tableStats.active.map(entry => [entry.table_id, entry]))
  const activeCount = selectedTable === 'all'
    ? tableStats.active.reduce((sum, entry) => sum + Number(entry.count), 0)
    : tableTotals.get(selectedTable)?.count ?? 0
  const activeValue = selectedTable === 'all'
    ? tableStats.active.reduce((sum, entry) => sum + BigInt(entry.total), 0n)
    : tableTotals.get(selectedTable)?.total ?? 0

  function selectTable(id) {
    setSelectedTable(id)
    setPage(0)
  }

  function selectStatus(status) {
    setFilter(status)
    setPage(0)
  }

  if (loading) {
    return <div className="orders-loading">Loading orders...</div>
  }

  return (
    <section className="orders-page">
      <div className="orders-welcome">
        <div>
          <p className="eyebrow">RESTAURANT MANAGEMENT</p>
          <h1>Live orders.</h1>
          <p>Manage incoming orders and track their progress.</p>
        </div>

        <button
          type="button"
          className="secondary-button"
          aria-pressed={soundEnabled}
          onClick={toggleSound}
        >
          {soundEnabled ? 'Disable order sound' : 'Enable order sound'}
        </button>

        <button
          type="button"
          className="secondary-button"
          onClick={() => loadOrders(true)}
          disabled={refreshing}
        >
          {refreshing ? 'Refreshing...' : '↻ Refresh'}
        </button>
      </div>

      {soundError && <p className="orders-error" role="alert">{soundError}</p>}

      <div className="orders-table-tabs" role="group" aria-label="Filter orders by table">
        <button type="button" aria-pressed={selectedTable === 'all'} onClick={() => selectTable('all')}>
          All Tables
        </button>
        {tableStats.tables.map(table => {
          const totals = tableTotals.get(table.id)
          return (
            <button type="button" key={table.id} aria-pressed={selectedTable === table.id}
              onClick={() => selectTable(table.id)}>
              <strong>Table {table.table_number}</strong>
              <span>{totals?.count ?? 0} active · {formatPrice(totals?.total ?? 0)}</span>
            </button>
          )
        })}
      </div>

      <div className="orders-summary">
        <div className="orders-summary-card">
          <span>Active orders</span>
          <strong>{activeCount}</strong>
        </div>

        <div className="orders-summary-card">
          <span>Active order value</span>
          <strong>{formatPrice(activeValue)}</strong>
        </div>
      </div>

      <div className="orders-toolbar">
        <div className="orders-filters">
          <button
            type="button"
            className={filter === 'active' ? 'selected' : ''}
            onClick={() => selectStatus('active')}
          >
            Active ({activeCount})
          </button>

          <button
            type="button"
            className={filter === 'completed' ? 'selected' : ''}
            onClick={() => selectStatus('completed')}
          >
            Completed
          </button>

          <button
            type="button"
            className={filter === 'cancelled' ? 'selected' : ''}
            onClick={() => selectStatus('cancelled')}
          >
            Cancelled
          </button>
        </div>

        <span className="orders-auto-refresh">
          <i /> Live updates
        </span>
      </div>

      {error && (
        <div className="orders-error" role="alert">
          {error}
        </div>
      )}

      {visibleOrders.length === 0 ? (
        <div className="orders-empty">
          <div>▤</div>
          <h2>No orders here yet</h2>
          <p>
            {selectedTable === 'all' ? 'There are no orders matching this status.' : 'This table has no orders matching this status.'}
          </p>
        </div>
      ) : (
        <div className="orders-list">
          {visibleOrders.map(order => {
            const accepting = order.status === 'placed'
            const canStartPreparing = order.status === 'accepted'
            const canMarkReady = order.status === 'preparing'
            const canServe = order.status === 'ready'
            const isUpdating = updatingId === order.id
            const ageClass = filter === 'active' ? orderAgeClass(order.placed_at, now) : ''

            return (
              <article className={`live-order-card${ageClass}`} key={order.id}>
                <div className="live-order-header">
                  <div>
                    <span className="live-order-number">
                      Order #{order.order_number}
                    </span>
                    <strong>{order.customer_name || 'Guest'}</strong>
                    <span className="live-order-time">
                      {formatTime(order.placed_at)}
                    </span>
                  </div>

                  <span className={`order-status-badge ${order.status}`}>
                    {STATUS_LABELS[order.status] || order.status}
                  </span>
                </div>

                <div className="live-order-meta">
                  <div>
                    <span>TABLE</span>
                    <strong>{order.table_number}</strong>
                  </div>

                  <div>
                    <span>ITEMS</span>
                    <strong>
                      {order.items.reduce(
                        (total, item) => total + item.quantity,
                        0
                      )}
                    </strong>
                  </div>

                  <div>
                    <span>TOTAL</span>
                    <strong>{formatPrice(order.total_paise)}</strong>
                  </div>
                </div>

                <div className="live-order-items">
                  {order.items.map(item => (
                    <div className="live-order-item" key={item.id}>
                      <div>
                        <strong>{item.item_name}</strong>
                        <span>
                          {item.portion === 'half' ? 'Half' : 'Full'}
                          {' · '}
                          Qty {item.quantity} · {formatPrice(item.unit_price_paise)} each
                        </span>
                      </div>

                      <strong>{formatPrice(item.line_total_paise)}</strong>
                    </div>
                  ))}
                </div>

                {order.customer_note && (
                  <div className="live-order-note">
                    <strong>Customer note</strong>
                    <p>{order.customer_note}</p>
                  </div>
                )}

                {(accepting || canStartPreparing || canMarkReady || canServe) && (
                    <div className="live-order-actions">
                      <button
                        type="button"
                        className="primary-button"
                        disabled={updatingId != null}
                        onClick={() =>
                          updateOrderStatus(order, (accepting || canStartPreparing) ? 'preparing' : canServe ? 'served' : 'ready')
                        }
                      >
                        {isUpdating
                          ? 'Updating...'
                          : accepting
                            ? 'Accept order'
                            : canStartPreparing ? 'Start preparing' : canServe ? 'Mark as served' : 'Mark as ready'}
                      </button>

                      <button
                        type="button"
                        className="danger-button"
                        disabled={updatingId != null}
                        onClick={() => {
                          if (
                            window.confirm(
                              `Cancel order #${order.order_number}?`
                            )
                          ) {
                            updateOrderStatus(order, 'cancelled')
                          }
                        }}
                      >
                        Cancel order
                      </button>
                    </div>
                  )}

              </article>
            )
          })}
        </div>
      )}
      {(page > 0 || hasMore) && (
        <div className="orders-table-tabs" aria-label="Order pages">
          <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
          <button type="button" disabled={!hasMore} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
    </section>
  )
}
