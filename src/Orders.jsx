
import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'
import './Orders.css'

const STATUS_FLOW = [
  'placed',
  'accepted',
  'preparing',
  'ready',
  'served',
]

const STATUS_LABELS = {
  placed: 'New order',
  accepted: 'Accepted',
  preparing: 'Preparing',
  ready: 'Ready',
  served: 'Served',
  cancelled: 'Cancelled',
}

function formatPrice(paise) {
  return `₹${(Number(paise || 0) / 100).toFixed(2)}`
}

function formatTime(value) {
  return new Date(value).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export default function Orders({ restaurant }) {
  const [orders, setOrders] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [updatingId, setUpdatingId] = useState(null)
  const [filter, setFilter] = useState('active')

  const loadOrders = useCallback(async (showLoader = false) => {
    if (!restaurant?.id) return

    if (showLoader) setRefreshing(true)
    setError('')

    try {
      const { data: orderData, error: orderError } = await supabase
        .from('orders')
        .select(
          'id, order_number, status, customer_note, subtotal_paise, total_paise, placed_at, table_id'
        )
        .eq('restaurant_id', restaurant.id)
        .order('placed_at', { ascending: false })
        .limit(50)

      if (orderError) throw orderError

      const orderIds = (orderData || []).map(order => order.id)
      const tableIds = [
        ...new Set(
          (orderData || [])
            .map(order => order.table_id)
            .filter(Boolean)
        ),
      ]

      let itemData = []
      let tableData = []

      if (orderIds.length) {
        const { data, error: itemError } = await supabase
          .from('order_items')
          .select(
            'id, order_id, item_name, portion, quantity, unit_price_paise, line_total_paise'
          )
          .eq('restaurant_id', restaurant.id)
          .in('order_id', orderIds)

        if (itemError) throw itemError
        itemData = data || []
      }

      if (tableIds.length) {
        const { data, error: tableError } = await supabase
          .from('restaurant_tables')
          .select('id, table_number')
          .eq('restaurant_id', restaurant.id)
          .in('id', tableIds)

        if (tableError) throw tableError
        tableData = data || []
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

      setOrders(
        (orderData || []).map(order => ({
          ...order,
          table_number: tablesById[order.table_id] || '—',
          items: itemsByOrder[order.id] || [],
        }))
      )
    } catch (err) {
      setError(err.message || 'Unable to load orders.')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [restaurant?.id])

  useEffect(() => {
    loadOrders()

    if (!restaurant?.id) return undefined

    // Listen for new orders and status changes for this restaurant.
    const channel = supabase
      .channel(`orders-${restaurant.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'orders',
          filter: `restaurant_id=eq.${restaurant.id}`,
        },
        () => {
          loadOrders()
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [loadOrders, restaurant?.id])

  async function updateOrderStatus(order, newStatus) {
    if (!restaurant?.id || updatingId) return

    setUpdatingId(order.id)
    setError('')

    try {
      const { error: updateError } = await supabase
        .from('orders')
        .update({ status: newStatus })
        .eq('id', order.id)
        .eq('restaurant_id', restaurant.id)

      if (updateError) throw updateError

      setOrders(previous =>
        previous.map(item =>
          item.id === order.id
            ? { ...item, status: newStatus }
            : item
        )
      )
    } catch (err) {
      setError(err.message || 'Unable to update order status.')
    } finally {
      setUpdatingId(null)
    }
  }

  const visibleOrders = orders.filter(order => {
    if (filter === 'active') {
      return !['served', 'cancelled'].includes(order.status)
    }

    if (filter === 'completed') {
      return order.status === 'served'
    }

    return order.status === 'cancelled'
  })

  const activeCount = orders.filter(order =>
    !['served', 'cancelled'].includes(order.status)
  ).length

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
          onClick={() => loadOrders(true)}
          disabled={refreshing}
        >
          {refreshing ? 'Refreshing...' : '↻ Refresh'}
        </button>
      </div>

      <div className="orders-summary">
        <div className="orders-summary-card">
          <span>Active orders</span>
          <strong>{activeCount}</strong>
        </div>

        <div className="orders-summary-card">
          <span>Total loaded</span>
          <strong>{orders.length}</strong>
        </div>
      </div>

      <div className="orders-toolbar">
        <div className="orders-filters">
          <button
            type="button"
            className={filter === 'active' ? 'selected' : ''}
            onClick={() => setFilter('active')}
          >
            Active ({activeCount})
          </button>

          <button
            type="button"
            className={filter === 'completed' ? 'selected' : ''}
            onClick={() => setFilter('completed')}
          >
            Completed
          </button>

          <button
            type="button"
            className={filter === 'cancelled' ? 'selected' : ''}
            onClick={() => setFilter('cancelled')}
          >
            Cancelled
          </button>
        </div>

        <span className="orders-auto-refresh">
          <i /> Live updates enabled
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
            Orders placed through your restaurant QR menu will appear here.
          </p>
        </div>
      ) : (
        <div className="orders-list">
          {visibleOrders.map(order => {
            const currentIndex = STATUS_FLOW.indexOf(order.status)
            const nextStatus = STATUS_FLOW[currentIndex + 1]
            const isUpdating = updatingId === order.id

            return (
              <article className="live-order-card" key={order.id}>
                <div className="live-order-header">
                  <div>
                    <span className="live-order-number">
                      Order #{order.order_number}
                    </span>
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
                          Qty {item.quantity}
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

                {order.status !== 'served' &&
                  order.status !== 'cancelled' && (
                    <div className="live-order-actions">
                      {nextStatus && (
                        <button
                          type="button"
                          className="primary-button"
                          disabled={isUpdating}
                          onClick={() =>
                            updateOrderStatus(order, nextStatus)
                          }
                        >
                          {isUpdating
                            ? 'Updating...'
                            : currentIndex === 0
                              ? 'Accept order'
                              : currentIndex === 1
                                ? 'Start preparing'
                                : currentIndex === 2
                                  ? 'Mark as ready'
                                  : 'Mark as served'}
                        </button>
                      )}

                      <button
                        type="button"
                        className="danger-button"
                        disabled={isUpdating}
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
    </section>
  )
}
