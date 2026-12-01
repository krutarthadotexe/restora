
import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import './CustomerMenu.css'

function formatPrice(paise) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(paise / 100)
}

export default function CustomerMenu() {
  const [menu, setMenu] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [cart, setCart] = useState([])
  const [showCheckout, setShowCheckout] = useState(false)
  const [customerNote, setCustomerNote] = useState('')
  const [placingOrder, setPlacingOrder] = useState(false)
  const [orderError, setOrderError] = useState('')
  const [confirmedOrder, setConfirmedOrder] = useState(null)
  const [qrDetails, setQrDetails] = useState(null)

  useEffect(() => {
    async function loadMenu() {
      const params = new URLSearchParams(window.location.search)
      const restaurantSlug = params.get('restaurant')
      const tableToken = params.get('table')

      if (!restaurantSlug || !tableToken) {
        setError('Invalid QR code. Please scan the restaurant QR code again.')
        setLoading(false)
        return
      }

      setQrDetails({ restaurantSlug, tableToken })

      const { data, error: menuError } = await supabase.rpc(
        'get_customer_menu',
        {
          p_restaurant_slug: restaurantSlug,
          p_table_token: tableToken,
        }
      )

      if (menuError) {
        console.error(menuError)
        setError('Unable to load the menu. Please try scanning the QR code again.')
      } else {
        setMenu(data)
      }

      setLoading(false)
    }

    loadMenu()
  }, [])

  // Return customers to the menu a few seconds after successful checkout.
  useEffect(() => {
    if (!confirmedOrder) return undefined

    const timeout = setTimeout(() => {
      setConfirmedOrder(null)
    }, 5000)

    return () => clearTimeout(timeout)
  }, [confirmedOrder])

  function addToCart(item, portion = 'full') {
    const price =
      portion === 'half' ? item.half_price_paise : item.price_paise

    if (price == null || item.status !== 'active') return

    setCart(current => {
      const existing = current.find(
        entry => entry.item.id === item.id && entry.portion === portion
      )

      if (existing) {
        return current.map(entry =>
          entry.item.id === item.id && entry.portion === portion
            ? { ...entry, quantity: Math.min(entry.quantity + 1, 99) }
            : entry
        )
      }

      return [...current, { item, portion, price, quantity: 1 }]
    })
  }

  function updateQuantity(itemId, portion, change) {
    setCart(current =>
      current
        .map(entry =>
          entry.item.id === itemId && entry.portion === portion
            ? { ...entry, quantity: Math.min(entry.quantity + change, 99) }
            : entry
        )
        .filter(entry => entry.quantity > 0)
    )
  }

  const cartCount = cart.reduce((sum, entry) => sum + entry.quantity, 0)

  const cartTotal = cart.reduce(
    (sum, entry) => sum + entry.price * entry.quantity,
    0
  )

  async function placeOrder() {
    if (!qrDetails || cart.length === 0 || placingOrder) return

    setPlacingOrder(true)
    setOrderError('')

    const orderItems = cart.map(entry => ({
      menu_item_id: entry.item.id,
      portion: entry.portion,
      quantity: entry.quantity,
    }))

    const { data, error: checkoutError } = await supabase.rpc(
      'place_customer_order',
      {
        p_restaurant_slug: qrDetails.restaurantSlug,
        p_table_token: qrDetails.tableToken,
        p_items: orderItems,
        p_customer_note: customerNote.trim() || null,
      }
    )

    setPlacingOrder(false)

    if (checkoutError) {
      console.error(checkoutError)
      setOrderError(
        checkoutError.message || 'Unable to place your order. Please try again.'
      )
      return
    }

    if (!data?.success) {
      setOrderError('We could not confirm your order. Please try again.')
      return
    }

    setConfirmedOrder(data)
    setCart([])
    setCustomerNote('')
    setShowCheckout(false)
  }

  if (loading) {
    return <main className="customer-state">Loading menu...</main>
  }

  if (error || !menu) {
    return (
      <main className="customer-state">
        <h2>Menu unavailable</h2>
        <p>{error || 'Something went wrong.'}</p>
      </main>
    )
  }

  if (confirmedOrder) {
    return (
      <main className="customer-state customer-confirmation">
        <div className="confirmation-icon">✓</div>
        <p className="customer-eyebrow">RESTORA</p>
        <h1>Order placed!</h1>
        <p>Your order has been sent to the restaurant.</p>

        <div className="confirmation-card">
          <span>ORDER NUMBER</span>
          <strong>#{confirmedOrder.order_number}</strong>
          <span>Table {menu.table.table_number}</span>
          <span>{formatPrice(confirmedOrder.total_paise)}</span>
          <span className="order-status">Order received</span>
        </div>

        <p className="confirmation-thanks">
          Thank you for ordering with us.
        </p>
      </main>
    )
  }

  return (
    <main className="customer-menu">
      <header className="customer-header">
        <div>
          <p className="customer-eyebrow">WELCOME TO</p>
          <h1>{menu.restaurant.name}</h1>
          <p className="customer-table">
            Table {menu.table.table_number}
          </p>
        </div>
        <span className="customer-brand">RESTORA</span>
      </header>

      <section className="customer-intro">
        <h2>Explore our menu</h2>
        <p>Freshly prepared. Made for you.</p>
      </section>

      {menu.categories.map(category => {
        const items = menu.items.filter(
          item => item.category_id === category.id
        )

        if (items.length === 0) return null

        return (
          <section className="customer-category" key={category.id}>
            <h2>{category.name}</h2>

            <div className="customer-items">
              {items.map(item => {
                const fullEntry = cart.find(
                  entry => entry.item.id === item.id && entry.portion === 'full'
                )
                const halfEntry = cart.find(
                  entry => entry.item.id === item.id && entry.portion === 'half'
                )

                return (
                  <article className="customer-item" key={item.id}>
                    {item.image_url && (
                      <img
                        className="customer-item-image"
                        src={item.image_url}
                        alt={item.name}
                      />
                    )}

                    <div className="customer-item-info">
                      <div className="customer-item-title">
                        <span className={item.is_vegetarian ? 'veg-dot' : 'nonveg-dot'} />
                        <h3>{item.name}</h3>
                      </div>

                      {item.description && (
                        <p className="customer-item-description">
                          {item.description}
                        </p>
                      )}

                      {item.status === 'sold_out' ? (
                        <p className="customer-sold-out">Currently unavailable</p>
                      ) : (
                        <div className="customer-portions">
                          <div className="customer-portion">
                            <span>
                              {item.half_price_paise != null ? 'Full' : 'Price'}
                              <strong>{formatPrice(item.price_paise)}</strong>
                            </span>

                            {fullEntry ? (
                              <div className="customer-quantity">
                                <button onClick={() => updateQuantity(item.id, 'full', -1)}>−</button>
                                {fullEntry.quantity}
                                <button onClick={() => updateQuantity(item.id, 'full', 1)}>+</button>
                              </div>
                            ) : (
                              <button className="customer-add" onClick={() => addToCart(item)}>
                                ADD
                              </button>
                            )}
                          </div>

                          {item.half_price_paise != null && (
                            <div className="customer-portion">
                              <span>
                                Half
                                <strong>{formatPrice(item.half_price_paise)}</strong>
                              </span>

                              {halfEntry ? (
                                <div className="customer-quantity">
                                  <button onClick={() => updateQuantity(item.id, 'half', -1)}>−</button>
                                  {halfEntry.quantity}
                                  <button onClick={() => updateQuantity(item.id, 'half', 1)}>+</button>
                                </div>
                              ) : (
                                <button className="customer-add" onClick={() => addToCart(item, 'half')}>
                                  ADD
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </article>
                )
              })}
            </div>
          </section>
        )
      })}

      {menu.items.some(item => item.category_id === null) && (
        <section className="customer-category">
          <h2>More items</h2>
          <div className="customer-items">
            {menu.items
              .filter(item => item.category_id === null)
              .map(item => (
                <article className="customer-item" key={item.id}>
                  <div className="customer-item-info">
                    <div className="customer-item-title">
                      <span className={item.is_vegetarian ? 'veg-dot' : 'nonveg-dot'} />
                      <h3>{item.name}</h3>
                    </div>
                    {item.description && (
                      <p className="customer-item-description">{item.description}</p>
                    )}
                    {item.status === 'sold_out' ? (
                      <p className="customer-sold-out">Currently unavailable</p>
                    ) : (
                      <div className="customer-portions">
                        <div className="customer-portion">
                          <span>
                            Price
                            <strong>{formatPrice(item.price_paise)}</strong>
                          </span>
                          <button className="customer-add" onClick={() => addToCart(item)}>
                            ADD
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </article>
              ))}
          </div>
        </section>
      )}

      {cartCount > 0 && (
        <div className="customer-cart-bar">
          <div>
            <strong>{cartCount} item{cartCount !== 1 ? 's' : ''}</strong>
            <span>{formatPrice(cartTotal)}</span>
          </div>
          <button onClick={() => {
            setShowCheckout(true)
            setOrderError('')
          }}>
            View cart
          </button>
        </div>
      )}

      {showCheckout && (
        <div className="checkout-overlay">
          <section className="checkout-panel">
            <button
              className="checkout-close"
              onClick={() => setShowCheckout(false)}
              aria-label="Close checkout"
            >
              ×
            </button>

            <p className="customer-eyebrow">RESTORA CHECKOUT</p>
            <h2>Your order</h2>
            <p className="checkout-table">
              {menu.restaurant.name} · Table {menu.table.table_number}
            </p>

            <div className="checkout-items">
              {cart.map(entry => (
                <div
                  className="checkout-item"
                  key={`${entry.item.id}-${entry.portion}`}
                >
                  <div>
                    <strong>{entry.item.name}</strong>
                    <span>
                      {entry.portion === 'half' ? 'Half' : 'Full'} · {formatPrice(entry.price)}
                    </span>
                  </div>

                  <div className="customer-quantity">
                    <button onClick={() => updateQuantity(entry.item.id, entry.portion, -1)}>−</button>
                    {entry.quantity}
                    <button onClick={() => updateQuantity(entry.item.id, entry.portion, 1)}>+</button>
                  </div>

                  <strong>{formatPrice(entry.price * entry.quantity)}</strong>
                </div>
              ))}
            </div>

            <div className="checkout-total">
              <span>Total</span>
              <strong>{formatPrice(cartTotal)}</strong>
            </div>

            <label className="checkout-note-label" htmlFor="customer-note">
              Special instructions (optional)
            </label>
            <textarea
              id="customer-note"
              className="checkout-note"
              value={customerNote}
              onChange={event => setCustomerNote(event.target.value.slice(0, 500))}
              placeholder="E.g. Less spicy, no onions..."
              maxLength={500}
            />

            {orderError && (
              <p className="checkout-error">{orderError}</p>
            )}

            <button
              className="checkout-place-order"
              onClick={placeOrder}
              disabled={placingOrder || cartCount === 0}
            >
              {placingOrder ? 'Placing order...' : `Place order · ${formatPrice(cartTotal)}`}
            </button>

            <p className="checkout-disclaimer">
              Your order will be sent directly to the restaurant.
            </p>
          </section>
        </div>
      )}
    </main>
  )
}
