import { useEffect, useState } from 'react'
import { supabase } from './supabase'

const STATUS_LABELS = {
  placed: 'New order',
  accepted: 'Preparing',
  preparing: 'Preparing',
  ready: 'Ready',
  served: 'Served',
  cancelled: 'Cancelled',
}
const LIVE_TABLES = ['orders', 'order_items', 'restaurant_tables']
const PAGE_SIZE = 500
const DAY_MS = 86_400_000
const restaurantDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' })
const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })
const integer = new Intl.NumberFormat('en-IN')

async function loadOverview(restaurantId) {
  const today = new Date(`${restaurantDate.format(new Date())}T00:00:00+05:30`)
  const tomorrow = new Date(today.getTime() + DAY_MS)
  const forRestaurant = (table, fields, options) =>
    supabase.from(table).select(fields, options).eq('restaurant_id', restaurantId)

  async function loadDailyTotals() {
    let revenue = 0
    let count = 0

    for (let offset = 0; ; offset += PAGE_SIZE) {
      const { data, error } = await forRestaurant('orders', 'total_paise')
        .gte('placed_at', today.toISOString())
        .lt('placed_at', tomorrow.toISOString())
        .neq('status', 'cancelled')
        .order('id')
        .range(offset, offset + PAGE_SIZE - 1)

      if (error) throw error
      for (const order of data) revenue += Number(order.total_paise)
      count += data.length
      if (data.length < PAGE_SIZE) return { revenue, count }
    }
  }

  const [total, active, recent, daily] = await Promise.all([
    forRestaurant('orders', 'id', { count: 'exact', head: true })
      .gte('placed_at', today.toISOString())
      .lt('placed_at', tomorrow.toISOString()),
    forRestaurant('restaurant_tables', 'id', { count: 'exact', head: true }).eq('is_active', true),
    forRestaurant('orders', 'id, order_number, table_id, total_paise, status')
      .order('placed_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(4),
    loadDailyTotals(),
  ])

  if (total.error || active.error || recent.error) {
    throw total.error || active.error || recent.error
  }

  const orderIds = recent.data.map(order => order.id)
  const tableIds = [...new Set(recent.data.map(order => order.table_id).filter(Boolean))]
  const [items, tables] = await Promise.all([
    orderIds.length
      ? forRestaurant('order_items', 'order_id, quantity').in('order_id', orderIds)
      : { data: [] },
    tableIds.length
      ? forRestaurant('restaurant_tables', 'id, table_number').in('id', tableIds)
      : { data: [] },
  ])

  if (items.error || tables.error) throw items.error || tables.error

  const quantities = new Map()
  for (const item of items.data) {
    quantities.set(item.order_id, (quantities.get(item.order_id) ?? 0) + Number(item.quantity))
  }
  const tableNumbers = new Map(tables.data.map(table => [table.id, table.table_number]))

  return {
    stats: [
      { label: 'Total orders today', value: integer.format(total.count) },
      { label: 'Revenue today', value: currency.format(daily.revenue / 100) },
      {
        label: 'Average order today',
        value: daily.count ? currency.format(daily.revenue / daily.count / 100) : '—',
      },
      { label: 'Active tables', value: integer.format(active.count) },
    ],
    orders: recent.data.map(order => ({
      ...order,
      tableNumber: tableNumbers.get(order.table_id),
      quantity: quantities.get(order.id) ?? 0,
    })),
  }
}

export default function Overview({ restaurant, navigateTo }) {
  const [overview, setOverview] = useState(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const restaurantId = restaurant.id

  useEffect(() => {
    let active = true
    let loading = false
    let queued = false

    async function refresh() {
      if (!active) return
      if (loading) {
        queued = true
        return
      }

      loading = true
      try {
        const data = await loadOverview(restaurantId)
        if (active) {
          setOverview(data)
          setLoadFailed(false)
        }
      } catch {
        if (active) setLoadFailed(true)
      } finally {
        loading = false
        if (queued) {
          queued = false
          void refresh()
        }
      }
    }

    const channel = supabase.channel(`restaurant-overview:${restaurantId}`)
    for (const table of LIVE_TABLES) {
      channel.on('postgres_changes', {
        event: '*',
        schema: 'public',
        table,
        filter: `restaurant_id=eq.${restaurantId}`,
      }, refresh)
    }
    channel.subscribe(status => {
      if (status === 'SUBSCRIBED') void refresh()
    })

    void refresh()
    const interval = setInterval(refresh, 5000)
    return () => {
      active = false
      clearInterval(interval)
      void supabase.removeChannel(channel)
    }
  }, [restaurantId])

  return (
    <>
      <section className="welcome">
        <div>
          <p className="eyebrow">RESTAURANT WORKSPACE</p>
          <h1>{restaurant.name} <span>✳</span></h1>
          <p>Here's an overview of your restaurant workspace.</p>
        </div>

        <button className="primary-button" onClick={() => navigateTo('menu')}>
          ＋ Add menu item
        </button>
      </section>

      {loadFailed && (
        <p className="auth-error" role="status">
          {overview ? 'Overview refresh failed. Showing the last loaded values.' : 'Unable to load the overview. Retrying…'}
        </p>
      )}

      {overview ? (
        <section className="stats" aria-label="Restaurant statistics">
          {overview.stats.map(stat => (
            <div className="stat-card" key={stat.label}>
              <p>{stat.label}</p>
              <div className="stat-value">{stat.value}</div>
            </div>
          ))}
        </section>
      ) : !loadFailed && <p role="status">Loading restaurant statistics…</p>}

      <section className="dashboard-grid">
        <div className="panel orders-panel" id="orders">
          <div className="panel-heading"><h2>Recent orders</h2></div>

          {overview?.orders.length > 0 && (
            <div className="order-table">
              <div className="table-head">
                <span>ORDER</span>
                <span>TABLE</span>
                <span>ITEMS</span>
                <span>AMOUNT</span>
                <span>STATUS</span>
              </div>

              {overview.orders.map(order => (
                <div className="order-row" key={order.id}>
                  <strong>#{order.order_number}</strong>
                  <span>{order.tableNumber != null ? `Table ${order.tableNumber}` : '—'}</span>
                  <span>{order.quantity}</span>
                  <strong>{currency.format(order.total_paise / 100)}</strong>
                  <span className={`status ${order.status === 'accepted' ? 'preparing' : order.status}`}>
                    {STATUS_LABELS[order.status] ?? order.status}
                  </span>
                </div>
              ))}
            </div>
          )}
          {overview?.orders.length === 0 && <p>No orders yet.</p>}
        </div>

        <div className="panel quick-panel">
          <div className="panel-heading"><h2>Quick actions</h2></div>

          <button type="button" className="quick-action" onClick={() => navigateTo('menu')}>
            <span>＋</span>
            <div><strong>Add menu item</strong></div>
            <b>→</b>
          </button>

          <button type="button" className="quick-action" onClick={() => navigateTo('tables')}>
            <span>▦</span>
            <div><strong>Manage QR codes</strong></div>
            <b>→</b>
          </button>

          <button type="button" className="quick-action" onClick={() => navigateTo('analytics')}>
            <span>↗</span>
            <div><strong>View reports</strong></div>
            <b>→</b>
          </button>
        </div>
      </section>
    </>
  )
}
